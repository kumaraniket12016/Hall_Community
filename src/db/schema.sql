PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS halls (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    city TEXT NOT NULL,
    address TEXT,
    capacity INTEGER CHECK (capacity IS NULL OR capacity > 0),
    facilities_json TEXT NOT NULL DEFAULT '[]'
        CHECK (json_valid(facilities_json) AND json_type(facilities_json) = 'array'),
    history TEXT NOT NULL,
    price_per_slot_paise INTEGER CHECK (price_per_slot_paise IS NULL OR price_per_slot_paise >= 0),
    image_paths_json TEXT NOT NULL DEFAULT '[]'
        CHECK (json_valid(image_paths_json) AND json_type(image_paths_json) = 'array'),
    contact_phone TEXT,
    contact_email TEXT,
    image_credit TEXT,
    image_license TEXT,
    verification_note TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS customer_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    email TEXT,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS site_settings (
    setting_key TEXT PRIMARY KEY,
    setting_value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id TEXT NOT NULL UNIQUE,
    hall_id TEXT NOT NULL REFERENCES halls(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    booking_date TEXT NOT NULL CHECK (date(booking_date) = booking_date),
    slot TEXT NOT NULL CHECK (slot IN ('Morning', 'Evening', 'Full day')),
    event_type TEXT NOT NULL,
    expected_guests INTEGER NOT NULL CHECK (expected_guests > 0),
    customer_name TEXT NOT NULL,
    customer_phone TEXT NOT NULL,
    customer_email TEXT,
    customer_user_id INTEGER REFERENCES customer_users(id) ON DELETE SET NULL,
    special_requests TEXT,
    status TEXT NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed')),
    status_note TEXT,
    advance_received INTEGER NOT NULL DEFAULT 0 CHECK (advance_received IN (0, 1)),
    total_price_paise INTEGER CHECK (total_price_paise IS NULL OR total_price_paise >= 0),
    payment_note TEXT,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS booking_cancellation_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
    customer_note TEXT,
    review_note TEXT,
    status TEXT NOT NULL DEFAULT 'Requested'
        CHECK (status IN ('Requested', 'Accepted', 'Declined')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_cancellation_requests_status_created
    ON booking_cancellation_requests (status, created_at);

CREATE INDEX IF NOT EXISTS idx_bookings_hall_date_status
    ON bookings (hall_id, booking_date, status);
CREATE INDEX IF NOT EXISTS idx_bookings_phone_booking_id
    ON bookings (customer_phone, booking_id);
CREATE INDEX IF NOT EXISTS idx_bookings_status_date
    ON bookings (status, booking_date);

CREATE TABLE IF NOT EXISTS maintenance_periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    hall_id TEXT NOT NULL REFERENCES halls(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    start_date TEXT NOT NULL CHECK (date(start_date) = start_date),
    end_date TEXT NOT NULL CHECK (date(end_date) = end_date),
    reason TEXT NOT NULL,
    created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_maintenance_hall_dates
    ON maintenance_periods (hall_id, start_date, end_date);

CREATE TABLE IF NOT EXISTS booking_status_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT NOT NULL
        CHECK (new_status IN ('Pending', 'Approved', 'Rejected', 'Cancelled', 'Completed')),
    note TEXT,
    changed_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
    changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_booking_status_history_booking
    ON booking_status_history (booking_id, changed_at);

CREATE TABLE IF NOT EXISTS contact_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    email TEXT,
    subject TEXT NOT NULL,
    message TEXT NOT NULL,
    utm_source TEXT,
    utm_medium TEXT,
    utm_campaign TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expired INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions (expired);

CREATE TRIGGER IF NOT EXISTS bookings_no_overlapping_reservation_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('Pending', 'Approved')
BEGIN
    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM bookings AS existing
        WHERE existing.hall_id = NEW.hall_id
          AND existing.booking_date = NEW.booking_date
          AND existing.status IN ('Pending', 'Approved')
          AND (
              NEW.slot = 'Full day'
              OR existing.slot = 'Full day'
              OR existing.slot = NEW.slot
          )
    ) THEN RAISE(ABORT, 'That hall and time slot is no longer available.') END;

    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM maintenance_periods AS maintenance
        WHERE maintenance.hall_id = NEW.hall_id
          AND NEW.booking_date BETWEEN maintenance.start_date AND maintenance.end_date
    ) THEN RAISE(ABORT, 'This hall is unavailable for maintenance on the selected date.') END;
END;

CREATE TRIGGER IF NOT EXISTS bookings_no_overlapping_reservation_update
BEFORE UPDATE OF hall_id, booking_date, slot, status ON bookings
WHEN NEW.status IN ('Pending', 'Approved')
BEGIN
    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM bookings AS existing
        WHERE existing.id != NEW.id
          AND existing.hall_id = NEW.hall_id
          AND existing.booking_date = NEW.booking_date
          AND existing.status IN ('Pending', 'Approved')
          AND (
              NEW.slot = 'Full day'
              OR existing.slot = 'Full day'
              OR existing.slot = NEW.slot
          )
    ) THEN RAISE(ABORT, 'That hall and time slot is no longer available.') END;

    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM maintenance_periods AS maintenance
        WHERE maintenance.hall_id = NEW.hall_id
          AND NEW.booking_date BETWEEN maintenance.start_date AND maintenance.end_date
    ) THEN RAISE(ABORT, 'This hall is unavailable for maintenance on the selected date.') END;
END;

CREATE TRIGGER IF NOT EXISTS maintenance_no_overlapping_reservation_insert
BEFORE INSERT ON maintenance_periods
BEGIN
    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM bookings
        WHERE bookings.hall_id = NEW.hall_id
          AND bookings.booking_date BETWEEN NEW.start_date AND NEW.end_date
          AND bookings.status IN ('Pending', 'Approved')
    ) THEN RAISE(ABORT, 'This maintenance period overlaps an active booking.') END;
END;

CREATE TRIGGER IF NOT EXISTS maintenance_no_overlapping_reservation_update
BEFORE UPDATE OF hall_id, start_date, end_date ON maintenance_periods
BEGIN
    SELECT CASE WHEN EXISTS (
        SELECT 1
        FROM bookings
        WHERE bookings.hall_id = NEW.hall_id
          AND bookings.booking_date BETWEEN NEW.start_date AND NEW.end_date
          AND bookings.status IN ('Pending', 'Approved')
    ) THEN RAISE(ABORT, 'This maintenance period overlaps an active booking.') END;
END;
