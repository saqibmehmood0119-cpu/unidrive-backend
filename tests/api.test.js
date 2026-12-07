'use strict';

/**
 * End-to-end API tests using Node's built-in test runner.
 * Run with:  npm test
 *
 * Each test file runs in its own process, so it can point the app at a
 * throwaway database and start the server on an ephemeral port.
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// --- Configure a throwaway environment BEFORE loading the app -------------
const ROOT = path.resolve(__dirname, '..');
const TEST_DB = path.join(ROOT, 'data', 'test.db');
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = TEST_DB;
process.env.LOG_LEVEL = 'error';
process.env.PORT = '0';

for (const suffix of ['', '-wal', '-shm']) {
  try { fs.unlinkSync(TEST_DB + suffix); } catch { /* not present */ }
}

const db = require('../src/db');
const { migrate } = require('../src/db/migrations');
const { seed } = require('../src/db/seed');
const { server, start } = require('../src/server');
const sessions = require('../src/services/sessions');

let base;

/* ------------------------------ HTTP client ----------------------------- */

function makeClient() {
  const jar = new Map();
  let csrf = null;

  function cookieHeader() {
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  function storeCookies(res) {
    const raw = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of raw) {
      const [pair] = c.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (value === '') jar.delete(name);
      else jar.set(name, value);
      if (name === 'unidrive_csrf') csrf = decodeURIComponent(value);
    }
  }

  async function request(method, urlPath, body, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (jar.size) headers.Cookie = cookieHeader();
    if (csrf && method !== 'GET' && !urlPath.startsWith('/api/auth/')) {
      headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(base + urlPath, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
    });
    storeCookies(res);
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    return { status: res.status, body: json, text, headers: res.headers };
  }

  return {
    get: (p, o) => request('GET', p, undefined, o),
    post: (p, b, o) => request('POST', p, b, o),
    patch: (p, b, o) => request('PATCH', p, b, o),
    put: (p, b, o) => request('PUT', p, b, o),
    del: (p, b, o) => request('DELETE', p, b, o),
    jar,
    get csrf() { return csrf; },
  };
}

/* -------------------------------- fixtures ------------------------------ */

const DEMO = { email: 'f240693@cfd.nu.edu.pk', password: 'Password123!' };
const DRIVER = { email: 'ayesha@cfd.nu.edu.pk', password: 'Password123!' };
const ADMIN = { email: 'admin@nu.edu.pk', password: 'Admin123!' };

async function loginAs(client, creds) {
  const res = await client.post('/api/auth/login', creds);
  assert.equal(res.status, 200, `login failed: ${res.text}`);
  return res;
}

function futureIso(hours = 3) {
  return new Date(Date.now() + hours * 3600 * 1000).toISOString();
}

/* --------------------------------- setup -------------------------------- */

before(async () => {
  migrate({ reset: true });
  await seed();
  start();
  await new Promise((resolve) => {
    if (server.listening) return resolve();
    server.once('listening', resolve);
  });
  const addr = server.address();
  base = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  sessions.purgeExpired();
  await new Promise((resolve) => server.close(resolve));
  db.close();
  // Remove the throwaway database so repeated runs start clean.
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(TEST_DB + suffix); } catch { /* already gone */ }
  }
});

/* --------------------------------- tests -------------------------------- */

test('health check responds', async () => {
  const c = makeClient();
  const res = await c.get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.match(res.headers.get('x-content-type-options'), /nosniff/);
  assert.ok(res.headers.get('content-security-policy'));
});

test('unknown endpoint returns a structured 404', async () => {
  const c = makeClient();
  const res = await c.get('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'NOT_FOUND');
});

test('registration rejects non-university email', async () => {
  const c = makeClient();
  const res = await c.post('/api/auth/register', {
    name: 'Outsider',
    email: 'someone@gmail.com',
    password: 'Password123!',
  });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(res.body.error.details.email);
});

test('registration rejects weak password', async () => {
  const c = makeClient();
  const res = await c.post('/api/auth/register', {
    name: 'Weak Pass',
    email: 'weak@cfd.nu.edu.pk',
    password: 'short',
  });
  assert.equal(res.status, 422);
  assert.ok(res.body.error.details.password);
});

test('registration + email verification + login works end to end', async () => {
  const c = makeClient();
  const email = 'newstudent@cfd.nu.edu.pk';

  const reg = await c.post('/api/auth/register', {
    name: 'New Student',
    email,
    password: 'Password123!',
    department: 'BSCS',
  });
  assert.equal(reg.status, 201);
  assert.equal(reg.body.verificationRequired, true);
  assert.ok(reg.body.devCode, 'dev code should be exposed outside production');
  // The response must say honestly that nothing was actually emailed.
  assert.equal(reg.body.emailDelivered, false);
  assert.equal(reg.body.mailTransport, 'console');
  assert.equal(reg.body.user.emailVerified, false);

  // Cannot log in before verifying.
  const early = await c.post('/api/auth/login', { email, password: 'Password123!' });
  assert.equal(early.status, 403);

  // Wrong code is rejected.
  const bad = await c.post('/api/auth/verify-email', { email, code: '000000' });
  assert.equal(bad.status, 400);

  const verify = await c.post('/api/auth/verify-email', { email, code: reg.body.devCode });
  assert.equal(verify.status, 200);
  assert.equal(verify.body.user.emailVerified, true);
  assert.ok(verify.body.csrfToken);

  // Session cookie is now set; /me returns the user.
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.email, email);
});

