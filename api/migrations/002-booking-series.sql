-- Weekly-repeat bookings and admin-visible cancellations.
-- A booking_series groups the weekly occurrences a member books in one go; a standalone
-- booking has series_id NULL. A cancelled booking keeps its row (soft-delete) only when an
-- admin cancelled someone else's booking, so the owner can still see it was cancelled by an
-- admin; a member cancelling their own booking still removes the row outright (done in code).
CREATE TABLE booking_series (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- SQLite only allows ADD COLUMN with a FK when the column is nullable and defaults to NULL.
ALTER TABLE bookings ADD COLUMN series_id INTEGER REFERENCES booking_series (id) ON DELETE CASCADE;
ALTER TABLE bookings ADD COLUMN cancelled_at TEXT;
ALTER TABLE bookings ADD COLUMN cancelled_by TEXT CHECK (cancelled_by IN ('admin'));

CREATE INDEX bookings_series ON bookings (series_id);
