-- A reply request ends as `sent`, `ignored` (the author or the server may not get a reply)
-- or `failed` (its sends ran out of attempts). Only a `pending` row is ever answered.
ALTER TABLE reply_requests ADD COLUMN status text NOT NULL DEFAULT 'pending';
ALTER TABLE reply_requests ADD COLUMN attempts integer NOT NULL DEFAULT 0;
ALTER TABLE reply_requests ADD COLUMN last_error text;
UPDATE reply_requests SET status = 'sent' WHERE replied_at IS NOT NULL;
DROP INDEX reply_requests_pending_idx;
CREATE INDEX reply_requests_pending_idx ON reply_requests (domain) WHERE status = 'pending';
