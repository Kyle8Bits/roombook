ALTER TABLE rooms ADD COLUMN open_time TEXT NOT NULL DEFAULT '8:00';
ALTER TABLE rooms ADD COLUMN close_time TEXT NOT NULL DEFAULT '20:00';
-- NULL: no limit on how long a booking can be.
ALTER TABLE rooms ADD COLUMN max_minutes INTEGER;
