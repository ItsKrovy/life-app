-- Dedicated protected learning domain. Additive; does not alter document authority.
CREATE TABLE IF NOT EXISTS korean_profiles (
  singleton integer PRIMARY KEY DEFAULT 1 CHECK (singleton = 1),
  owner_id uuid NOT NULL UNIQUE, generation integer NOT NULL DEFAULT 0,
  level text NOT NULL DEFAULT 'beginner', settings jsonb NOT NULL, daily_until timestamptz, weekly_until timestamptz,
  daily_key text, weekly_key text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS korean_materials (
  id text PRIMARY KEY, canonical text NOT NULL UNIQUE, kind text NOT NULL,
  definition jsonb NOT NULL, source text NOT NULL DEFAULT 'reviewed-catalog-v1'
);
CREATE TABLE IF NOT EXISTS korean_activities (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  generation integer NOT NULL, kind text NOT NULL CHECK (kind IN ('daily','weekly','quiz','review')),
  period_key text NOT NULL, timezone text NOT NULL, opens_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL, status text NOT NULL, model text NOT NULL,
  revision integer NOT NULL DEFAULT 0, content jsonb NOT NULL DEFAULT '{}',
  guidance jsonb NOT NULL DEFAULT '[]', scope jsonb NOT NULL DEFAULT '[]',
  draft jsonb NOT NULL DEFAULT '{}', feedback jsonb NOT NULL DEFAULT '[]', revealed jsonb NOT NULL DEFAULT '{}',
  result jsonb NOT NULL DEFAULT '{}', opened_at timestamptz, sealed_at timestamptz,
  completed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id, kind, period_key)
);
CREATE TABLE IF NOT EXISTS korean_introductions (
  owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id), material_id text NOT NULL REFERENCES korean_materials(id),
  activity_id uuid REFERENCES korean_activities(id), introduced_at timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL, PRIMARY KEY(owner_id, material_id)
);
CREATE TABLE IF NOT EXISTS korean_reservations (
  owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id), material_id text NOT NULL REFERENCES korean_materials(id),
  activity_id uuid NOT NULL REFERENCES korean_activities(id), expires_at timestamptz NOT NULL,
  PRIMARY KEY(owner_id, material_id)
);
CREATE TABLE IF NOT EXISTS korean_answer_revisions (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  activity_id uuid NOT NULL REFERENCES korean_activities(id), question_id text NOT NULL,
  revision integer NOT NULL, request_key text NOT NULL, response text NOT NULL,
  assisted boolean NOT NULL, feedback jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(activity_id, request_key)
);
CREATE TABLE IF NOT EXISTS korean_attempts (
  activity_id uuid PRIMARY KEY REFERENCES korean_activities(id), owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  answers jsonb NOT NULL, revision integer NOT NULL, request_key text NOT NULL, sealed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS korean_jobs (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  activity_id uuid NOT NULL REFERENCES korean_activities(id), generation integer NOT NULL,
  input_revision integer NOT NULL, kind text NOT NULL, model text NOT NULL,
  prompt_version text NOT NULL DEFAULT 'korean-v1', schema_version text NOT NULL DEFAULT 'korean-v1',
  status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0,
  input jsonb NOT NULL, saved_result jsonb, provider_id text, provider_request_id text,
  lease_until timestamptz, retry_at timestamptz, error text,
  created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(activity_id, kind, input_revision)
);
CREATE TABLE IF NOT EXISTS korean_usage (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  job_id uuid NOT NULL REFERENCES korean_jobs(id), attempt integer NOT NULL,
  budget_date text NOT NULL, tokens integer NOT NULL CHECK (tokens >= 0),
  actual_tokens integer, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(job_id, attempt)
);
CREATE TABLE IF NOT EXISTS korean_review (
  owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id), material_id text NOT NULL REFERENCES korean_materials(id),
  successes integer NOT NULL DEFAULT 0, errors integer NOT NULL DEFAULT 0,
  last_reviewed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_id, material_id)
);
CREATE TABLE IF NOT EXISTS korean_reminder_receipts (
  owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id), device_id text NOT NULL,
  reminder_key text NOT NULL, delivered_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, device_id, reminder_key)
);
CREATE TABLE IF NOT EXISTS korean_request_windows (
  owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id), minute_key text NOT NULL,
  requests integer NOT NULL DEFAULT 0, PRIMARY KEY(owner_id, minute_key)
);
CREATE TABLE IF NOT EXISTS korean_model_overrides (
  id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES korean_profiles(owner_id),
  job_id uuid NOT NULL REFERENCES korean_jobs(id), previous_model text NOT NULL,
  next_model text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now()
);
-- These tables are backend-only even when Supabase exposes the public schema.
ALTER TABLE korean_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_materials ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_activities ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_introductions ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_answer_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_reminder_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_request_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE korean_model_overrides ENABLE ROW LEVEL SECURITY;
