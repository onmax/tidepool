-- When the capture step last ran for the stored scan. A capture redelivered for the same scan
-- finds it newer than scanned_at and does not capture again.
ALTER TABLE scans ADD COLUMN captured_at bigint;
