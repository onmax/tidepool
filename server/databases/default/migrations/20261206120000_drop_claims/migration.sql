-- Channels keep the send keys now, so a notification row is a record of a hit and a reply
-- row needs no claim. A claim that never posted is dropped.
DELETE FROM notifications WHERE posted_at IS NULL;
ALTER TABLE notifications DROP COLUMN claimed_at;
ALTER TABLE notifications ALTER COLUMN posted_at SET NOT NULL;
ALTER TABLE reply_requests DROP COLUMN claimed_at;
DELETE FROM meta WHERE key = 'bluesky_next_post_at';
