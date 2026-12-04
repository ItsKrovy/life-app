-- Install into the dedicated staging database using its dedicated role.
CREATE SCHEMA IF NOT EXISTS life_auth;
REVOKE ALL ON SCHEMA life_auth FROM PUBLIC;

CREATE TABLE IF NOT EXISTS life_auth.account (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  salt text NOT NULL CHECK (length(salt) = 22),
  opaque_record text CHECK (length(opaque_record) = 256),
  bootstrap_digest bytea CHECK (octet_length(bootstrap_digest) = 32),
  CHECK ((opaque_record IS NULL) <> (bootstrap_digest IS NULL))
);

CREATE TABLE IF NOT EXISTS life_auth.owner (
  subject text PRIMARY KEY,
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 48),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS life_auth.device (
  id uuid PRIMARY KEY,
  platform text NOT NULL CHECK (platform IN ('web', 'android', 'windows')),
  subject text REFERENCES life_auth.owner(subject) ON DELETE CASCADE,
  owner_expires_at timestamptz,
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((platform = 'android') = (subject IS NOT NULL)),
  CHECK ((platform = 'android') = (owner_expires_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS life_auth.session (
  device uuid PRIMARY KEY REFERENCES life_auth.device(id) ON DELETE CASCADE,
  access_digest bytea UNIQUE NOT NULL CHECK (octet_length(access_digest) = 32),
  refresh_digest bytea UNIQUE NOT NULL CHECK (octet_length(refresh_digest) = 32),
  access_expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  authenticated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (access_expires_at <= refresh_expires_at)
);

CREATE TABLE IF NOT EXISTS life_auth.challenge (
  digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
  purpose text NOT NULL,
  state text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS life_auth_challenge_expiry ON life_auth.challenge(expires_at);

CREATE TABLE IF NOT EXISTS life_auth.rate_limit (
  bucket text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  uses integer NOT NULL CHECK (uses > 0)
);
