-- Apply after the base authentication schema, in the fresh authority database.
ALTER TABLE life_auth.account
  ADD COLUMN credential_epoch integer NOT NULL DEFAULT 0 CHECK (credential_epoch >= 0),
  ADD COLUMN recovery_digest bytea NOT NULL CHECK (octet_length(recovery_digest) = 32);

ALTER TABLE life_auth.device DROP CONSTRAINT device_platform_check;
ALTER TABLE life_auth.device ADD CONSTRAINT device_platform_check
  CHECK (platform IN ('web', 'android', 'windows', 'tauri'));

ALTER TABLE life_auth.owner ADD COLUMN generation uuid NOT NULL DEFAULT gen_random_uuid();

CREATE TABLE life_auth.used_refresh (
  digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
  device uuid NOT NULL REFERENCES life_auth.session(device) ON DELETE CASCADE
);
CREATE INDEX life_auth_used_refresh_device ON life_auth.used_refresh(device);

CREATE TABLE life_auth.machine (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digest bytea UNIQUE NOT NULL CHECK (octet_length(digest) = 32),
  scope text NOT NULL CHECK (scope = 'sms:ingest'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 48),
  expires_at timestamptz NOT NULL
);
