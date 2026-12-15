-- A weekly series is the bookings that share a series_id (the id of its first booking); single bookings have none.
ALTER TABLE bookings ADD COLUMN series_id INTEGER;
-- Set when an admin cancels someone else's booking: the room is free again, but the owner still sees what happened.
ALTER TABLE bookings ADD COLUMN cancelled_by_admin_at TEXT;

CREATE INDEX bookings_series ON bookings (series_id);

-- The bookings that hold their room: every clash check and room-day list reads this, never bookings directly.
CREATE VIEW live_bookings AS SELECT * FROM bookings WHERE cancelled_by_admin_at IS NULL;
