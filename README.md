# UniDrive — Campus Ride-Sharing Backend

A complete, production-quality REST API and integrated frontend for **UniDrive**, a verified student ride-sharing app for FAST-NUCES. The backend is built on **Node.js with zero third-party runtime dependencies** — it uses Node's built-in HTTP server, `node:sqlite` database driver, and `crypto` for secure password hashing. This means there is nothing to `npm install`; it runs anywhere Node 22.5+ is installed.

> The original single-file prototype (`UniDrive.html`) used hardcoded arrays for rides and requests. Every screen has now been wired to a real, persistent database with authentication, authorization, validation and a full booking lifecycle. The visual design is unchanged.

---

## Table of contents

1. [Quick start](#quick-start)
2. [Demo accounts](#demo-accounts)
3. [What the frontend can now do](#what-the-frontend-can-now-do)
4. [Architecture](#architecture)
5. [Project structure](#project-structure)
6. [Database schema](#database-schema)
7. [API reference](#api-reference)
8. [Authentication & security](#authentication--security)
9. [Configuration](#configuration)
10. [Email & verification](#email--verification)
11. [Testing](#testing)
12. [Deployment — a permanent public link](#deployment--a-permanent-public-link)
13. [Connecting your original frontend file](#connecting-your-original-frontend-file)
14. [Troubleshooting](#troubleshooting)

---

## Quick start

**Requirements:** Node.js **22.5 or newer** (the built-in `node:sqlite` module landed in 22.5). Check with `node -v`.

```bash
# 1. Enter the project
cd unidrive-backend

# 2. Create your environment file (optional — sane defaults exist)
#    Windows PowerShell:
Copy-Item .env.example .env
#    macOS / Linux:
cp .env.example .env

# 3. Create the database and load demo data
npm run setup        # = db:reset + db:seed

# 4. Start the server
npm start
```

Open **http://localhost:4000** in a browser. The backend serves the integrated frontend and the API from the same origin, so cookies and CSRF work with no CORS setup.

That's the whole setup — no `npm install` step is required because there are no dependencies.

### All npm scripts

| Command | What it does |
| --- | --- |
| `npm start` | Start the API + frontend server |
| `npm run dev` | Start with auto-restart on file changes (`--watch`) |
| `npm run setup` | Reset the database and load demo data |
| `npm run db:migrate` | Create tables/indexes (non-destructive) |
| `npm run db:reset` | **Drop** all tables and recreate them |
| `npm run db:seed` | Insert demo users, rides, bookings, etc. |
| `npm test` | Run the full end-to-end API test suite |

---

## Demo accounts

After `npm run setup`, these accounts exist (all passwords below):

| Email | Password | Role | Notes |
| --- | --- | --- | --- |
| `f240693@cfd.nu.edu.pk` | `Password123!` | student | The demo user — has saved routes, contacts, bookings |
| `ayesha@cfd.nu.edu.pk` | `Password123!` | student | Driver with **2 pending seat requests** to accept/decline |
| `usman@cfd.nu.edu.pk` | `Password123!` | student | Driver (same-gender-only ride) |
| `maryam@cfd.nu.edu.pk` | `Password123!` | student | Driver |
| `sara@cfd.nu.edu.pk` | `Password123!` | student | Passenger with a confirmed booking |
| `admin@nu.edu.pk` | `Admin123!` | admin | Admin endpoints (stats, user management, reports) |

**A 2-minute demo script that shows everything working:**

1. Log in as `f240693@cfd.nu.edu.pk` → the home screen lists real rides from the database.
2. Tap a ride → **Book** → confirm. The request is created as *pending*.
3. Log out, log in as `ayesha@cfd.nu.edu.pk` → **My Rides → Requests** shows the incoming request.
4. **Accept** it. Now log back in as the demo user → **My Rides → Booked** shows it *confirmed*, and the driver's phone number is unlocked.
5. **Post Ride** creates a real ride (and saves the route for next time). **Profile → Edit** updates your details. **Safety → Report** files a report that appears in the admin queue.

---

## What the frontend can now do

Every interaction in the original design maps to a real backend operation:

| Screen / action | Backend behaviour |
| --- | --- |
| Login / Sign up / Verify (S-01) | Register with `.edu.pk` email, 6-digit email verification, session login |
| Home — ride list, search, chips (S-02) | `GET /api/rides` with search, gender filter, "leaving soon" window, sorting, pagination |
| Ride details (S-03) | `GET /api/rides/:id`; contact details hidden until confirmed |
| Confirm booking (S-04) | `POST /api/rides/:id/bookings` |
| Booking status (S-05) | Pending vs confirmed; driver phone unlocked only when confirmed |
| Post a ride + saved routes (S-06/07) | `POST /api/rides`; auto-saves the route; saved-route picker |
| My Rides: Booked / Posted / Requests (S-08) | `GET /api/bookings`, `GET /api/rides/mine`, `GET /api/bookings/incoming` |
| Request details, accept/decline (S-09) | `POST /api/bookings/:id/respond` |
| Safety: share trip, contacts, emergency, report (S-10) | Trusted-contacts CRUD, `POST /api/reports`, WhatsApp share, tel: links |
| Profile: view, edit, log out (S-11) | `GET/PATCH /api/users/me`, `POST /api/auth/logout` |

---

## Architecture

Clean, layered, and dependency-free:

```
HTTP request
   │
   ▼
server.js ── pipeline: security headers → CORS → logging → session → rate limit
   │                    → static frontend → JSON parse → CSRF → router
   ▼
routes/         Declarative route table (method, path, middleware, controller)
   │
   ▼
controllers/    HTTP in/out only: validate input, call a service, shape response
   │
   ▼
services/       Business rules and transactions (rides, bookings, auth, …)
   │
   ▼
models/         SQL access + row shaping (rides, bookings)
   │
   ▼
db/             node:sqlite connection, schema, migrations, seed
```

Cross-cutting concerns live in `lib/` (http, crypto, validation, router, rate-limit, logging, pagination) and `middleware/` (auth, CSRF, security headers, error handling).

**Why zero dependencies?** The requirements asked for the *most appropriate* stack, not the most fashionable. This is a course project that must run reliably for a grader on any machine. A zero-dependency Node service eliminates `npm install` failures, supply-chain risk, and version drift, while still demonstrating real architecture: layered separation, parameterised SQL, secure password hashing, signed sessions, CSRF protection, rate limiting, and a full test suite. Every third-party library that would normally be used here (Express, bcrypt, jsonwebtoken, express-rate-limit, dotenv, nodemailer) is replaced by a small, readable, tested built-in equivalent.

---

## Project structure

```
unidrive-backend/
├── package.json              # scripts + engines (no dependencies)
├── .env.example              # documented environment template
├── .gitignore
├── public/
│   └── index.html            # integrated frontend (served at /)
├── src/
│   ├── server.js             # HTTP server + request pipeline
│   ├── config/index.js       # env loading & typed config
│   ├── routes/index.js       # all API routes + access levels
│   ├── controllers/          # auth, users, rides, bookings,
│   │                         #   notifications, reports, admin
│   ├── services/             # auth, sessions, rides, bookings, users,
│   │                         #   reports, ratings, mail, notifications, audit
│   ├── models/               # ride.js, booking.js
│   ├── middleware/           # auth, security, rate-limit, request-logger,
│   │                         #   error-handler
│   ├── lib/                  # http, crypto, validate, router, rate-limit,
│   │                         #   logger, pagination, static, errors
│   └── db/
│       ├── index.js          # SQLite connection + helpers
│       ├── schema.sql        # full schema (tables, keys, indexes)
│       ├── migrations.js     # apply/reset schema
│       └── seed.js           # demo data
├── tests/
│   └── api.test.js           # 31 end-to-end tests
└── data/                     # created at runtime: unidrive.db, outbox/
```

---

## Database schema

SQLite, with foreign keys, constraints and indexes. Full DDL is in `src/db/schema.sql`.

| Table | Purpose | Key relationships |
| --- | --- | --- |
| `users` | Accounts, profile, vehicle, rating aggregates | — |
| `email_verifications` | Hashed 6-digit codes with expiry & attempt counts | → `users` |
| `sessions` | Opaque session-token hashes + CSRF token, revocable | → `users` |
| `rides` | Posted rides (route, time, seats, fare, flags, status) | → `users` (driver) |
| `bookings` | Seat requests with lifecycle status | → `rides`, `users` |
| `saved_routes` | Per-user reusable routes | → `users` |
| `trusted_contacts` | Safety contacts | → `users` |
| `reports` | Safety reports for admin review | → `users`, `rides`, `bookings` |
| `notifications` | In-app notifications | → `users` |
| `ratings` | One rating per completed booking; feeds `users.rating_sum` | → `bookings`, `users` |
| `audit_logs` | Security-relevant events | → `users` |

Design notes: seat counts are denormalised on `rides` (`seats_available`) and adjusted inside transactions so a booking can never oversell; `bookings` has a `UNIQUE(ride_id, passenger_id)` constraint to prevent duplicates; status columns use `CHECK` constraints; and every hot query path is indexed (`rides.depart_at`, `bookings.ride_id`, `sessions.expires_at`, …).

### Switching to PostgreSQL

The data layer is isolated in `src/db/`. To move to PostgreSQL you would replace `src/db/index.js` with a `pg` client exposing the same `get/all/run/transaction` helpers and translate `schema.sql` (mostly mechanical: `INTEGER PRIMARY KEY AUTOINCREMENT` → `GENERATED ALWAYS AS IDENTITY`, `strftime(...)` defaults → `now()`). Services and controllers require no changes because they only use the helper interface. For a course submission, SQLite is recommended because it needs zero setup.

---

## API reference

Base URL: `http://localhost:4000`. All request and response bodies are JSON. Errors use a consistent envelope:

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Please correct the highlighted fields.",
             "details": { "email": "Enter a valid email address." }, "requestId": "…" } }
```

**Access levels:** 🌐 public · 🔑 authenticated · ✅ verified student · 🛡️ admin

### Auth

| Method | Path | Access | Body / notes |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | 🌐 | `{name, email, password, department?}` → `201 {user, verificationRequired, emailDelivered, mailTransport, devCode?}` |
| POST | `/api/auth/verify-email` | 🌐 | `{email, code}` → `200 {user, csrfToken}` (opens a session) |
| POST | `/api/auth/resend-verification` | 🌐 | `{email}` |
| POST | `/api/auth/login` | 🌐 | `{email, password}` → `200 {user, csrfToken}` + session cookie |
| POST | `/api/auth/logout` | 🌐 | Revokes the session |
| GET | `/api/auth/me` | 🌐 | `{user|null}` (current session) |
| POST | `/api/auth/forgot-password` | 🌐 | `{email}` |
| POST | `/api/auth/reset-password` | 🌐 | `{email, code, password}` |

### Profile & self-service

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/users/me` | 🔑 | Profile + saved routes + contacts |
| PATCH | `/api/users/me` | 🔑 | `{name?, department?, phone?, vehicleModel?, vehiclePlate?, language?}` |
| POST | `/api/users/me/password` | 🔑 | `{currentPassword, newPassword}` |
| DELETE | `/api/users/me` | 🔑 | `{password}` |
| GET | `/api/users/me/stats` | 🔑 | Ride/booking counters |
| GET/POST | `/api/users/me/saved-routes` | 🔑 | List / add a saved route |
| DELETE | `/api/users/me/saved-routes/:id` | 🔑 | |
| GET/POST | `/api/users/me/contacts` | 🔑 | List / add trusted contact |
| DELETE | `/api/users/me/contacts/:id` | 🔑 | |

### Rides

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/rides` | 🌐 | Query: `q, from, to, genderOnly, after, before, sort(departAt\|fare\|seats\|createdAt), order, page, limit` |
| GET | `/api/rides/mine` | 🔑 | Rides you posted |
| GET | `/api/rides/:id` | 🌐 | Contact hidden unless driver/confirmed passenger |
| POST | `/api/rides` | ✅ | `{from, to, departAt(ISO), seats(1-4), fare, genderOnly?, pickupNote?}` |
| PATCH | `/api/rides/:id` | 🔑 | Driver/admin only; capacity can't drop below confirmed seats |
| POST | `/api/rides/:id/cancel` | 🔑 | Cancels ride + declines pending, notifies passengers |
| POST | `/api/rides/:id/complete` | 🔑 | Marks completed, increments trip counters |
| DELETE | `/api/rides/:id` | 🔑 | Driver/admin; ride must be cancelled first |

### Bookings

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| POST | `/api/rides/:rideId/bookings` | ✅ | `{seats?, pickupNote?, message?}` |
| GET | `/api/bookings` | 🔑 | Your bookings (`?status=`) |
| GET | `/api/bookings/incoming` | 🔑 | Requests on your rides (`?status=pending`) |
| GET | `/api/bookings/pending-count` | 🔑 | Badge count |
| GET | `/api/bookings/:id` | 🔑 | Participant only |
| POST | `/api/bookings/:id/respond` | 🔑 | `{decision: "accept" \| "decline"}` |
| POST | `/api/bookings/:id/cancel` | 🔑 | Passenger cancels; seat returns |

### Notifications, reports, admin

| Method | Path | Access | Notes |
| --- | --- | --- | --- |
| GET | `/api/notifications` | 🔑 | `?unread=true&limit=` |
| GET | `/api/notifications/unread-count` | 🔑 | |
| POST | `/api/notifications/read-all` | 🔑 | |
| POST | `/api/notifications/:id/read` | 🔑 | |
| POST | `/api/reports` | ✅ | `{category, description, reportedUserId?, rideId?, bookingId?}` |
| GET | `/api/reports` | 🔑 | Your reports |
| POST | `/api/bookings/:id/rating` | 🔑 | `{score (1-5), comment?}` — either party may rate a completed trip |
| GET | `/api/ratings` | 🔑 | Ratings you have written |
| GET | `/api/admin/stats` | 🛡️ | Platform counters |
| GET | `/api/admin/users` | 🛡️ | `?q=&status=&role=&page=&limit=` |
| GET | `/api/admin/users/:id` | 🛡️ | |
| POST | `/api/admin/users/:id/status` | 🛡️ | `{status: "active"\|"suspended"}` |
| POST | `/api/admin/users/:id/role` | 🛡️ | `{role: "student"\|"admin"}` |
| GET | `/api/admin/reports` | 🛡️ | Review queue (`?status=`) |
| POST | `/api/admin/reports/:id/resolve` | 🛡️ | `{status, resolutionNote?}` |
| GET | `/api/admin/audit-logs` | 🛡️ | Paginated audit trail |
| GET | `/api/health` | 🌐 | Liveness check |

### Example requests (curl)

```bash
# Health
curl http://localhost:4000/api/health

# Register (dev returns devCode so you can verify without email)
curl -X POST http://localhost:4000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Ali Raza","email":"ali@cfd.nu.edu.pk","password":"Password123!","department":"BSCS"}'

# Verify (use the devCode from the response)
curl -X POST http://localhost:4000/api/auth/verify-email \
  -H "Content-Type: application/json" \
  -d '{"email":"ali@cfd.nu.edu.pk","code":"123456"}' -c cookies.txt

# Log in and save the session cookie
curl -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"f240693@cfd.nu.edu.pk","password":"Password123!"}' -c cookies.txt

# List rides (public)
curl "http://localhost:4000/api/rides?q=campus&limit=5"

# Post a ride (needs the session cookie + CSRF header from the csrf cookie)
curl -X POST http://localhost:4000/api/rides -b cookies.txt \
  -H "Content-Type: application/json" -H "X-CSRF-Token: <value of unidrive_csrf cookie>" \
  -d '{"from":"DHA Colony","to":"FAST Campus","departAt":"2026-12-08T08:15:00.000Z","seats":2,"fare":150}'
```

> For browser clients the CSRF token is read automatically from the readable `unidrive_csrf` cookie and sent as the `X-CSRF-Token` header — the integrated frontend already does this. API clients using a `Authorization: Bearer <token>` header are exempt from CSRF checks.

---

## Authentication & security

- **Password hashing:** scrypt (memory-hard KDF, OWASP parameters N=2¹⁵, r=8, p=1) with a per-password random salt, stored in PHC format. Constant-time verification.
- **Sessions:** opaque 256-bit random tokens in an `HttpOnly`, `SameSite=Lax` cookie. Only the SHA-256 hash is stored server-side, so a database leak can't be replayed. Sessions are revocable (logout, password change, suspension) and expire after `SESSION_TTL_HOURS`.
- **CSRF:** double-submit token — a per-session token in a readable cookie that must be echoed in the `X-CSRF-Token` header for state-changing requests.
- **Authorization:** role-based (`student` / `admin`) plus ownership checks (only the driver can manage a ride; only participants can see a booking). Email verification gates posting/booking.
- **Input validation:** a declarative schema validator enforces type, length, range, enum, email-domain and phone rules, and strips control characters. All SQL uses parameterised statements — no string concatenation — preventing injection.
- **Account protection:** login lockout after repeated failures, uniform "incorrect email or password" errors (no user enumeration), rate limiting per IP and per IP+email on auth routes, and a body-size cap.
- **Response hardening:** CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, referrer policy, and HSTS in production. Errors never leak stack traces or internals; each carries a `requestId` for correlation.
- **Audit trail:** logins, registrations, verifications, ride/booking state changes, admin actions and reports are recorded in `audit_logs`.

---

## Configuration

Copy `.env.example` to `.env`. Every value has a safe default, so the app runs with an empty `.env`. Key settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4000` | HTTP port |
| `NODE_ENV` | `development` | `development` exposes verification codes in API responses for easy demos |
| `DATABASE_PATH` | `./data/unidrive.db` | SQLite file |
| `SESSION_TTL_HOURS` | `168` | Session lifetime (7 days) |
| `COOKIE_SECURE` | `false` | **Set `true` in production (HTTPS)** |
| `ALLOWED_EMAIL_DOMAINS` | `edu.pk` | Accepted university email suffixes |
| `REQUIRE_EMAIL_VERIFICATION` | `true` | Enforce email verification |
| `MAIL_TRANSPORT` | `console` | `console` / `file` / `smtp` |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_AUTH_MAX` | `240` / `20` | Requests per minute (global / auth) |
| `ADMIN_PASSWORD` / `DEMO_PASSWORD` | see file | Seed credentials |

**Production checklist:** set `NODE_ENV=production`, `COOKIE_SECURE=true`, a strong `ADMIN_PASSWORD`, configure `MAIL_TRANSPORT=smtp`, run behind HTTPS, and set `TRUST_PROXY=true` if behind a reverse proxy.

---

## Email & verification

Email verification is a 6-digit code stored as a hash with a 15-minute expiry and an attempt limit. Three transports:

- **console** (default) — the email is printed to the server log.
- **file** — `.eml` files are written to `data/outbox/` (nice for offline demos and screenshots).
- **smtp** — real delivery over implicit TLS or STARTTLS, implemented with Node's built-in `tls`/`net` modules. Fill in `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`.

Every response that issues a code reports what happened to it:

```json
{ "verificationRequired": true, "emailDelivered": false, "mailTransport": "console", "devCode": "837274" }
```

`emailDelivered` is `true` only when the message actually went to an SMTP
server. When it is `false` and `EXPOSE_VERIFICATION_CODE` is on (the default
outside production), the code comes back as `devCode` and the UI shows it in a
notice above the input. It is never pre-filled, so the code is genuinely typed
and checked. Configuring `MAIL_TRANSPORT=smtp` makes `emailDelivered` true and
suppresses `devCode` automatically, even if `EXPOSE_VERIFICATION_CODE` is still
on.

If a send fails (SMTP down, bad credentials), the error is logged as
`verification email could not be sent` with the server's reply, the account is
still created, and the user can tap **Resend code** once mail is fixed.

---

## Testing

The suite uses Node's built-in test runner — no dependencies. It spins up the server against a throwaway database and exercises the real HTTP surface.

```bash
npm test
```

Coverage includes: health/security headers, 404 envelope, registration validation (email domain, weak password), full register→verify→login, duplicate email, uniform login failures, profile/stats, auth guards, CSRF rejection, ride search (filter/search/sort/pagination), contact hiding, ride creation validation, self-booking prevention, the complete booking lifecycle (request→accept→contact unlock→complete), decline notifications, cancellation returning seats, full-ride rejection, profile update, saved-routes and contacts CRUD, notifications, report creation, RBAC, admin user management (suspend/reactivate), logout revocation, password reset, body-size limit and invalid JSON.

**Expected result:** `# tests 31  # pass 31  # fail 0`.

---

## Deployment — a permanent public link

A tunnel (`cloudflared`, `ngrok`) gives a URL that dies when your laptop closes. For a link that works **all the time**, run the app on a hosting service.

**Full step-by-step instructions are in [`DEPLOY.md`](DEPLOY.md)** — GitHub upload, Render blueprint deploy, verification, sharing, updating, changing settings, plus Railway and VPS alternatives and a troubleshooting section.

In short: push the project to GitHub, connect the repository at https://render.com, and Render reads `render.yaml` to configure everything (Node 24, production mode, secure cookies, proxy trust, auto-seeding, health check). You get a URL like `https://unidrive.onrender.com` that stays up whether your laptop is on or off.

The app is ready for hosting out of the box: on boot it creates its own database and schema, so no shell commands are needed on the server. `SEED_ON_START` reloads demo data automatically on hosts with ephemeral storage, and `EXPOSE_VERIFICATION_CODE` keeps signup working without an SMTP server.

### Two things to know about free tiers

**Sleeping.** Render's free service sleeps after ~15 minutes with no traffic. The next visit takes about 50 seconds to wake, then it's fast. If you're demoing live, open the link a minute beforehand to wake it.

**Ephemeral storage.** Free tiers wipe the filesystem on every deploy or restart, so the SQLite database is recreated. `SEED_ON_START=true` re-seeds the demo data automatically, so the app always looks populated — but accounts your friends create are lost on redeploy. For persistence, upgrade the instance and attach a disk mounted at `/opt/render/project/src/data`, keeping `DATABASE_PATH=./data/unidrive.db`.

### Production settings that matter

`COOKIE_SECURE=true` is required — hosting is HTTPS-only, and browsers reject non-secure session cookies there. `TRUST_PROXY=true` lets the app read the real visitor IP from the proxy headers so rate limiting is per-person instead of shared. `EXPOSE_VERIFICATION_CODE=true` (set in `render.yaml`) lets friends register without an email server: the code appears in a notice on the verification screen. Set it to `false` once you configure `MAIL_TRANSPORT=smtp` — the API stops returning codes on its own as soon as email is actually being delivered. And change `ADMIN_PASSWORD` from its default before sharing the link widely.

### Cost summary

Render free: $0, sleeps when idle, data resets on redeploy. Railway: ~$5/month after the trial, no sleeping. A cheap VPS (~$4/month) with a persistent disk is the most durable option if this needs to stay online for a semester — run it under `pm2` behind Caddy for HTTPS. All three are covered in `DEPLOY.md`.

---

## Connecting your original frontend file

The integrated frontend lives at `public/index.html` and is served automatically at `/`. If you prefer to keep working from your original `UniDrive.html`, you can serve it from this backend too:

1. Copy your file into `public/` and rename it `index.html` (replacing the integrated one), **or** keep both and open the integrated one at `/`.
2. In your HTML, replace the hardcoded `rides` / `requests` arrays with `fetch('/api/…')` calls. The patterns used in `public/index.html` show exactly how: a small `API` helper that attaches the CSRF header, `credentials: 'same-origin'`, and per-screen load functions.
3. Keep the frontend and API on the same origin (served by this server) so cookies flow without CORS configuration. If you must host the frontend elsewhere, add its origin to `CORS_ORIGINS` in `.env`.

The integrated `public/index.html` is a drop-in upgrade of your design: identical CSS, screens, navigation and layout, with the dummy data replaced by live API calls, plus the extra form fields that real authentication and reporting require (signup name/password, verification code, report description, profile editor).

---

## Troubleshooting

**`node:sqlite` / "Cannot find module" errors** — You're on Node older than 22.5. Run `node -v` and upgrade to Node 22 LTS or newer.

**"Please verify your university email before logging in"** — In development the verification code is shown on screen and in the API response. In production, check your mail transport / SMTP settings.

**Login works but actions return 403** — That's CSRF protection. Make sure the client sends the `X-CSRF-Token` header equal to the `unidrive_csrf` cookie. The integrated frontend does this automatically.

**Port already in use** — Change `PORT` in `.env` or stop the other process.

**Reset everything** — `npm run setup` drops and recreates all tables and reloads demo data.

**Windows note** — The npm scripts use only cross-platform Node commands, so they work in PowerShell, CMD, and Git Bash without modification.
