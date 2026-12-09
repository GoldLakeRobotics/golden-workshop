-- Milestone 1.6: accounts. Approval, deletion requests and the deletion queue (specification sections 22 and 30).

-- A deleted account keeps a tombstone row (id only) until its queue entry has been finished for 90 days, so that a
-- token that is still valid cannot bring the account back.
ALTER TABLE app.profiles DROP CONSTRAINT profiles_status_check;
ALTER TABLE app.profiles ADD CONSTRAINT profiles_status_check CHECK (status IN ('pending', 'active', 'blocked', 'deleted'));

-- Blocked and deleted accounts see nothing. (Replaces the version from 0001, which excluded only blocked.)
CREATE OR REPLACE FUNCTION app.has_role(ws uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
  $$ SELECT EXISTS (
       SELECT 1 FROM app.workspace_members m JOIN app.profiles p USING (user_id)
       WHERE m.workspace_id = ws AND m.user_id = app.uid() AND m.role = ANY (roles) AND p.status IN ('pending', 'active')) $$;

CREATE TABLE app.deletion_queue (
  user_id         text PRIMARY KEY REFERENCES app.profiles (user_id) ON DELETE CASCADE,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  state           text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'done')),
  attempts        int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error      text CHECK (char_length(last_error) <= 500),
  completed_at    timestamptz
);
ALTER TABLE app.deletion_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.deletion_queue FORCE ROW LEVEL SECURITY;

-- The scheduled job's login. It has no table privileges at all: it can only call the five functions below.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_deleter') THEN
    CREATE ROLE app_deleter NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE app_deleter SET statement_timeout = '30s';
GRANT USAGE ON SCHEMA app TO app_deleter;

------------------------------------------------------------------------------------------------------------------------
-- Used by the API function, as the signed-in person
------------------------------------------------------------------------------------------------------------------------

-- First contact: signing in creates a pending profile. Nothing else is possible until the owner approves it.
CREATE FUNCTION app.ensure_profile() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF app.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501'; END IF;
  INSERT INTO app.profiles (user_id) VALUES (app.uid()) ON CONFLICT DO NOTHING;
  RETURN (SELECT status FROM app.profiles WHERE user_id = app.uid());
END $$;

-- Deletes the caller's data and queues removal of their sign-in, in one transaction: neither happens without the other.
-- Safe to repeat. Refuses while the caller is the only owner of a workspace that other people still use.
CREATE FUNCTION app.request_deletion() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  me text := app.uid();
  stuck text;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM app.profiles WHERE user_id = me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'There is no account to delete.' USING ERRCODE = '55000'; END IF;
  IF (SELECT status FROM app.profiles WHERE user_id = me) = 'deleted' THEN RETURN; END IF;

  SELECT w.name INTO stuck FROM app.workspace_members m JOIN app.workspaces w ON w.id = m.workspace_id
   WHERE m.user_id = me AND m.role = 'owner'
     AND EXISTS (SELECT 1 FROM app.workspace_members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> me)
     AND NOT EXISTS (SELECT 1 FROM app.workspace_members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> me AND o.role = 'owner')
   LIMIT 1;
  IF stuck IS NOT NULL THEN
    RAISE EXCEPTION 'You are the only owner of "%". Make someone else an owner, or remove the other people, first.', stuck USING ERRCODE = '55000';
  END IF;

  -- Workspaces nobody else belongs to go with the account; in the others only this person's membership goes.
  DELETE FROM app.workspaces w WHERE w.id IN (
    SELECT m.workspace_id FROM app.workspace_members m
     WHERE m.user_id = me AND NOT EXISTS (SELECT 1 FROM app.workspace_members o WHERE o.workspace_id = m.workspace_id AND o.user_id <> me));
  DELETE FROM app.workspace_members WHERE user_id = me;
  UPDATE app.profiles SET status = 'deleted', display_name = NULL, preferences = '{}', updated_at = now() WHERE user_id = me;
  INSERT INTO app.deletion_queue (user_id) VALUES (me) ON CONFLICT DO NOTHING;
END $$;

