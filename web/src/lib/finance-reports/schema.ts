/** Used by normal schema initialization and the isolated Postgres integration tests. */
export const FINANCE_REPORT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS finance_report_runs (
  id text PRIMARY KEY,
  recipient text NOT NULL, dedupe_key text NOT NULL, revision integer NOT NULL,
  kind text NOT NULL CHECK (kind IN ('scheduled', 'manual')),
  delivery_status text NOT NULL DEFAULT 'pending',
  lease_until timestamptz, next_attempt_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL,
  UNIQUE(recipient, dedupe_key, revision)
);
CREATE INDEX IF NOT EXISTS finance_report_recovery ON finance_report_runs(delivery_status, next_attempt_at);
CREATE TABLE IF NOT EXISTS finance_report_dispatch_state (
  recipient text PRIMARY KEY, week_start text NOT NULL, activated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS finance_report_events (
  id text PRIMARY KEY, email_id text NOT NULL, event_type text NOT NULL,
  occurred_at timestamptz NOT NULL, report_id text,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finance_report_events_email ON finance_report_events(email_id);
CREATE TABLE IF NOT EXISTS finance_report_ai_usage (
  id text PRIMARY KEY, month text NOT NULL, model text NOT NULL,
  reserved_micros integer NOT NULL, charged_micros integer,
  status text NOT NULL, usage jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS finance_report_ai_month ON finance_report_ai_usage(month);
`;