test('duplicate registration is rejected', async () => {
  const c = makeClient();
  const res = await c.post('/api/auth/register', {
    name: 'Copy Cat',
    email: DEMO.email,
    password: 'Password123!',
  });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'EMAIL_TAKEN');
});

test('login rejects wrong password and unknown user identically', async () => {
  const c = makeClient();
  const wrong = await c.post('/api/auth/login', { email: DEMO.email, password: 'WrongPass123' });
  const unknown = await c.post('/api/auth/login', { email: 'nobody@cfd.nu.edu.pk', password: 'WrongPass123' });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.equal(wrong.body.error.message, unknown.body.error.message);
});

test('login succeeds and /me exposes profile, stats, saved routes', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const me = await c.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.user.name, 'Touseeq Ahmad');
  assert.ok(Array.isArray(me.body.user.savedRoutes));
  assert.ok(me.body.user.stats);
});

test('protected route requires authentication', async () => {
  const c = makeClient();
  const res = await c.get('/api/users/me');
  assert.equal(res.status, 401);
});

test('CSRF: state-changing request without token is rejected', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  // Bypass the client's automatic CSRF header.
  const res = await fetch(base + '/api/users/me', {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: [...c.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; '),
    },
    body: JSON.stringify({ department: 'Hacked' }),
  });
  assert.equal(res.status, 403);
});

test('ride search supports filters, search, sort and pagination', async () => {
  const c = makeClient();
  const all = await c.get('/api/rides');
  assert.equal(all.status, 200);
  assert.ok(all.body.items.length >= 3);
  assert.ok(all.body.meta.total >= 3);

  const filtered = await c.get('/api/rides?q=peoples');
  assert.equal(filtered.status, 200);
  assert.ok(filtered.body.items.every((r) => /peoples/i.test(r.route)));

  const gender = await c.get('/api/rides?genderOnly=true');
  assert.ok(gender.body.items.every((r) => r.genderOnly === true));

  const sorted = await c.get('/api/rides?sort=fare&order=desc&limit=2');
  assert.equal(sorted.body.items.length, 2);
  assert.ok(sorted.body.items[0].fare >= sorted.body.items[1].fare);
  assert.equal(sorted.body.meta.limit, 2);
});

