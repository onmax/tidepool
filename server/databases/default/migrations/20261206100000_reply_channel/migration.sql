-- A reply request names the Channel that answers it. Bluesky rows keep their post refs. A
-- Discord row keeps the message ID in post_uri and the Chat SDK thread in post_cid.
ALTER TABLE reply_requests ADD COLUMN channel text NOT NULL DEFAULT 'bluesky';