------------------------------------------------------------------------------------------------------------------------
-- Used by the owner (db/admin.ts), never by the API
------------------------------------------------------------------------------------------------------------------------

-- Approves a pending or blocked account and gives it a personal workspace if it has none.
CREATE FUNCTION app.approve_user(target text, ws_currency text DEFAULT 'USD') RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE app.profiles SET status = 'active', updated_at = now() WHERE user_id = target AND status IN ('pending', 'blocked');
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending or blocked account with that id.' USING ERRCODE = '55000'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app.workspaces WHERE owner_id = target AND kind = 'personal' AND deleted_at IS NULL) THEN
    PERFORM app.create_workspace(target, 'My workshop', 'personal', ws_currency);
  END IF;
END $$;

CREATE FUNCTION app.block_user(target text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE app.profiles SET status = 'blocked', updated_at = now() WHERE user_id = target AND status IN ('pending', 'active');
  IF NOT FOUND THEN RAISE EXCEPTION 'No pending or active account with that id.' USING ERRCODE = '55000'; END IF;
END $$;

------------------------------------------------------------------------------------------------------------------------
-- Used by the scheduled deletion job, as app_deleter
------------------------------------------------------------------------------------------------------------------------

-- Takes up to `max_rows` entries that are due and leases them for 15 minutes, so two runs never work on the same one.
CREATE FUNCTION app.deletion_claim(max_rows int) RETURNS TABLE (user_id text, attempts int) LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE app.deletion_queue q SET next_attempt_at = now() + interval '15 minutes'
   WHERE q.user_id IN (
     SELECT d.user_id FROM app.deletion_queue d WHERE d.state = 'pending' AND d.next_attempt_at <= now()
      ORDER BY d.requested_at LIMIT max_rows FOR UPDATE SKIP LOCKED)
  RETURNING q.user_id, q.attempts
$$;

CREATE FUNCTION app.deletion_done(target text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE app.deletion_queue SET state = 'done', completed_at = now(), last_error = NULL WHERE user_id = target AND state = 'pending'
$$;

-- Records the failure and retries later: after 1 hour, then 2, 4, 8, 16, and every 24 hours from then on.
CREATE FUNCTION app.deletion_failed(target text, reason text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE app.deletion_queue SET attempts = attempts + 1, last_error = left(reason, 500),
         next_attempt_at = now() + least(interval '24 hours', interval '1 hour' * power(2, attempts))
   WHERE user_id = target AND state = 'pending'
$$;

CREATE FUNCTION app.deletion_report() RETURNS TABLE (pending int, done int, retrying int, oldest_pending_hours numeric, most_attempts int)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*) FILTER (WHERE state = 'pending')::int,
         count(*) FILTER (WHERE state = 'done')::int,
         count(*) FILTER (WHERE state = 'pending' AND attempts > 0)::int,
         coalesce(round(extract(epoch FROM now() - min(requested_at) FILTER (WHERE state = 'pending')) / 3600, 1), 0),
         coalesce(max(attempts) FILTER (WHERE state = 'pending'), 0)::int
    FROM app.deletion_queue
$$;

-- Finished entries and their tombstone profiles go 90 days after completion (a profile that still names a workspace's
-- founder stays, holding nothing but an id).
CREATE FUNCTION app.deletion_purge() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH gone AS (
    DELETE FROM app.profiles p USING app.deletion_queue q
     WHERE q.user_id = p.user_id AND q.state = 'done' AND q.completed_at < now() - interval '90 days' AND p.status = 'deleted'
       AND NOT EXISTS (SELECT 1 FROM app.workspaces w WHERE w.owner_id = p.user_id)
    RETURNING p.user_id)
  SELECT count(*)::int FROM gone
$$;

------------------------------------------------------------------------------------------------------------------------
-- Grants
------------------------------------------------------------------------------------------------------------------------

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.ensure_profile(), app.request_deletion() TO app_api;
GRANT EXECUTE ON FUNCTION app.deletion_claim(int), app.deletion_done(text), app.deletion_failed(text, text), app.deletion_report(), app.deletion_purge() TO app_deleter;