test('ride detail hides contact until confirmed', async () => {
  const c = makeClient();
  const list = await c.get('/api/rides');
  const ride = list.body.items.find((r) => !r.contactUnlocked);
  assert.ok(ride, 'expected at least one locked ride');
  const detail = await c.get(`/api/rides/${ride.id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.ride.driver.phone, null);
  assert.equal(detail.body.ride.contactUnlocked, false);
});

test('posting a ride validates input and persists', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);

  const past = await c.post('/api/rides', {
    from: 'Past Start', to: 'Past End', departAt: new Date(Date.now() - 3600e3).toISOString(), seats: 2, fare: 100,
  });
  assert.equal(past.status, 422);
  assert.equal(past.body.error.code, 'DEPARTURE_IN_PAST');

  const badSeats = await c.post('/api/rides', {
    from: 'A', to: 'B', departAt: futureIso(), seats: 9, fare: 100,
  });
  assert.equal(badSeats.status, 422);

  const created = await c.post('/api/rides', {
    from: 'Gulberg',
    to: 'FAST Campus',
    departAt: futureIso(4),
    seats: 2,
    fare: 175,
    genderOnly: true,
    pickupNote: 'Gulberg Main Boulevard',
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.ride.route, 'Gulberg to FAST Campus');
  assert.equal(created.body.ride.contactUnlocked, true);
  assert.ok(created.body.ride.driver.phone);
});

test('cannot book your own ride', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const mine = await c.post('/api/rides', {
    from: 'Own Start', to: 'Own End', departAt: futureIso(5), seats: 2, fare: 100,
  });
  const res = await c.post(`/api/rides/${mine.body.ride.id}/bookings`, { seats: 1 });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'OWN_RIDE');
});

test('full booking lifecycle: request → accept → contact unlocked → complete', async () => {
  const passenger = makeClient();
  const driver = makeClient();
  await loginAs(passenger, DEMO);
  await loginAs(driver, DRIVER);

  // Driver posts a fresh ride.
  const rideRes = await driver.post('/api/rides', {
    from: 'Lifecycle Start', to: 'Lifecycle End', departAt: futureIso(6), seats: 2, fare: 200,
  });
  const rideId = rideRes.body.ride.id;

  // Passenger requests.
  const req = await passenger.post(`/api/rides/${rideId}/bookings`, {
    seats: 1, pickupNote: 'Corner shop', message: 'Salam, I am on time!',
  });
  assert.equal(req.status, 201);
  assert.equal(req.body.booking.status, 'pending');
  const bookingId = req.body.booking.id;

  // Duplicate request blocked.
  const dup = await passenger.post(`/api/rides/${rideId}/bookings`, { seats: 1 });
  assert.equal(dup.status, 409);

  // Driver sees it in incoming requests.
  const incoming = await driver.get('/api/bookings/incoming');
  assert.ok(incoming.body.items.some((b) => b.id === bookingId));

  // Driver accepts.
  const accept = await driver.post(`/api/bookings/${bookingId}/respond`, { decision: 'accept' });
  assert.equal(accept.status, 200);
  assert.equal(accept.body.booking.status, 'confirmed');

  // Seats decremented.
  const afterAccept = await driver.get(`/api/rides/${rideId}`);
  assert.equal(afterAccept.body.ride.seatsAvailable, 1);

  // Passenger now sees driver contact.
  const passengerView = await passenger.get(`/api/bookings/${bookingId}`);
  assert.equal(passengerView.body.booking.contactUnlocked, true);
  assert.ok(passengerView.body.booking.driverContact.phone);

  // Driver completes the ride.
  const complete = await driver.post(`/api/rides/${rideId}/complete`);
  assert.equal(complete.status, 200);
  assert.equal(complete.body.status, 'completed');

  const completed = await passenger.get(`/api/bookings/${bookingId}`);
  assert.equal(completed.body.booking.status, 'completed');

  // Both parties can rate the trip once.
  const rateByPassenger = await passenger.post(`/api/bookings/${bookingId}/rating`, {
    score: 5, comment: 'Smooth ride, on time.',
  });
  assert.equal(rateByPassenger.status, 201);
  assert.equal(rateByPassenger.body.rating.score, 5);

  const rateByDriver = await driver.post(`/api/bookings/${bookingId}/rating`, { score: 4 });
  assert.equal(rateByDriver.status, 201);

  // A second rating from the same person is rejected.
  const dupeRating = await passenger.post(`/api/bookings/${bookingId}/rating`, { score: 3 });
  assert.equal(dupeRating.status, 409);
  assert.equal(dupeRating.body.error.code, 'ALREADY_RATED');

  // Out-of-range scores are rejected by validation.
  const badScore = await driver.post(`/api/bookings/${bookingId}/rating`, { score: 9 });
  assert.equal(badScore.status, 422);

  const mine = await passenger.get('/api/ratings');
  assert.ok(mine.body.items.some((r) => r.bookingId === bookingId && r.score === 5));
});

test('rating a non-completed booking is rejected', async () => {
  const passenger = makeClient();
  const driver = makeClient();
  await loginAs(passenger, DEMO);
  await loginAs(driver, DRIVER);

  const ride = await driver.post('/api/rides', {
    from: 'Unrated Start', to: 'Unrated End', departAt: futureIso(8), seats: 1, fare: 100,
  });
  const req = await passenger.post(`/api/rides/${ride.body.ride.id}/bookings`, { seats: 1 });
  await driver.post(`/api/bookings/${req.body.booking.id}/respond`, { decision: 'accept' });

  const res = await passenger.post(`/api/bookings/${req.body.booking.id}/rating`, { score: 5 });
  assert.equal(res.status, 422);
  assert.equal(res.body.error.code, 'NOT_COMPLETED');

  // Someone who wasn't on the trip can't rate it either.
  const outsider = makeClient();
  await loginAs(outsider, { email: 'hamza@cfd.nu.edu.pk', password: 'Password123!' });
  const forbidden = await outsider.post(`/api/bookings/${req.body.booking.id}/rating`, { score: 5 });
  assert.equal(forbidden.status, 403);
});

test('declining a request notifies the passenger', async () => {
  const passenger = makeClient();
  const driver = makeClient();
  await loginAs(passenger, DEMO);
  await loginAs(driver, DRIVER);

  const ride = await driver.post('/api/rides', {
    from: 'Decline Start', to: 'Decline End', departAt: futureIso(7), seats: 1, fare: 90,
  });
  const req = await passenger.post(`/api/rides/${ride.body.ride.id}/bookings`, { seats: 1 });
  const decline = await driver.post(`/api/bookings/${req.body.booking.id}/respond`, { decision: 'decline' });
  assert.equal(decline.status, 200);
  assert.equal(decline.body.booking.status, 'declined');

  const notes = await passenger.get('/api/notifications');
  assert.ok(notes.body.items.some((n) => n.type === 'booking.declined'));
});

test('passenger can cancel a confirmed booking and seat returns', async () => {
  const passenger = makeClient();
  const driver = makeClient();
  await loginAs(passenger, DEMO);
  await loginAs(driver, DRIVER);

  const ride = await driver.post('/api/rides', {
    from: 'Cancel Start', to: 'Cancel End', departAt: futureIso(8), seats: 2, fare: 100,
  });
  const req = await passenger.post(`/api/rides/${ride.body.ride.id}/bookings`, { seats: 1 });
  await driver.post(`/api/bookings/${req.body.booking.id}/respond`, { decision: 'accept' });

  const before = await driver.get(`/api/rides/${ride.body.ride.id}`);
  assert.equal(before.body.ride.seatsAvailable, 1);

  const cancel = await passenger.post(`/api/bookings/${req.body.booking.id}/cancel`);
  assert.equal(cancel.status, 200);

  const after = await driver.get(`/api/rides/${ride.body.ride.id}`);
  assert.equal(after.body.ride.seatsAvailable, 2);
});

test('booking is blocked when ride is full', async () => {
  const p1 = makeClient();
  const p2 = makeClient();
  const driver = makeClient();
  await loginAs(p1, DEMO);
  await loginAs(p2, { email: 'sara@cfd.nu.edu.pk', password: 'Password123!' });
  await loginAs(driver, DRIVER);

  const ride = await driver.post('/api/rides', {
    from: 'Tiny Start', to: 'Tiny End', departAt: futureIso(9), seats: 1, fare: 100,
  });
  const first = await p1.post(`/api/rides/${ride.body.ride.id}/bookings`, { seats: 1 });
  await driver.post(`/api/bookings/${first.body.booking.id}/respond`, { decision: 'accept' });

  const second = await p2.post(`/api/rides/${ride.body.ride.id}/bookings`, { seats: 1 });
  assert.equal(second.status, 422);
  assert.equal(second.body.error.code, 'RIDE_UNAVAILABLE');
});

test('profile update validates and persists', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);

  const bad = await c.patch('/api/users/me', { phone: 'abc' });
  assert.equal(bad.status, 422);

  const ok = await c.patch('/api/users/me', { department: 'BS Software Engineering', language: 'ur' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.department, 'BS Software Engineering');
  assert.equal(ok.body.language, 'ur');

  // restore
  await c.patch('/api/users/me', { department: 'BS Computer Science', language: 'en' });
});

test('saved routes CRUD', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);

  const created = await c.post('/api/users/me/saved-routes', {
    label: 'Test Route', from: 'Test A', to: 'Test B', defaultSeats: 2, defaultFare: 111, defaultTime: '09:30',
  });
  assert.equal(created.status, 201);
  const id = created.body.savedRoute.id;

  const list = await c.get('/api/users/me/saved-routes');
  assert.ok(list.body.items.some((r) => r.id === id));

  const del = await c.del(`/api/users/me/saved-routes/${id}`);
  assert.equal(del.status, 200);

  const list2 = await c.get('/api/users/me/saved-routes');
  assert.ok(!list2.body.items.some((r) => r.id === id));
});

test('trusted contacts CRUD and validation', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);

  const bad = await c.post('/api/users/me/contacts', { name: 'X', phone: 'nope' });
  assert.equal(bad.status, 422);

  const created = await c.post('/api/users/me/contacts', {
    name: 'Test Contact', phone: '0300-1234567', relation: 'Friend',
  });
  assert.equal(created.status, 201);
  const id = created.body.contact.id;

  const del = await c.del(`/api/users/me/contacts/${id}`);
  assert.equal(del.status, 200);
});

test('notifications: list, unread count, mark read', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const list = await c.get('/api/notifications');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body.items));

  const count = await c.get('/api/notifications/unread-count');
  assert.equal(count.status, 200);

  const mark = await c.post('/api/notifications/read-all');
  assert.equal(mark.status, 200);
  assert.equal(mark.body.unreadCount, 0);
});

test('safety report creation validates and persists', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);

  const tooShort = await c.post('/api/reports', { category: 'safety', description: 'bad' });
  assert.equal(tooShort.status, 422);

  const ok = await c.post('/api/reports', {
    category: 'safety',
    description: 'The driver was driving recklessly on Canal Road and ignored traffic signals.',
  });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.report.status, 'open');

  const mine = await c.get('/api/reports');
  assert.ok(mine.body.items.some((r) => r.id === ok.body.report.id));
});

test('RBAC: student cannot access admin endpoints', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const res = await c.get('/api/admin/stats');
  assert.equal(res.status, 403);
});

test('admin can view stats, users, reports and audit logs', async () => {
  const c = makeClient();
  await loginAs(c, ADMIN);

  const stats = await c.get('/api/admin/stats');
  assert.equal(stats.status, 200);
  assert.ok(stats.body.users >= 8);

  const users = await c.get('/api/admin/users?limit=5');
  assert.equal(users.status, 200);
  assert.ok(users.body.items.length <= 5);
  assert.ok(users.body.meta);

  const reports = await c.get('/api/admin/reports');
  assert.equal(reports.status, 200);

  const logs = await c.get('/api/admin/audit-logs');
  assert.equal(logs.status, 200);
  assert.ok(logs.body.items.length > 0);
});

test('admin can suspend and reactivate a user', async () => {
  const admin = makeClient();
  await loginAs(admin, ADMIN);

  const target = await admin.get('/api/admin/users?q=bilal');
  const bilal = target.body.items[0];
  assert.ok(bilal);

  const suspend = await admin.post(`/api/admin/users/${bilal.id}/status`, { status: 'suspended' });
  assert.equal(suspend.status, 200);
  assert.equal(suspend.body.user.status, 'suspended');

  // Suspended user cannot log in.
  const blocked = await makeClient().post('/api/auth/login', {
    email: 'bilal@cfd.nu.edu.pk', password: 'Password123!',
  });
  assert.equal(blocked.status, 403);

  const reactivate = await admin.post(`/api/admin/users/${bilal.id}/status`, { status: 'active' });
  assert.equal(reactivate.status, 200);
});

test('logout revokes the session', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const before = await c.get('/api/users/me');
  assert.equal(before.status, 200);

  const out = await c.post('/api/auth/logout');
  assert.equal(out.status, 200);

  const after = await c.get('/api/users/me');
  assert.equal(after.status, 401);
});

test('password reset flow works', async () => {
  const c = makeClient();
  const forgot = await c.post('/api/auth/forgot-password', { email: 'sara@cfd.nu.edu.pk' });
  assert.equal(forgot.status, 200);
  assert.ok(forgot.body.devCode);
  assert.equal(forgot.body.emailDelivered, false);
  assert.equal(forgot.body.mailTransport, 'console');

  const reset = await c.post('/api/auth/reset-password', {
    email: 'sara@cfd.nu.edu.pk',
    code: forgot.body.devCode,
    password: 'NewPassword123!',
  });
  assert.equal(reset.status, 200);

  const login = await c.post('/api/auth/login', {
    email: 'sara@cfd.nu.edu.pk',
    password: 'NewPassword123!',
  });
  assert.equal(login.status, 200);

  // restore original password
  const forgot2 = await c.post('/api/auth/forgot-password', { email: 'sara@cfd.nu.edu.pk' });
  await c.post('/api/auth/reset-password', {
    email: 'sara@cfd.nu.edu.pk',
    code: forgot2.body.devCode,
    password: 'Password123!',
  });
});

test('request body size limit is enforced', async () => {
  const c = makeClient();
  await loginAs(c, DEMO);
  const huge = 'x'.repeat(200_000);
  const res = await c.post('/api/reports', { description: huge });
  assert.ok([413, 422].includes(res.status));
});

test('invalid JSON is rejected with 400', async () => {
  const res = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ not json',
  });
  assert.equal(res.status, 400);
});
