-- Money is always integer poisha (1 BDT = 100). Percentages are basis points (1% = 100).
CREATE TABLE users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('customer', 'organizer'))
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE events (
  id                    BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug                  TEXT NOT NULL UNIQUE,
  organizer_id          BIGINT NOT NULL REFERENCES users(id),
  name                  TEXT NOT NULL,
  starts_at             TIMESTAMPTZ NOT NULL,
  timezone              TEXT NOT NULL,
  max_seats_per_booking INT NOT NULL CHECK (max_seats_per_booking > 0),
  hold_seconds          INT NOT NULL CHECK (hold_seconds > 0),
  service_fee_bp        INT NOT NULL CHECK (service_fee_bp >= 0),
  service_fee_min       BIGINT NOT NULL CHECK (service_fee_min >= 0),
  service_fee_max       BIGINT NOT NULL,
  vat_bp                INT NOT NULL CHECK (vat_bp >= 0),
  -- Decision D2: see engine/lonely.ts. false = the plain lonely-seat rule.
  relax_lonely_rule     BOOLEAN NOT NULL,
  CHECK (service_fee_max >= service_fee_min)
);

CREATE TABLE sections (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     BIGINT NOT NULL REFERENCES events(id),
  name         TEXT NOT NULL,
  price_poisha BIGINT NOT NULL CHECK (price_poisha >= 0),
  UNIQUE (event_id, name),
  UNIQUE (id, event_id)
);

CREATE TABLE seat_rows (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id   BIGINT NOT NULL,
  section_id BIGINT NOT NULL,
  label      TEXT NOT NULL,
  position   INT NOT NULL,
  UNIQUE (event_id, label),
  UNIQUE (event_id, position),
  UNIQUE (id, event_id),
  FOREIGN KEY (section_id, event_id) REFERENCES sections(id, event_id)
);

CREATE TABLE seats (
  id       BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id BIGINT NOT NULL,
  row_id   BIGINT NOT NULL,
  number   INT NOT NULL CHECK (number > 0),
  UNIQUE (row_id, number),
  UNIQUE (id, event_id),
  FOREIGN KEY (row_id, event_id) REFERENCES seat_rows(id, event_id)
);

CREATE TABLE promotions (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id     BIGINT NOT NULL REFERENCES events(id),
  kind         TEXT NOT NULL CHECK (kind IN ('EARLY_BIRD', 'GROUP', 'COUPON')),
  code         TEXT,
  percent_bp   INT NOT NULL CHECK (percent_bp BETWEEN 0 AND 10000),
  sections     TEXT[],          -- EARLY_BIRD: the sections it applies to
  min_seats    INT,             -- GROUP
  min_subtotal BIGINT,          -- COUPON
  cap_poisha   BIGINT,          -- COUPON
  valid_until  TIMESTAMPTZ,     -- exclusive; NULL = no end
  UNIQUE (event_id, code),
  CHECK ((kind = 'COUPON') = (code IS NOT NULL)),
  CHECK (kind <> 'EARLY_BIRD' OR sections IS NOT NULL),
  CHECK (kind <> 'GROUP' OR min_seats IS NOT NULL)
);
CREATE UNIQUE INDEX one_early_bird_and_group ON promotions (event_id, kind) WHERE kind <> 'COUPON';

CREATE TABLE refund_tiers (
  event_id   BIGINT NOT NULL REFERENCES events(id),
  min_hours  INT NOT NULL,
  percent_bp INT NOT NULL CHECK (percent_bp BETWEEN 0 AND 10000),
  PRIMARY KEY (event_id, min_hours)
);

CREATE TABLE bookings (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        BIGINT NOT NULL REFERENCES events(id),
  user_id         BIGINT NOT NULL REFERENCES users(id),
  status          TEXT NOT NULL CHECK (status IN ('HELD')), -- Part C adds the other states
  coupon          TEXT,
  idempotency_key TEXT NOT NULL,
  request_hash    TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL,
  hold_expires_at TIMESTAMPTZ NOT NULL,
  price           JSONB NOT NULL,   -- full breakdown, fixed when the hold is created
  payable_poisha  BIGINT NOT NULL CHECK (payable_poisha >= 0),
  UNIQUE (user_id, idempotency_key),
  UNIQUE (id, event_id)
);

CREATE TABLE booking_seats (
  booking_id UUID NOT NULL,
  event_id   BIGINT NOT NULL,
  seat_id    BIGINT NOT NULL,
  net_poisha BIGINT NOT NULL CHECK (net_poisha >= 0),
  PRIMARY KEY (booking_id, seat_id),
  FOREIGN KEY (booking_id, event_id) REFERENCES bookings(id, event_id),
  FOREIGN KEY (seat_id, event_id) REFERENCES seats(id, event_id)
);

-- Who owns a seat right now. seat_id is the PRIMARY KEY, so two owners are impossible,
-- whatever the application code does. held_until NULL = sold.
CREATE TABLE seat_claims (
  seat_id    BIGINT PRIMARY KEY,
  booking_id UUID NOT NULL,
  held_until TIMESTAMPTZ,
  FOREIGN KEY (booking_id, seat_id) REFERENCES booking_seats(booking_id, seat_id)
);
CREATE INDEX seat_claims_booking ON seat_claims (booking_id);
