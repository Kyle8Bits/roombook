-- Each room's opening hours and longest booking, in minutes since midnight. Existing rooms keep the
-- app-wide 8:00–20:00 with no limit (max_minutes NULL), so nothing changes for them.
ALTER TABLE rooms ADD COLUMN open_minutes INTEGER NOT NULL DEFAULT 480 CHECK (open_minutes % 30 = 0);
ALTER TABLE rooms ADD COLUMN close_minutes INTEGER NOT NULL DEFAULT 1200 CHECK (close_minutes % 30 = 0);
ALTER TABLE rooms ADD COLUMN max_minutes INTEGER CHECK (max_minutes IS NULL OR (max_minutes > 0 AND max_minutes % 30 = 0));
