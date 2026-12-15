-- Each room's opening hours and longest booking. Existing rooms keep the old rules: 8:00 to 20:00, no limit.
ALTER TABLE rooms ADD COLUMN opens TEXT NOT NULL DEFAULT '8:00';
ALTER TABLE rooms ADD COLUMN closes TEXT NOT NULL DEFAULT '20:00';
ALTER TABLE rooms ADD COLUMN max_minutes INTEGER CHECK (max_minutes IS NULL OR max_minutes > 0);
