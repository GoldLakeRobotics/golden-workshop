-- Milestone 1.5: database foundation.
-- Run by db/migrate.ts with the owner connection, once, in order. Never edit a migration that has been applied
-- anywhere: add a new one. Section 21 and 22 of docs/SPECIFICATION.md describe the design.

REVOKE ALL ON SCHEMA app FROM PUBLIC;

-- The only role the API function connects as. It owns nothing, cannot bypass row-level security and cannot create objects.
-- The owner gives it a password and the right to log in separately (db/api-login.ts); until then it cannot connect.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_api') THEN
    CREATE ROLE app_api NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE app_api SET statement_timeout = '15s';
ALTER ROLE app_api SET idle_in_transaction_session_timeout = '30s';
GRANT USAGE ON SCHEMA app TO app_api;

-- The verified user for this transaction. The function sets it (set_config with is_local) after checking the caller's token.
CREATE FUNCTION app.uid() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '') $$;

------------------------------------------------------------------------------------------------------------------------
-- Tables
------------------------------------------------------------------------------------------------------------------------

-- One row per signed-in person. user_id is the managed auth user id; there is no foreign key so that the tests can run
-- on any Postgres and so that a profile is never lost by a change inside the managed schema.
CREATE TABLE app.profiles (
  user_id      text PRIMARY KEY CHECK (char_length(user_id) BETWEEN 1 AND 200),
  display_name text CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 1 AND 100),
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'blocked')),
  preferences  jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(preferences) = 'object' AND char_length(preferences::text) <= 4096),
  -- Overrides of the defaults in app.default_limit, set only by an administrator.
  limits       jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(limits) = 'object'),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app.workspaces (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name       text NOT NULL CHECK (char_length(name) <= 100 AND btrim(name) <> ''),
  kind       text NOT NULL CHECK (kind IN ('personal', 'shared')),
  owner_id   text NOT NULL REFERENCES app.profiles (user_id),
  -- Last position in this workspace's change stream. Raised under a row lock, so a later commit never gets a lower number.
  change_seq bigint NOT NULL DEFAULT 0,
  limits     jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(limits) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);
CREATE INDEX workspaces_owner ON app.workspaces (owner_id);
CREATE UNIQUE INDEX workspaces_one_personal ON app.workspaces (owner_id) WHERE kind = 'personal' AND deleted_at IS NULL;

CREATE TABLE app.workspace_members (
  workspace_id uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  user_id      text NOT NULL REFERENCES app.profiles (user_id) ON DELETE CASCADE,
  role         text NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX workspace_members_user ON app.workspace_members (user_id);

CREATE TABLE app.workspace_settings (
  workspace_id   uuid PRIMARY KEY REFERENCES app.workspaces (id) ON DELETE CASCADE,
  currency       text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  weight_classes jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(weight_classes) = 'array' AND char_length(weight_classes::text) <= 20000),
  manual_rates   jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(manual_rates) = 'object' AND char_length(manual_rates::text) <= 10000),
  version        int NOT NULL DEFAULT 1,
  seq            bigint NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  updated_by     text
);

-- Limits match robotInputSchema and robotSchema in src/domain/robot.ts.
CREATE TABLE app.robots (
  workspace_id    uuid NOT NULL REFERENCES app.workspaces (id) ON DELETE CASCADE,
  id              uuid NOT NULL DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (char_length(name) <= 100 AND (purged_at IS NOT NULL OR btrim(name) <> '')),
  description     text NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  weight_class_id text CHECK (char_length(weight_class_id) BETWEEN 1 AND 100),
  weight_limit_kg double precision CHECK (weight_limit_kg > 0 AND weight_limit_kg < 'Infinity'),
  budget_minor    bigint CHECK (budget_minor BETWEEN 0 AND 9007199254740991),
  budget_currency text CHECK (budget_currency ~ '^[A-Z]{3}$'),
  status          text NOT NULL DEFAULT 'concept' CHECK (status IN ('concept', 'design', 'building', 'ready', 'retired')),
  cad_url         text NOT NULL DEFAULT '' CHECK (cad_url = '' OR (cad_url ~* '^https?://\S+$' AND char_length(cad_url) <= 2000)),
  notes           text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 100000),
  -- References app.images, which arrives with cover images (milestone 1.8).
  cover_image_id  uuid,
  archived_at     timestamptz,
  deleted_at      timestamptz,
  version         int NOT NULL DEFAULT 1,
  seq             bigint NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text,
  -- A tombstone: content cleared, row kept so that other devices learn of the deletion.
  purged_at       timestamptz,
  PRIMARY KEY (workspace_id, id),
  CHECK ((budget_minor IS NULL) = (budget_currency IS NULL))
);
CREATE INDEX robots_stream ON app.robots (workspace_id, seq);

