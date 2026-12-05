-- Proof of concept only. Re-runnable: drops and recreates the "app" schema.
DROP SCHEMA IF EXISTS app CASCADE;
CREATE SCHEMA app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO app_api;

-- Set by the server for one transaction, after it has verified the caller.
CREATE FUNCTION app.uid() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '') $$;

CREATE TABLE app.profiles (
  user_id text PRIMARY KEY,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','blocked'))
);
CREATE TABLE app.workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  created_by text NOT NULL
);
CREATE TABLE app.members (
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES app.profiles ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','editor','viewer')),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE TABLE app.robots (
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE app.images (
  workspace_id uuid NOT NULL REFERENCES app.workspaces ON DELETE CASCADE,
  id uuid NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
  byte_size int NOT NULL CHECK (byte_size BETWEEN 1 AND 1572864),
  PRIMARY KEY (workspace_id, id)
);
CREATE TABLE app.rate_limits (key text PRIMARY KEY, window_start timestamptz NOT NULL, hits int NOT NULL);

CREATE FUNCTION app.is_active() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
  $$ SELECT EXISTS (SELECT 1 FROM app.profiles WHERE user_id = app.uid() AND status = 'active') $$;

CREATE FUNCTION app.has_role(ws uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
  $$ SELECT EXISTS (SELECT 1 FROM app.members m JOIN app.profiles p USING (user_id)
       WHERE m.workspace_id = ws AND m.user_id = app.uid() AND m.role = ANY (roles) AND p.status <> 'blocked') $$;

CREATE FUNCTION app.ensure_profile() RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF app.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  INSERT INTO app.profiles (user_id) VALUES (app.uid()) ON CONFLICT DO NOTHING;
  RETURN (SELECT status FROM app.profiles WHERE user_id = app.uid());
END $$;

CREATE FUNCTION app.create_workspace(ws_name text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ws uuid;
BEGIN
  IF NOT app.is_active() THEN RAISE insufficient_privilege; END IF;
  IF (SELECT count(*) FROM app.members WHERE user_id = app.uid() AND role = 'owner') >= 3 THEN
    RAISE EXCEPTION 'workspace limit reached' USING errcode = '54000';
  END IF;
  INSERT INTO app.workspaces (name, created_by) VALUES (ws_name, app.uid()) RETURNING id INTO ws;
  INSERT INTO app.members VALUES (ws, app.uid(), 'owner');
  RETURN ws;
END $$;

-- Fixed-window counter. Returns false when the limit is exceeded.
CREATE FUNCTION app.hit(k text, max_hits int, window_seconds int) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO app.rate_limits AS r VALUES (k, now(), 1)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - make_interval(secs => window_seconds) THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - make_interval(secs => window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits <= max_hits
$$;

-- Deletes the caller's data and returns the object keys to remove from storage.
CREATE FUNCTION app.delete_my_data() RETURNS SETOF text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF app.uid() IS NULL THEN RAISE insufficient_privilege; END IF;
  IF EXISTS (
    SELECT 1 FROM app.members me WHERE me.user_id = app.uid() AND me.role = 'owner'
      AND EXISTS (SELECT 1 FROM app.members o WHERE o.workspace_id = me.workspace_id AND o.user_id <> me.user_id)
      AND NOT EXISTS (SELECT 1 FROM app.members o WHERE o.workspace_id = me.workspace_id AND o.user_id <> me.user_id AND o.role = 'owner')
  ) THEN RAISE EXCEPTION 'transfer or empty shared workspaces first' USING errcode = '55000'; END IF;
  CREATE TEMP TABLE doomed ON COMMIT DROP AS
    SELECT me.workspace_id AS id FROM app.members me WHERE me.user_id = app.uid()
      AND NOT EXISTS (SELECT 1 FROM app.members o WHERE o.workspace_id = me.workspace_id AND o.user_id <> me.user_id);
  RETURN QUERY SELECT 'w/' || i.workspace_id || '/img/' || i.id FROM app.images i JOIN doomed d ON d.id = i.workspace_id;
  DELETE FROM app.workspaces w USING doomed d WHERE w.id = d.id;
  DELETE FROM app.profiles WHERE user_id = app.uid();
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO app_api;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['profiles','workspaces','members','robots','images','rate_limits'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

GRANT SELECT ON app.profiles, app.workspaces, app.members, app.robots, app.images TO app_api;
GRANT INSERT, DELETE ON app.members, app.robots, app.images TO app_api;
GRANT UPDATE (role) ON app.members TO app_api;
GRANT UPDATE (name) ON app.robots, app.workspaces TO app_api;
-- rate_limits has no grants and no policies: reachable only through app.hit().

CREATE POLICY own ON app.profiles FOR SELECT TO app_api USING (user_id = app.uid());
CREATE POLICY read ON app.workspaces FOR SELECT TO app_api USING (app.has_role(id, '{owner,editor,viewer}'));
CREATE POLICY rename ON app.workspaces FOR UPDATE TO app_api USING (app.has_role(id, '{owner}') AND app.is_active());
CREATE POLICY read ON app.members FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));
-- Owners manage other people, never their own row, so an owner always remains.
CREATE POLICY add ON app.members FOR INSERT TO app_api
  WITH CHECK (app.has_role(workspace_id, '{owner}') AND app.is_active() AND user_id <> app.uid());
CREATE POLICY change ON app.members FOR UPDATE TO app_api
  USING (app.has_role(workspace_id, '{owner}') AND app.is_active() AND user_id <> app.uid());
CREATE POLICY remove ON app.members FOR DELETE TO app_api
  USING (app.has_role(workspace_id, '{owner}') AND app.is_active() AND user_id <> app.uid());

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['robots','images'] LOOP
    EXECUTE format($f$CREATE POLICY read ON app.%I FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'))$f$, t);
    EXECUTE format($f$CREATE POLICY add ON app.%I FOR INSERT TO app_api WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())$f$, t);
    EXECUTE format($f$CREATE POLICY change ON app.%I FOR UPDATE TO app_api USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())$f$, t);
    EXECUTE format($f$CREATE POLICY remove ON app.%I FOR DELETE TO app_api USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())$f$, t);
  END LOOP;
END $$;
