-- Weekly repeating bookings, and cancellations an admin makes on someone else's booking.
CREATE TABLE booking_series (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE bookings ADD COLUMN series_id INTEGER REFERENCES booking_series (id) ON DELETE CASCADE;
-- Set when an admin cancels another user's booking: the row stays so its owner sees the cancellation,
-- but it no longer holds the room. Owners' own cancellations still delete the row.
ALTER TABLE bookings ADD COLUMN cancelled_by_admin_at TEXT;

CREATE INDEX bookings_series ON bookings (series_id);
