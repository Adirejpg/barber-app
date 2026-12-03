-- Core schema. All timestamps are timestamptz (stored UTC); the business
-- time zone (Asia/Jerusalem) is applied when converting wall-clock times.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Single-row business settings.
CREATE TABLE settings (
  id                    boolean PRIMARY KEY DEFAULT true CHECK (id),
  business_name         text    NOT NULL DEFAULT 'המספרה',
  time_zone             text    NOT NULL DEFAULT 'Asia/Jerusalem',
  slot_step_min         int     NOT NULL DEFAULT 15  CHECK (slot_step_min > 0),
  booking_horizon_days  int     NOT NULL DEFAULT 21  CHECK (booking_horizon_days > 0),
  min_notice_min        int     NOT NULL DEFAULT 30  CHECK (min_notice_min >= 0),
  cancel_cutoff_min     int     NOT NULL DEFAULT 60  CHECK (cancel_cutoff_min >= 0)
);
INSERT INTO settings DEFAULT VALUES;

CREATE TABLE staff (
  id         serial  PRIMARY KEY,
  name       text    NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  sort_order int     NOT NULL DEFAULT 0
);

CREATE TABLE services (
  id            serial  PRIMARY KEY,
  name          text    NOT NULL,
  duration_min  int     NOT NULL CHECK (duration_min > 0),
  price_display text,                      -- shown only, never charged
  active        boolean NOT NULL DEFAULT true,
  sort_order    int     NOT NULL DEFAULT 0
);

CREATE TABLE staff_services (
  staff_id   int NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  service_id int NOT NULL REFERENCES services(id) ON DELETE CASCADE,
  PRIMARY KEY (staff_id, service_id)
);

-- Wall-clock working blocks. Several rows per weekday = shifts with breaks
-- in between (e.g. 09:00-13:00 and 14:00-19:00). weekday: 0=Sunday..6=Saturday.
CREATE TABLE working_hours (
  id         serial   PRIMARY KEY,
  staff_id   int      NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  weekday    smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time time     NOT NULL,
  end_time   time     NOT NULL,
  CHECK (end_time > start_time)
);
CREATE INDEX ON working_hours (staff_id, weekday);

-- Vacations, holidays, blocked time.
CREATE TABLE time_off (
  id       serial    PRIMARY KEY,
  staff_id int       NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  during   tstzrange NOT NULL,
  reason   text
);
CREATE INDEX ON time_off USING gist (staff_id, during);

CREATE TABLE customers (
  id            serial      PRIMARY KEY,
  phone         text        NOT NULL UNIQUE,   -- E.164, e.g. +972501234567
  name          text        NOT NULL,
  notes         text,                          -- barber's private notes
  no_show_count int         NOT NULL DEFAULT 0,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TYPE appointment_status AS ENUM ('booked', 'cancelled', 'no_show', 'completed');

CREATE TABLE appointments (
  id               serial      PRIMARY KEY,
  staff_id         int         NOT NULL REFERENCES staff(id),
  service_id       int         NOT NULL REFERENCES services(id),
  customer_id      int         REFERENCES customers(id),  -- NULL for anonymous walk-ins
  guest_name       text,
  during           tstzrange   NOT NULL,
  status           appointment_status NOT NULL DEFAULT 'booked',
  source           text        NOT NULL DEFAULT 'online' CHECK (source IN ('online', 'barber', 'waitlist')),
  manage_token     text        NOT NULL UNIQUE,
  reminder_sent_at timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  cancelled_at     timestamptz,
  CHECK (customer_id IS NOT NULL OR guest_name IS NOT NULL),
  -- The database itself guarantees a barber can't be double-booked,
  -- even if two customers tap the same slot at the same moment.
  CONSTRAINT no_overlap EXCLUDE USING gist (staff_id WITH =, during WITH &&)
    WHERE (status = 'booked')
);
CREATE INDEX ON appointments (customer_id);
CREATE INDEX ON appointments USING gist (during);

CREATE TYPE waitlist_status AS ENUM ('waiting', 'booked', 'cancelled', 'expired');

CREATE TABLE waitlist_entries (
  id          serial      PRIMARY KEY,
  customer_id int         NOT NULL REFERENCES customers(id),
  service_id  int         NOT NULL REFERENCES services(id),
  staff_id    int         REFERENCES staff(id),       -- NULL = any barber
  day         date        NOT NULL,                   -- local date
  from_time   time        NOT NULL,
  to_time     time        NOT NULL,                   -- latest acceptable start
  status      waitlist_status NOT NULL DEFAULT 'waiting',
  token       text        NOT NULL UNIQUE,
  last_offered_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (to_time >= from_time)
);
CREATE INDEX ON waitlist_entries (day) WHERE status = 'waiting';
-- One active waitlist entry per customer per day.
CREATE UNIQUE INDEX ON waitlist_entries (customer_id, day) WHERE status = 'waiting';

CREATE TABLE notifications (
  id             serial      PRIMARY KEY,
  customer_id    int         REFERENCES customers(id),
  appointment_id int         REFERENCES appointments(id),
  kind           text        NOT NULL,   -- confirmation | reminder | cancellation | waitlist_offer | ...
  channel        text        NOT NULL,
  to_phone       text        NOT NULL,
  body           text        NOT NULL,
  status         text        NOT NULL DEFAULT 'sent',
  created_at     timestamptz NOT NULL DEFAULT now()
);
