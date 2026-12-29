CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  business TEXT NOT NULL DEFAULT '',
  slug TEXT UNIQUE,
  schedule_version INTEGER NOT NULL DEFAULT 0 CHECK(schedule_version >= 0),
  mode TEXT CHECK(mode IN ('individual','group')),
  capacity INTEGER CHECK(capacity > 0),
  CHECK((slug IS NULL AND mode IS NULL AND capacity IS NULL) OR
        (slug IS NOT NULL AND mode IS NOT NULL AND capacity IS NOT NULL)),
  CHECK(mode != 'individual' OR capacity = 1)
) STRICT;

CREATE TABLE IF NOT EXISTS hours (
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  weekday INTEGER NOT NULL CHECK(weekday BETWEEN 0 AND 6),
  hour INTEGER NOT NULL CHECK(hour BETWEEN 0 AND 23),
  PRIMARY KEY(admin_id, weekday, hour)
) STRICT;

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE
) STRICT;

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  admin_id INTEGER REFERENCES admins(id),
  client_id INTEGER REFERENCES clients(id),
  expires_at INTEGER NOT NULL,
  CHECK((admin_id IS NULL) != (client_id IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL REFERENCES admins(id),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  start TEXT NOT NULL,
  cancelled_at INTEGER
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS active_slot ON bookings(admin_id,start,client_id)
  WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS client_history ON bookings(client_id,start);

CREATE TABLE IF NOT EXISTS outbox (
  event_id TEXT PRIMARY KEY,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','failed','sent')),
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
) STRICT;
