-- Install separately after the reviewed authentication schema, with the database owner.
-- Provision the deployment ID and verifier role in this database through the operator.
CREATE TABLE life_auth.deployment (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid NOT NULL UNIQUE
);
REVOKE ALL ON life_auth.deployment FROM PUBLIC;

CREATE FUNCTION life_auth.check_app_session(realm uuid, digest bytea, native boolean)
RETURNS TABLE (authority boolean, accepted boolean)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH authorized AS (
    SELECT 1 FROM life_auth.deployment d WHERE d.singleton AND d.id = realm
  )
  SELECT EXISTS(SELECT 1 FROM authorized),
    EXISTS(
      SELECT 1 FROM life_auth.session s
      JOIN life_auth.device d ON d.id = s.device
      CROSS JOIN authorized
      WHERE s.access_digest = digest AND s.access_expires_at > clock_timestamp()
        AND s.refresh_expires_at > clock_timestamp()
        AND (CASE WHEN native THEN d.platform IN ('android', 'windows', 'tauri') ELSE d.platform = 'web' END)
        AND (
          d.platform <> 'android' OR (
            d.owner_expires_at > clock_timestamp() AND
            EXISTS(SELECT 1 FROM life_auth.owner o WHERE o.subject = d.subject)
          )
        )
    )
$$;
REVOKE ALL ON FUNCTION life_auth.check_app_session(uuid, bytea, boolean) FROM PUBLIC;

CREATE FUNCTION life_auth.revoke_app_web_session(realm uuid, access bytea, refresh bytea)
RETURNS boolean
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH authorized AS (
    SELECT 1 FROM life_auth.deployment d WHERE d.singleton AND d.id = realm
  ), revoked AS (
    DELETE FROM life_auth.session s USING life_auth.device d, authorized
    WHERE d.id = s.device AND d.platform = 'web'
      AND (s.access_digest = access OR s.refresh_digest = refresh)
  )
  SELECT EXISTS(SELECT 1 FROM authorized)
$$;
REVOKE ALL ON FUNCTION life_auth.revoke_app_web_session(uuid, bytea, bytea) FROM PUBLIC;
