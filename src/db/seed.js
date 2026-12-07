'use strict';

/**
 * Seeds the database with a realistic FAST-NUCES campus dataset so every
 * screen in the app has content on first launch.
 *
 * Idempotent: running it twice will not duplicate users (it upserts by email).
 *
 *   npm run db:seed
 *
 * Demo logins (password is DEMO_PASSWORD, default "Password123!"):
 *   ayesha@cfd.nu.edu.pk   — driver with active rides + pending requests
 *   usman@cfd.nu.edu.pk    — driver
 *   maryam@cfd.nu.edu.pk   — driver
 *   sara@cfd.nu.edu.pk     — passenger with a confirmed booking
 *   admin@nu.edu.pk        — administrator
 */
const db = require('./index');
const { migrate } = require('./migrations');
const config = require('../config');
const { hashPassword } = require('../lib/crypto');
const logger = require('../lib/logger');

function hoursFromNow(h) {
  return new Date(Date.now() + h * 3600 * 1000).toISOString();
}

function daysAgo(d) {
  return new Date(Date.now() - d * 86400 * 1000).toISOString();
}

function upsertUser(u) {
  const existing = db.get('SELECT id FROM users WHERE email = ? COLLATE NOCASE', [u.email]);
  if (existing) {
    db.run(
      `UPDATE users SET name = ?, department = ?, phone = ?, vehicle_model = ?, vehicle_plate = ?,
          role = ?, email_verified = 1, status = 'active', password_hash = ?,
          rating_sum = ?, rating_count = ?, trips_count = ?
        WHERE id = ?`,
      [
        u.name,
        u.department,
        u.phone,
        u.vehicleModel,
        u.vehiclePlate,
        u.role || 'student',
        u.passwordHash,
        u.ratingSum || 0,
        u.ratingCount || 0,
        u.tripsCount || 0,
        existing.id,
      ]
    );
    return existing.id;
  }
  const { lastInsertRowid } = db.run(
    `INSERT INTO users (name, email, password_hash, role, email_verified, department, phone,
        vehicle_model, vehicle_plate, rating_sum, rating_count, trips_count, created_at)
     VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      u.name,
      u.email,
      u.passwordHash,
      u.role || 'student',
      u.department,
      u.phone,
      u.vehicleModel,
      u.vehiclePlate,
      u.ratingSum || 0,
      u.ratingCount || 0,
      u.tripsCount || 0,
      u.createdAt || daysAgo(30),
    ]
  );
  return Number(lastInsertRowid);
}

function upsertRide(r) {
  const existing = db.get(
    `SELECT id FROM rides WHERE driver_id = ? AND from_location = ? AND to_location = ? AND depart_at = ?`,
    [r.driverId, r.from, r.to, r.departAt]
  );
  if (existing) return existing.id;
  const { lastInsertRowid } = db.run(
    `INSERT INTO rides (driver_id, from_location, to_location, depart_at, seats_total, seats_available,
        fare, gender_only, pickup_note, vehicle_model, vehicle_plate, phone, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      r.driverId,
      r.from,
      r.to,
      r.departAt,
      r.seatsTotal,
      r.seatsAvailable,
      r.fare,
      r.genderOnly ? 1 : 0,
      r.pickupNote || null,
      r.vehicleModel,
      r.vehiclePlate,
      r.phone,
      r.status || 'active',
      r.createdAt || daysAgo(1),
    ]
  );
  return Number(lastInsertRowid);
}

