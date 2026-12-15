-- Weekly series: the bookings of one series share series_id (the id of its first booking).
-- Cancelling keeps the row and records who cancelled it, so a member can see that an admin cancelled their booking.
ALTER TABLE bookings ADD COLUMN series_id INTEGER;
ALTER TABLE bookings ADD COLUMN cancelled_at TEXT;
ALTER TABLE bookings ADD COLUMN cancelled_by INTEGER REFERENCES users (id) ON DELETE SET NULL;

CREATE INDEX bookings_series ON bookings (series_id);