-- Counters for rate limiting. Neon has no rate limiter, so the function counts in Postgres. Reachable only through app.hit.
CREATE TABLE app.rate_limits (
  key          text PRIMARY KEY,
  window_start timestamptz NOT NULL,
  hits         int NOT NULL
);

------------------------------------------------------------------------------------------------------------------------
-- Helpers. SECURITY DEFINER functions set search_path and read only what they need.
------------------------------------------------------------------------------------------------------------------------

CREATE FUNCTION app.is_active() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
  $$ SELECT EXISTS (SELECT 1 FROM app.profiles WHERE user_id = app.uid() AND status = 'active') $$;

-- Whether the verified user holds one of the roles in the workspace and is not blocked.
CREATE FUNCTION app.has_role(ws uuid, roles text[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
  $$ SELECT EXISTS (
       SELECT 1 FROM app.workspace_members m JOIN app.profiles p USING (user_id)
       WHERE m.workspace_id = ws AND m.user_id = app.uid() AND m.role = ANY (roles) AND p.status <> 'blocked') $$;

-- Fixed-window counter. Returns false once the limit for the window is exceeded.
CREATE FUNCTION app.hit(k text, max_hits int, window_seconds int) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ok boolean;
BEGIN
  INSERT INTO app.rate_limits AS r (key, window_start, hits) VALUES (k, now(), 1)
  ON CONFLICT (key) DO UPDATE SET
    hits = CASE WHEN r.window_start < now() - make_interval(secs => window_seconds) THEN 1 ELSE r.hits + 1 END,
    window_start = CASE WHEN r.window_start < now() - make_interval(secs => window_seconds) THEN now() ELSE r.window_start END
  RETURNING hits <= max_hits INTO ok;
  -- Housekeeping, occasionally: counters older than a day are of no use.
  IF random() < 0.01 THEN DELETE FROM app.rate_limits WHERE window_start < now() - interval '1 day'; END IF;
  RETURN ok;
END $$;

-- Quotas (specification section 27). An administrator can override one for a workspace or a person in their `limits`.
CREATE FUNCTION app.default_limit(item text) RETURNS int LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE item WHEN 'workspaces_per_user' THEN 3 WHEN 'robots_per_workspace' THEN 100 END $$;

-- The one way to create a workspace: its owner, its settings and the quota check happen together. It is not granted to
-- the API role. Account approval (milestone 1.6) calls it as the owner.
CREATE FUNCTION app.create_workspace(owner_user text, ws_name text, ws_kind text, ws_currency text) RETURNS uuid
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE ws uuid;
BEGIN
  INSERT INTO app.workspaces (name, kind, owner_id) VALUES (ws_name, ws_kind, owner_user) RETURNING id INTO ws;
  INSERT INTO app.workspace_members (workspace_id, user_id, role) VALUES (ws, owner_user, 'owner');
  INSERT INTO app.workspace_settings (workspace_id, currency) VALUES (ws, ws_currency);
  RETURN ws;
END $$;

------------------------------------------------------------------------------------------------------------------------
-- Triggers
------------------------------------------------------------------------------------------------------------------------

-- Version, position in the change stream and authorship are set here, never by a client.
CREATE FUNCTION app.stamp() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE app.workspaces SET change_seq = change_seq + 1 WHERE id = NEW.workspace_id RETURNING change_seq INTO NEW.seq;
  NEW.updated_at := now();
  NEW.updated_by := app.uid();
  IF TG_OP = 'INSERT' THEN
    NEW.version := 1;
    NEW.created_at := now();
  ELSE
    NEW.version := OLD.version + 1;
    NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON app.robots FOR EACH ROW EXECUTE FUNCTION app.stamp();
CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON app.workspace_settings FOR EACH ROW EXECUTE FUNCTION app.stamp();

CREATE FUNCTION app.check_workspace_quota() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE max_owned int;
BEGIN
  -- The lock on the profile makes two concurrent creations count one after the other.
  SELECT coalesce((limits ->> 'workspaces_per_user')::int, app.default_limit('workspaces_per_user')) INTO max_owned
    FROM app.profiles WHERE user_id = NEW.owner_id FOR UPDATE;
  IF (SELECT count(*) FROM app.workspaces WHERE owner_id = NEW.owner_id AND deleted_at IS NULL) >= max_owned THEN
    RAISE EXCEPTION 'You already own the maximum of % workspaces.', max_owned USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quota BEFORE INSERT ON app.workspaces FOR EACH ROW EXECUTE FUNCTION app.check_workspace_quota();

CREATE FUNCTION app.check_robot_quota() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE max_robots int;
BEGIN
  -- The lock on the workspace makes two concurrent inserts count one after the other.
  SELECT coalesce((limits ->> 'robots_per_workspace')::int, app.default_limit('robots_per_workspace')) INTO max_robots
    FROM app.workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  IF (SELECT count(*) FROM app.robots WHERE workspace_id = NEW.workspace_id AND purged_at IS NULL) >= max_robots THEN
    RAISE EXCEPTION 'This workspace already has the maximum of % robots.', max_robots USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quota BEFORE INSERT ON app.robots FOR EACH ROW EXECUTE FUNCTION app.check_robot_quota();

-- Every workspace keeps at least one owner. Checked at commit, so a workspace can be deleted with its members.
CREATE FUNCTION app.check_owner_remains() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM app.workspaces w WHERE w.id = OLD.workspace_id)
     AND NOT EXISTS (SELECT 1 FROM app.workspace_members m WHERE m.workspace_id = OLD.workspace_id AND m.role = 'owner') THEN
    RAISE EXCEPTION 'A workspace must keep an owner.' USING ERRCODE = '55000';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER owner_remains AFTER UPDATE OR DELETE ON app.workspace_members
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION app.check_owner_remains();

------------------------------------------------------------------------------------------------------------------------
-- Row-level security: enabled and forced on every table, then policies and grants.
------------------------------------------------------------------------------------------------------------------------

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['profiles', 'workspaces', 'workspace_members', 'workspace_settings', 'robots', 'rate_limits'] LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE app.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

-- Functions are private unless granted (a later migration that adds one must revoke PUBLIC the same way; a test checks).
-- The trigger functions and app.create_workspace are not granted to the API role.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.uid(), app.is_active(), app.has_role(uuid, text[]), app.hit(text, int, int) TO app_api;

-- Grants. The API role can never write owner_id, status, limits, version, seq, updated_by or workspace_id after creation.
-- rate_limits has no grants and no policies: it is reachable only through app.hit.
GRANT SELECT ON app.profiles, app.workspaces, app.workspace_members, app.workspace_settings, app.robots TO app_api;
GRANT UPDATE (display_name, preferences) ON app.profiles TO app_api;
GRANT UPDATE (name) ON app.workspaces TO app_api;
GRANT UPDATE (currency, weight_classes, manual_rates) ON app.workspace_settings TO app_api;
GRANT INSERT (workspace_id, id, name, description, weight_class_id, weight_limit_kg, budget_minor, budget_currency, status,
              cad_url, notes, cover_image_id, archived_at, deleted_at) ON app.robots TO app_api;
GRANT UPDATE (name, description, weight_class_id, weight_limit_kg, budget_minor, budget_currency, status,
              cad_url, notes, cover_image_id, archived_at, deleted_at) ON app.robots TO app_api;

CREATE POLICY own_row ON app.profiles FOR SELECT TO app_api USING (user_id = app.uid());
CREATE POLICY edit_own ON app.profiles FOR UPDATE TO app_api
  USING (user_id = app.uid() AND app.is_active()) WITH CHECK (user_id = app.uid() AND app.is_active());

CREATE POLICY read ON app.workspaces FOR SELECT TO app_api USING (app.has_role(id, '{owner,editor,viewer}'));
CREATE POLICY rename ON app.workspaces FOR UPDATE TO app_api
  USING (app.has_role(id, '{owner}') AND app.is_active()) WITH CHECK (app.has_role(id, '{owner}') AND app.is_active());

CREATE POLICY read ON app.workspace_members FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));

CREATE POLICY read ON app.workspace_settings FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));
CREATE POLICY change ON app.workspace_settings FOR UPDATE TO app_api
  USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())
  WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());

CREATE POLICY read ON app.robots FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));
CREATE POLICY add ON app.robots FOR INSERT TO app_api WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
CREATE POLICY change ON app.robots FOR UPDATE TO app_api
  USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())
  WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
