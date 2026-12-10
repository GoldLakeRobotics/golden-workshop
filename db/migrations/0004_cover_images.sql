-- Milestone 1.8: cover images in Object Storage (specification section 25).
-- A row names every object before the object exists, and removing a row for any reason queues its key for removal in the
-- same transaction, so no object is ever left without a record.

CREATE TABLE app.images (
  workspace_id uuid NOT NULL,
  id           uuid NOT NULL,
  robot_id     uuid NOT NULL,
  bytes        int NOT NULL CHECK (bytes BETWEEN 1 AND 512000),
  width        int NOT NULL CHECK (width BETWEEN 1 AND 1600),
  height       int NOT NULL CHECK (height BETWEEN 1 AND 1600),
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, id),
  FOREIGN KEY (workspace_id, robot_id) REFERENCES app.robots (workspace_id, id) ON DELETE CASCADE
);
CREATE INDEX images_robot ON app.images (workspace_id, robot_id);

-- Keys of objects to remove from storage. Reachable only through the functions below.
CREATE TABLE app.storage_deletions (
  key       text PRIMARY KEY,
  queued_at timestamptz NOT NULL DEFAULT now(),
  attempts  int NOT NULL DEFAULT 0
);

ALTER TABLE app.images ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.images FORCE ROW LEVEL SECURITY;
ALTER TABLE app.storage_deletions ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.storage_deletions FORCE ROW LEVEL SECURITY;

GRANT SELECT, DELETE ON app.images TO app_api;
GRANT INSERT (workspace_id, id, robot_id, bytes, width, height) ON app.images TO app_api;
CREATE POLICY read ON app.images FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));
CREATE POLICY add ON app.images FOR INSERT TO app_api WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
CREATE POLICY remove ON app.images FOR DELETE TO app_api USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());

CREATE FUNCTION app.image_key(ws uuid, image uuid) RETURNS text LANGUAGE sql IMMUTABLE AS
  $$ SELECT 'w/' || ws::text || '/img/' || image::text $$;

-- 50 MB of cover images per workspace. A robot's current picture does not count against the one replacing it.
CREATE FUNCTION app.check_image() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE cap bigint; used bigint;
BEGIN
  -- The lock on the workspace makes two concurrent uploads count one after the other.
  SELECT coalesce((limits ->> 'image_bytes_per_workspace')::bigint, 52428800) INTO cap
    FROM app.workspaces WHERE id = NEW.workspace_id FOR UPDATE;
  -- An id still waiting to be removed cannot be used again, or the removal would take the new object.
  IF EXISTS (SELECT 1 FROM app.storage_deletions WHERE key = app.image_key(NEW.workspace_id, NEW.id)) THEN
    RAISE EXCEPTION 'That image id has been used.' USING ERRCODE = '23505';
  END IF;
  SELECT coalesce(sum(i.bytes), 0) INTO used FROM app.images i
   WHERE i.workspace_id = NEW.workspace_id AND i.id IS DISTINCT FROM
     (SELECT r.cover_image_id FROM app.robots r WHERE r.workspace_id = NEW.workspace_id AND r.id = NEW.robot_id);
  IF used + NEW.bytes > cap THEN
    RAISE EXCEPTION 'This workspace has no room for more images (% MB allowed). Remove some cover images first.', round(cap / 1048576.0)
      USING ERRCODE = '54000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER quota BEFORE INSERT ON app.images FOR EACH ROW EXECUTE FUNCTION app.check_image();

-- Fires for replacement, removal, and every cascade: robot deleted for good, workspace or account deleted.
CREATE FUNCTION app.queue_image_removal() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO app.storage_deletions (key) VALUES (app.image_key(OLD.workspace_id, OLD.id)) ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER queue_removal AFTER DELETE ON app.images FOR EACH ROW EXECUTE FUNCTION app.queue_image_removal();

-- An upload that never finished leaves a row no robot points at.
CREATE FUNCTION app.sweep_images() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  DELETE FROM app.images i WHERE i.created_at < now() - interval '1 hour' AND NOT EXISTS
    (SELECT 1 FROM app.robots r WHERE r.workspace_id = i.workspace_id AND r.id = i.robot_id AND r.cover_image_id = i.id)
$$;

-- For an object written after its row had already gone. A key that a row still names is refused, so this cannot be used to
-- remove anyone's picture.
CREATE FUNCTION app.queue_stray_object(ws uuid, image uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO app.storage_deletions (key)
  SELECT app.image_key(ws, image) WHERE NOT EXISTS (SELECT 1 FROM app.images WHERE workspace_id = ws AND id = image)
  ON CONFLICT DO NOTHING
$$;

CREATE FUNCTION app.pending_removals(batch int) RETURNS SETOF text LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE app.storage_deletions d SET attempts = d.attempts + 1
   WHERE d.key IN (SELECT key FROM app.storage_deletions ORDER BY attempts, queued_at LIMIT batch)
  RETURNING d.key
$$;

CREATE FUNCTION app.removal_done(removed text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
  $$ DELETE FROM app.storage_deletions WHERE key = removed $$;

REVOKE ALL ON FUNCTION app.image_key(uuid, uuid), app.check_image(), app.queue_image_removal(), app.sweep_images(),
  app.queue_stray_object(uuid, uuid), app.pending_removals(int), app.removal_done(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.sweep_images(), app.queue_stray_object(uuid, uuid),
  app.pending_removals(int), app.removal_done(text) TO app_api;
