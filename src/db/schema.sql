-- ============================================================================
-- UniDrive database schema (SQLite)
-- Applied by `npm run db:migrate`. Safe to re-run: uses IF NOT EXISTS.
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  name                  TEXT    NOT NULL,
  email                 TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  password_hash         TEXT    NOT NULL,
  role                  TEXT    NOT NULL DEFAULT 'student'
                          CHECK (role IN ('student', 'admin')),
  status                TEXT    NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active', 'suspended')),
  email_verified        INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  department            TEXT,
  phone                 TEXT,
  vehicle_model         TEXT,
  vehicle_plate         TEXT,
  language              TEXT    NOT NULL DEFAULT 'en',
  rating_sum            INTEGER NOT NULL DEFAULT 0,
  rating_count          INTEGER NOT NULL DEFAULT 0,
  trips_count           INTEGER NOT NULL DEFAULT 0,
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until          TEXT,
  last_login_at         TEXT,
  created_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at            TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users (email);

-- ---------------------------------------------------------------------------
-- email_verifications  (6-digit codes; only the hash is stored)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_verifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  code_hash   TEXT    NOT NULL,
  purpose     TEXT    NOT NULL DEFAULT 'signup'
                CHECK (purpose IN ('signup', 'email_change', 'password_reset')),
  attempts    INTEGER NOT NULL DEFAULT 0,
  expires_at  TEXT    NOT NULL,
  consumed_at TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_verif_user ON email_verifications (user_id, purpose);

-- ---------------------------------------------------------------------------
-- sessions  (opaque token hash + CSRF token; revocable server-side)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT    PRIMARY KEY,             -- sha256(token)
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  csrf_token   TEXT    NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  expires_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

-- ---------------------------------------------------------------------------
-- rides
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS rides (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  driver_id        INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  from_location    TEXT    NOT NULL,
  to_location      TEXT    NOT NULL,
  depart_at        TEXT    NOT NULL,               -- ISO 8601 UTC
  seats_total      INTEGER NOT NULL CHECK (seats_total BETWEEN 1 AND 4),
  seats_available  INTEGER NOT NULL CHECK (seats_available >= 0),
  fare             INTEGER NOT NULL CHECK (fare >= 0 AND fare <= 100000),
  gender_only      INTEGER NOT NULL DEFAULT 0 CHECK (gender_only IN (0, 1)),
  pickup_note      TEXT,
  vehicle_model    TEXT,
  vehicle_plate    TEXT,
  phone            TEXT,
  status           TEXT    NOT NULL DEFAULT 'active'
                     CHECK (status IN ('active', 'full', 'cancelled', 'completed')),
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (seats_available <= seats_total)
);

CREATE INDEX IF NOT EXISTS idx_rides_depart  ON rides (depart_at);
CREATE INDEX IF NOT EXISTS idx_rides_status  ON rides (status);
CREATE INDEX IF NOT EXISTS idx_rides_driver  ON rides (driver_id);
CREATE INDEX IF NOT EXISTS idx_rides_route   ON rides (from_location, to_location);

-- ---------------------------------------------------------------------------
-- bookings  (a passenger requesting a seat on a ride)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS bookings (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  ride_id      INTEGER NOT NULL REFERENCES rides (id) ON DELETE CASCADE,
  passenger_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  seats        INTEGER NOT NULL DEFAULT 1 CHECK (seats BETWEEN 1 AND 4),
  fare_total   INTEGER NOT NULL CHECK (fare_total >= 0),
  pickup_note  TEXT,
  message      TEXT,
  status       TEXT    NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'completed')),
  responded_at TEXT,
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (ride_id, passenger_id)
);

CREATE INDEX IF NOT EXISTS idx_bookings_ride      ON bookings (ride_id, status);
CREATE INDEX IF NOT EXISTS idx_bookings_passenger ON bookings (passenger_id, status);

-- ---------------------------------------------------------------------------
-- saved_routes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS saved_routes (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label         TEXT    NOT NULL,
  from_location TEXT    NOT NULL,
  to_location   TEXT    NOT NULL,
  default_time  TEXT,
  default_seats INTEGER CHECK (default_seats IS NULL OR default_seats BETWEEN 1 AND 4),
  default_fare  INTEGER CHECK (default_fare IS NULL OR default_fare >= 0),
  created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, from_location, to_location)
);

CREATE INDEX IF NOT EXISTS idx_saved_routes_user ON saved_routes (user_id);

-- ---------------------------------------------------------------------------
-- trusted_contacts  (used by the Safety screen)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS trusted_contacts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  phone      TEXT    NOT NULL,
  relation   TEXT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_trusted_contacts_user ON trusted_contacts (user_id);

-- ---------------------------------------------------------------------------
-- reports  (Report a user / safety review)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS reports (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  reported_user_id INTEGER REFERENCES users (id) ON DELETE SET NULL,
  ride_id          INTEGER REFERENCES rides (id) ON DELETE SET NULL,
  booking_id       INTEGER REFERENCES bookings (id) ON DELETE SET NULL,
  category         TEXT    NOT NULL DEFAULT 'other'
                     CHECK (category IN ('harassment','safety','no_show','payment','fake_profile','other')),
  description      TEXT    NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open','reviewing','resolved','dismissed')),
  resolution_note  TEXT,
  created_at       TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  resolved_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status);
CREATE INDEX IF NOT EXISTS idx_reports_user   ON reports (reported_user_id);

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  type       TEXT    NOT NULL,
  title      TEXT    NOT NULL,
  body       TEXT    NOT NULL,
  data       TEXT,
  read_at    TEXT,
  created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, read_at);

-- ---------------------------------------------------------------------------
-- audit_logs  (security-relevant events)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_logs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id    INTEGER REFERENCES users (id) ON DELETE SET NULL,
  action      TEXT    NOT NULL,
  entity_type TEXT,
  entity_id   INTEGER,
  ip          TEXT,
  metadata    TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs (actor_id, created_at);

-- ---------------------------------------------------------------------------
-- ratings  (one rating per participant per completed booking; feeds
-- users.rating_sum / rating_count). Both the passenger and the driver may
-- rate the other party, so uniqueness is per (booking, rater).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ratings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id  INTEGER NOT NULL REFERENCES bookings (id) ON DELETE CASCADE,
  rater_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  ratee_id    INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  score       INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment     TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (booking_id, rater_id),
  CHECK (rater_id <> ratee_id)
);

CREATE INDEX IF NOT EXISTS idx_ratings_ratee ON ratings (ratee_id);
CREATE INDEX IF NOT EXISTS idx_ratings_rater ON ratings (rater_id);
