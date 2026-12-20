-- Requires separate approval before provisioning any non-synthetic authority. The application verifier role has no table access.
ALTER TABLE life_auth.account ADD COLUMN IF NOT EXISTS vault jsonb
  CHECK (vault IS NULL OR (jsonb_typeof(vault) = 'object' AND
    vault ?& ARRAY['accountId', 'revision', 'wrappedKey', 'recoveryWrappedKey', 'verifier']));
