CREATE TABLE IF NOT EXISTS documents (
  pathname text PRIMARY KEY,
  payload jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  pathname text PRIMARY KEY,
  content bytea NOT NULL,
  content_type text NOT NULL DEFAULT 'application/octet-stream',
  size integer NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
