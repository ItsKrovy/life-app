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

-- Only a grant that received a provider identity needs a disconnection job.
CREATE TABLE life_auth.realtime_session (
  device uuid PRIMARY KEY REFERENCES life_auth.session(device) ON DELETE CASCADE
);

CREATE TABLE life_auth.realtime_disconnect (
  device uuid PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  retry_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX life_auth_realtime_disconnect_retry ON life_auth.realtime_disconnect(retry_at);
REVOKE ALL ON life_auth.realtime_session, life_auth.realtime_disconnect FROM PUBLIC;

CREATE FUNCTION life_auth.enqueue_realtime_disconnect() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  INSERT INTO life_auth.realtime_disconnect(device) VALUES (OLD.device) ON CONFLICT DO NOTHING;
  PERFORM pg_notify('life_realtime_disconnect', '');
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION life_auth.enqueue_realtime_disconnect() FROM PUBLIC;

CREATE TRIGGER life_auth_realtime_session_deleted AFTER DELETE ON life_auth.realtime_session
FOR EACH ROW EXECUTE FUNCTION life_auth.enqueue_realtime_disconnect();

CREATE FUNCTION life_auth.authorize_realtime_session(realm uuid, digest bytea, native boolean)
RETURNS TABLE (authority boolean, principal uuid)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH authorized AS (
    SELECT 1 FROM life_auth.deployment d WHERE d.singleton AND d.id = realm
  ), active AS (
    SELECT s.device FROM life_auth.session s
    JOIN life_auth.device d ON d.id = s.device
    CROSS JOIN authorized
    WHERE s.access_digest = digest AND s.access_expires_at > clock_timestamp()
      AND s.refresh_expires_at > clock_timestamp()
      AND (CASE WHEN native THEN d.platform IN ('android', 'windows', 'tauri') ELSE d.platform = 'web' END)
      AND (d.platform <> 'android' OR d.owner_expires_at > clock_timestamp())
    FOR SHARE OF s
  ), registered AS (
    INSERT INTO life_auth.realtime_session(device)
    SELECT active.device FROM active ON CONFLICT DO NOTHING
  )
  SELECT EXISTS(SELECT 1 FROM authorized), (SELECT active.device FROM active)
$$;
REVOKE ALL ON FUNCTION life_auth.authorize_realtime_session(uuid, bytea, boolean) FROM PUBLIC;

CREATE FUNCTION life_auth.realtime_recipients(realm uuid)
RETURNS TABLE (authority boolean, principal uuid)
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  WITH authorized AS (
    SELECT 1 FROM life_auth.deployment d WHERE d.singleton AND d.id = realm
  ), active AS (
    SELECT s.device FROM life_auth.realtime_session r
    JOIN life_auth.session s ON s.device = r.device
    JOIN life_auth.device d ON d.id = s.device
    CROSS JOIN authorized
    WHERE s.refresh_expires_at > clock_timestamp()
      AND (d.platform <> 'android' OR d.owner_expires_at > clock_timestamp())
    FOR SHARE OF s
  )
  SELECT EXISTS(SELECT 1 FROM authorized), active.device FROM (SELECT 1) singleton LEFT JOIN active ON true
$$;
REVOKE ALL ON FUNCTION life_auth.realtime_recipients(uuid) FROM PUBLIC;
