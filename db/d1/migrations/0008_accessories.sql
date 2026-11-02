-- 0008 - accessories delivered together with the device.
--
-- Staff register which cables/parts came with the device so the same set can be
-- returned to the customer. The column is a JSON array of short labels
-- (`["220V kabel","EKG kabeli"]`), rendered and validated by the application.
-- Existing rows keep an empty array instead of NULL.
ALTER TABLE equipment ADD COLUMN accessories TEXT NOT NULL DEFAULT '[]';
