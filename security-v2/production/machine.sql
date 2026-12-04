CREATE FUNCTION life_auth.check_sms_machine(realm uuid, digest bytea)
RETURNS TABLE (authority boolean, accepted boolean)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH authorized AS (
    SELECT 1 FROM life_auth.deployment d WHERE d.singleton AND d.id = $1
  )
  SELECT EXISTS(SELECT 1 FROM authorized),
    EXISTS(
      SELECT 1 FROM life_auth.machine m CROSS JOIN authorized
      WHERE m.digest = $2 AND m.scope = 'sms:ingest' AND m.expires_at > clock_timestamp()
    )
$$;
REVOKE ALL ON FUNCTION life_auth.check_sms_machine(uuid, bytea) FROM PUBLIC;