function upsertBooking(b) {
  const existing = db.get(
    'SELECT id FROM bookings WHERE ride_id = ? AND passenger_id = ?',
    [b.rideId, b.passengerId]
  );
  if (existing) {
    db.run('UPDATE bookings SET status = ? WHERE id = ?', [b.status, existing.id]);
    return existing.id;
  }
  const { lastInsertRowid } = db.run(
    `INSERT INTO bookings (ride_id, passenger_id, seats, fare_total, pickup_note, status, responded_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      b.rideId,
      b.passengerId,
      b.seats || 1,
      b.fareTotal,
      b.pickupNote || null,
      b.status,
      b.status === 'pending' ? null : daysAgo(0.1),
      b.createdAt || daysAgo(0.05),
    ]
  );
  return Number(lastInsertRowid);
}

async function seed() {
  migrate();
  const demoPassword = await hashPassword(config.seed.demoPassword);
  const adminPassword = await hashPassword(config.seed.adminPassword);

  const users = [
    {
      name: 'Touseeq Ahmad',
      email: 'f240693@cfd.nu.edu.pk',
      department: 'BS Computer Science',
      phone: '0300-7654321',
      vehicleModel: 'Honda CD-70',
      vehiclePlate: 'FSD-4512',
      passwordHash: demoPassword,
      ratingSum: 24,
      ratingCount: 5,
      tripsCount: 11,
    },
    {
      name: 'Ayesha Khan',
      email: 'ayesha@cfd.nu.edu.pk',
      department: 'BSCS',
      phone: '0300-1234567',
      vehicleModel: 'Honda City',
      vehiclePlate: 'FSD-1234',
      passwordHash: demoPassword,
      ratingSum: 46,
      ratingCount: 10,
      tripsCount: 42,
    },
    {
      name: 'Usman Ali',
      email: 'usman@cfd.nu.edu.pk',
      department: 'BSSE',
      phone: '0321-9876543',
      vehicleModel: 'Suzuki Cultus',
      vehiclePlate: 'FSD-8821',
      passwordHash: demoPassword,
      ratingSum: 49,
      ratingCount: 10,
      tripsCount: 38,
    },
    {
      name: 'Maryam Siddiqui',
      email: 'maryam@cfd.nu.edu.pk',
      department: 'BSAI',
      phone: '0333-4567890',
      vehicleModel: 'Toyota Yaris',
      vehiclePlate: 'FSD-5510',
      passwordHash: demoPassword,
      ratingSum: 48,
      ratingCount: 10,
      tripsCount: 27,
    },
    {
      name: 'Sara Malik',
      email: 'sara@cfd.nu.edu.pk',
      department: 'BS Computer Science',
      phone: '0345-1112233',
      vehicleModel: null,
      vehiclePlate: null,
      passwordHash: demoPassword,
      ratingSum: 91,
      ratingCount: 19,
      tripsCount: 19,
    },
    {
      name: 'Bilal Ahmed',
      email: 'bilal@cfd.nu.edu.pk',
      department: 'BS Data Science',
      phone: '0301-5556677',
      vehicleModel: null,
      vehiclePlate: null,
      passwordHash: demoPassword,
      ratingSum: 54,
      ratingCount: 12,
      tripsCount: 12,
    },
    {
      name: 'Hamza Tariq',
      email: 'hamza@cfd.nu.edu.pk',
      department: 'BSEE',
      phone: '0312-2223344',
      vehicleModel: 'Suzuki Alto',
      vehiclePlate: 'FSD-3390',
      passwordHash: demoPassword,
      ratingSum: 18,
      ratingCount: 4,
      tripsCount: 6,
    },
    {
      name: 'Campus Administrator',
      email: config.seed.adminEmail,
      department: 'Student Affairs',
      phone: '041-111-128-128',
      vehicleModel: null,
      vehiclePlate: null,
      passwordHash: adminPassword,
      role: 'admin',
    },
  ];

  const ids = {};
  for (const u of users) {
    ids[u.email] = upsertUser(u);
  }

  const touseeq = ids['f240693@cfd.nu.edu.pk'];
  const ayesha = ids['ayesha@cfd.nu.edu.pk'];
  const usman = ids['usman@cfd.nu.edu.pk'];
  const maryam = ids['maryam@cfd.nu.edu.pk'];
  const sara = ids['sara@cfd.nu.edu.pk'];
  const bilal = ids['bilal@cfd.nu.edu.pk'];
  const hamza = ids['hamza@cfd.nu.edu.pk'];

  // Rides — times are relative to "now" so the app always shows upcoming rides.
  const rideIds = {
    ayesha: upsertRide({
      driverId: ayesha,
      from: 'DHA Colony',
      to: 'FAST Campus',
      departAt: hoursFromNow(0.42),
      seatsTotal: 2,
      seatsAvailable: 2,
      fare: 150,
      genderOnly: false,
      pickupNote: 'DHA Main Gate, near the pharmacy',
      vehicleModel: 'Honda City',
      vehiclePlate: 'FSD-1234',
      phone: '0300-1234567',
    }),
    usman: upsertRide({
      driverId: usman,
      from: 'Peoples Colony',
      to: 'FAST Campus',
      departAt: hoursFromNow(0.67),
      seatsTotal: 2,
      seatsAvailable: 1,
      fare: 120,
      genderOnly: true,
      pickupNote: 'Peoples Colony Chowk',
      vehicleModel: 'Suzuki Cultus',
      vehiclePlate: 'FSD-8821',
      phone: '0321-9876543',
    }),
    maryam: upsertRide({
      driverId: maryam,
      from: 'Canal Road',
      to: 'FAST Campus',
      departAt: hoursFromNow(0.92),
      seatsTotal: 3,
      seatsAvailable: 3,
      fare: 140,
      genderOnly: false,
      pickupNote: 'Canal Road Bridge bus stop',
      vehicleModel: 'Toyota Yaris',
      vehiclePlate: 'FSD-5510',
      phone: '0333-4567890',
    }),
    hamza: upsertRide({
      driverId: hamza,
      from: 'FAST Campus',
      to: 'DHA Colony',
      departAt: hoursFromNow(6),
      seatsTotal: 3,
      seatsAvailable: 3,
      fare: 130,
      genderOnly: false,
      pickupNote: 'FAST Main Gate after 5pm',
      vehicleModel: 'Suzuki Alto',
      vehiclePlate: 'FSD-3390',
      phone: '0312-2223344',
    }),
    ayeshaReturn: upsertRide({
      driverId: ayesha,
      from: 'FAST Campus',
      to: 'DHA Colony',
      departAt: hoursFromNow(9),
      seatsTotal: 3,
      seatsAvailable: 3,
      fare: 150,
      genderOnly: false,
      pickupNote: 'FAST Main Gate',
      vehicleModel: 'Honda City',
      vehiclePlate: 'FSD-1234',
      phone: '0300-1234567',
    }),
  };

  // Bookings — Ayesha's ride has two pending requests (matches the "Requests (2)" badge).
  upsertBooking({
    rideId: rideIds.ayesha,
    passengerId: sara,
    seats: 1,
    fareTotal: 150,
    pickupNote: 'DHA Colony Main Gate',
    status: 'pending',
  });
  upsertBooking({
    rideId: rideIds.ayesha,
    passengerId: bilal,
    seats: 1,
    fareTotal: 150,
    pickupNote: 'Canal Bridge Stop',
    status: 'pending',
  });
  // Usman's ride already has one confirmed passenger.
  upsertBooking({
    rideId: rideIds.usman,
    passengerId: sara,
    seats: 1,
    fareTotal: 120,
    pickupNote: 'Peoples Colony Chowk',
    status: 'confirmed',
  });
  // Touseeq has a confirmed booking on Maryam's ride (shows in "Booked").
  upsertBooking({
    rideId: rideIds.maryam,
    passengerId: touseeq,
    seats: 1,
    fareTotal: 140,
    pickupNote: 'Canal Road Bridge',
    status: 'confirmed',
  });
  // A completed trip so ratings/stats look alive.
  const pastRide = upsertRide({
    driverId: maryam,
    from: 'Canal Road',
    to: 'FAST Campus',
    departAt: daysAgo(2),
    seatsTotal: 3,
    seatsAvailable: 2,
    fare: 140,
    genderOnly: false,
    vehicleModel: 'Toyota Yaris',
    vehiclePlate: 'FSD-5510',
    phone: '0333-4567890',
    status: 'completed',
    createdAt: daysAgo(3),
  });
  upsertBooking({
    rideId: pastRide,
    passengerId: touseeq,
    seats: 1,
    fareTotal: 140,
    status: 'completed',
    createdAt: daysAgo(3),
  });

  // Saved routes for the demo user.
  const savedRoutes = [
    { userId: touseeq, label: 'DHA Colony to Campus', from: 'DHA Colony', to: 'FAST Campus', time: '08:15', seats: 2, fare: 150 },
    { userId: touseeq, label: 'Campus to DHA Colony', from: 'FAST Campus', to: 'DHA Colony', time: '17:00', seats: 3, fare: 150 },
    { userId: ayesha, label: 'DHA Colony to Campus', from: 'DHA Colony', to: 'FAST Campus', time: '08:15', seats: 2, fare: 150 },
  ];
  for (const r of savedRoutes) {
    db.run(
      `INSERT INTO saved_routes (user_id, label, from_location, to_location, default_time, default_seats, default_fare)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, from_location, to_location) DO UPDATE SET
         label = excluded.label, default_time = excluded.default_time,
         default_seats = excluded.default_seats, default_fare = excluded.default_fare`,
      [r.userId, r.label, r.from, r.to, r.time, r.seats, r.fare]
    );
  }

  // Trusted contacts for the demo user (Safety screen shows "2 saved").
  for (const c of [
    { name: 'Ammi', phone: '0300-1112222', relation: 'Family' },
    { name: 'Bilal (roommate)', phone: '0345-9998887', relation: 'Friend' },
  ]) {
    const exists = db.get(
      'SELECT id FROM trusted_contacts WHERE user_id = ? AND phone = ?',
      [touseeq, c.phone]
    );
    if (!exists) {
      db.run(
        'INSERT INTO trusted_contacts (user_id, name, phone, relation) VALUES (?, ?, ?, ?)',
        [touseeq, c.name, c.phone, c.relation]
      );
    }
  }

  // One open safety report so the admin queue isn't empty.
  const existingReport = db.get('SELECT id FROM reports LIMIT 1');
  if (!existingReport) {
    db.run(
      `INSERT INTO reports (reporter_id, reported_user_id, ride_id, category, description, status)
       VALUES (?, ?, ?, 'no_show', ?, 'open')`,
      [
        sara,
        hamza,
        rideIds.hamza,
        'Driver did not show up at the agreed pickup point and did not answer calls. Waited 25 minutes.',
      ]
    );
  }

  // A welcome notification for the demo user.
  const hasNotif = db.get('SELECT id FROM notifications WHERE user_id = ? LIMIT 1', [touseeq]);
  if (!hasNotif) {
    db.run(
      `INSERT INTO notifications (user_id, type, title, body) VALUES (?, 'system.welcome', ?, ?)`,
      [touseeq, 'Welcome to UniDrive', 'Your account is verified. Post a ride or book a seat to get started.']
    );
  }

  const counts = {
    users: db.get('SELECT COUNT(*) AS c FROM users').c,
    rides: db.get('SELECT COUNT(*) AS c FROM rides').c,
    bookings: db.get('SELECT COUNT(*) AS c FROM bookings').c,
    savedRoutes: db.get('SELECT COUNT(*) AS c FROM saved_routes').c,
    contacts: db.get('SELECT COUNT(*) AS c FROM trusted_contacts').c,
  };

  return counts;
}

if (require.main === module) {
  seed()
    .then((counts) => {
      console.log('\n✓ Demo data seeded');
      console.log(`  users: ${counts.users}  rides: ${counts.rides}  bookings: ${counts.bookings}`);
      console.log(`  saved routes: ${counts.savedRoutes}  trusted contacts: ${counts.contacts}`);
      console.log('\n  Demo logins (password: ' + config.seed.demoPassword + ')');
      console.log('    f240693@cfd.nu.edu.pk   (student / demo user)');
      console.log('    ayesha@cfd.nu.edu.pk    (driver with pending requests)');
      console.log('    sara@cfd.nu.edu.pk      (passenger)');
      console.log('  Admin login (password: ' + config.seed.adminPassword + ')');
      console.log(`    ${config.seed.adminEmail}\n`);
      db.close();
    })
    .catch((err) => {
      logger.error('seed failed', { error: err.message, stack: err.stack });
      process.exitCode = 1;
    });
}

module.exports = { seed };
