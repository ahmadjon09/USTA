-- 0007 — optional repair summary.
--
-- Written by the staff member who marks the device as repaired: a free-form
-- note about what was actually done (part replaced, board cleaned, …). It is
-- optional, so existing rows keep an empty string instead of NULL.
ALTER TABLE equipment ADD COLUMN repair_note TEXT NOT NULL DEFAULT '';

-- Serial numbers and owner names are optional at intake: the API stores
-- 'XXXXXXXX' and '####' respectively so labels always have a printable value.
-- Nothing to migrate for that; the defaults are applied by the application.
