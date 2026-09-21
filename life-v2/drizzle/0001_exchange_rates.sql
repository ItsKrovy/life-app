-- Idempotent migration; also applied by the existing runtime ensureSchema helper.
CREATE TABLE IF NOT EXISTS exchange_rates (
  base_currency text NOT NULL,
  quote_currency text NOT NULL,
  rate numeric NOT NULL CHECK (rate > 0),
  rate_type text NOT NULL,
  provider text NOT NULL,
  rate_date text NOT NULL,
  fetched_at text NOT NULL,
  PRIMARY KEY (base_currency, quote_currency, rate_type, provider, rate_date)
);
