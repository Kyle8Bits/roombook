-- Weekly recurring bookings and admin cancellation.
-- series_id groups the weekly dates of one repeat into a series (NULL for a single booking).
-- cancelled_at / cancelled_by mark a booking an admin cancelled: the row is kept (not deleted) so
-- the member still sees it in My bookings, shown as cancelled by an admin. A member cancelling their
-- own booking still deletes the row. Only active rows (cancelled_at IS NULL) count for clashes.
ALTER TABLE bookings ADD COLUMN series_id TEXT;
ALTER TABLE bookings ADD COLUMN cancelled_at TEXT;
ALTER TABLE bookings ADD COLUMN cancelled_by INTEGER REFERENCES users (id);

CREATE INDEX bookings_series ON bookings (series_id);
