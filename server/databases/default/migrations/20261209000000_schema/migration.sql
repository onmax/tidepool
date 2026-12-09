-- Every domain the firehose saw, with how often.
CREATE TABLE domains (
  domain        text PRIMARY KEY,
  first_seen_at bigint NOT NULL,
  last_seen_at  bigint NOT NULL,
  seen_count    integer NOT NULL DEFAULT 1
);
CREATE INDEX domains_last_seen_at_idx ON domains (last_seen_at);

-- The last scan of a domain. `scanned_at` names the scan: a capture writes only to the scan it
-- belongs to. The screenshot, the og:image copy and the vision columns come from one capture.
CREATE TABLE scans (
  domain             text PRIMARY KEY,
  scanned_at         bigint NOT NULL,
  is_nuxt            boolean NOT NULL,
  nuxt_version       text,
  confidence         integer NOT NULL,
  signals            jsonb NOT NULL,
  final_url          text,
  title              text,
  og_image           text,
  redirected_to      text,
  error              text,
  outcome            text,
  block_signal       text,
  http_status        integer,
  hosting_platform   text,
  hosting_cdn        text,
  screenshot_key     text,
  og_image_key       text,
  nsfw_label         text,
  nsfw_classified_at bigint,
  alt_text           text,
  capture_quality    text,
  site_category      text,
  vision_model       text,
  captured_at        bigint
);
CREATE INDEX scans_is_nuxt_scanned_at_idx ON scans (is_nuxt, scanned_at DESC);
CREATE INDEX scans_scanned_at_idx ON scans (scanned_at);
CREATE INDEX scans_outcome_idx ON scans (outcome);

-- A hit that a Channel posted.
CREATE TABLE notifications (
  domain    text NOT NULL,
  channel   text NOT NULL,
  posted_at bigint NOT NULL,
  PRIMARY KEY (domain, channel)
);

-- A mention that asks about a domain. `message_id` is the Bluesky post URI or the Discord
-- message ID, and `target` holds what the Channel needs to answer in place: the Bluesky
-- `{ postCid, rootUri, rootCid }` or the Discord `{ thread }`. A request ends as `sent`,
-- `ignored` or `failed`. Only a `pending` row is answered.
CREATE TABLE reply_requests (
  message_id   text NOT NULL,
  domain       text NOT NULL,
  channel      text NOT NULL,
  author_id    text NOT NULL,
  target       jsonb NOT NULL,
  requested_at bigint NOT NULL,
  replied_at   bigint,
  status       text NOT NULL DEFAULT 'pending',
  attempts     integer NOT NULL DEFAULT 0,
  last_error   text,
  PRIMARY KEY (message_id, domain)
);
CREATE INDEX reply_requests_pending_idx ON reply_requests (domain) WHERE status = 'pending';

CREATE TABLE version_checks (
  id                bigserial PRIMARY KEY,
  domain            text NOT NULL,
  checked_at        bigint NOT NULL,
  is_nuxt           boolean NOT NULL,
  nuxt_version      text,
  outcome           text NOT NULL,
  block_signal      text,
  last_confirmed_at bigint,
  observations      integer NOT NULL DEFAULT 1,
  UNIQUE (domain, checked_at)
);
CREATE INDEX version_checks_checked_at_idx ON version_checks (checked_at);

CREATE TABLE version_snapshots (
  taken_at bigint NOT NULL,
  label    text NOT NULL,
  count    integer NOT NULL,
  PRIMARY KEY (taken_at, label)
);

CREATE TABLE domain_events (
  domain       text NOT NULL,
  at           bigint NOT NULL,
  kind         text NOT NULL,
  from_version text,
  to_version   text,
  PRIMARY KEY (domain, at, kind)
);
CREATE INDEX domain_events_at_kind_idx ON domain_events (at, kind);

-- Only ranks for domains present in `scans`, not the full Tranco top-1M list.
CREATE TABLE tranco_rank (
  domain     text PRIMARY KEY,
  rank       integer NOT NULL,
  updated_at bigint NOT NULL
);
CREATE INDEX tranco_rank_rank_idx ON tranco_rank (rank);

CREATE TABLE nuxt_versions (
  version    text PRIMARY KEY,
  updated_at bigint NOT NULL
);

-- Small key/value state, such as 'firehose:counted' and 'tranco_ingested_at'.
CREATE TABLE meta (
  key        text PRIMARY KEY,
  value      text NOT NULL,
  updated_at bigint NOT NULL
);

-- Uses of a limited resource in one window, such as the vision calls of a day.
CREATE TABLE budgets (
  name         text NOT NULL,
  window_start bigint NOT NULL,
  used         integer NOT NULL,
  PRIMARY KEY (name, window_start)
);

-- A message a handler has committed to publishing. published_at stays NULL until the queue
-- accepts it, and the outbox Schedule publishes rows left unpublished.
CREATE TABLE outbox (
  id              bigserial PRIMARY KEY,
  topic           text NOT NULL,
  payload         jsonb NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  created_at      bigint NOT NULL,
  published_at    bigint,
  attempts        integer NOT NULL DEFAULT 0,
  last_error      text,
  next_attempt_at bigint
);
CREATE INDEX outbox_unpublished_idx ON outbox (created_at) WHERE published_at IS NULL;
