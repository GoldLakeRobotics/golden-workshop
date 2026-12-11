-- Milestone 1.9: BOM lines in the cloud workspace (specification sections 5, 6, 8 and 21).
-- A line holds all of its own values, so nothing here depends on a component library; component_ref stays empty until one
-- exists. Limits repeat the rules of src/domain/bom.ts and tests/api keeps the two in step.

CREATE OR REPLACE FUNCTION app.default_limit(item text) RETURNS int LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE item WHEN 'workspaces_per_user' THEN 3 WHEN 'robots_per_workspace' THEN 100 WHEN 'bom_lines_per_robot' THEN 2000 END $$;

CREATE TABLE app.bom_items (
  workspace_id    uuid NOT NULL,
  id              uuid NOT NULL,
  robot_id        uuid NOT NULL,
  parent_id       uuid,
  position        double precision NOT NULL CHECK (position BETWEEN -1e15 AND 1e15),
  kind            text NOT NULL DEFAULT 'cots' CHECK (kind IN ('assembly', 'cots', 'custom')),
  name            text NOT NULL CHECK (char_length(name) <= 120 AND btrim(name) <> ''),
  part_number     text NOT NULL DEFAULT '' CHECK (char_length(part_number) <= 100),
  manufacturer    text NOT NULL DEFAULT '' CHECK (char_length(manufacturer) <= 100),
  category        text NOT NULL DEFAULT '' CHECK (char_length(category) <= 60),
  supplier        text NOT NULL DEFAULT '' CHECK (char_length(supplier) <= 100),
  material        text NOT NULL DEFAULT '' CHECK (char_length(material) <= 100),
  method          text NOT NULL DEFAULT '' CHECK (char_length(method) <= 100),
  product_url     text NOT NULL DEFAULT '' CHECK (product_url = '' OR (product_url ~* '^https?://\S+$' AND char_length(product_url) <= 2000)),
  cad_url         text NOT NULL DEFAULT '' CHECK (cad_url = '' OR (cad_url ~* '^https?://\S+$' AND char_length(cad_url) <= 2000)),
  quantity        double precision NOT NULL DEFAULT 1 CHECK (quantity > 0 AND quantity <= 100000),
  spare_quantity  double precision NOT NULL DEFAULT 0 CHECK (spare_quantity >= 0 AND spare_quantity <= 100000),
  optional        boolean NOT NULL DEFAULT false,
  included        boolean NOT NULL DEFAULT false,
  estimated_mass_kg double precision CHECK (estimated_mass_kg >= 0 AND estimated_mass_kg < 'Infinity'),
  measured_mass_kg  double precision CHECK (measured_mass_kg >= 0 AND measured_mass_kg < 'Infinity'),
  price_minor     bigint CHECK (price_minor BETWEEN 0 AND 9007199254740991),
  price_currency  text CHECK (price_currency ~ '^[A-Z]{3}$'),
  units_per_pack  int NOT NULL DEFAULT 1 CHECK (units_per_pack BETWEEN 1 AND 1000000),
  paid_minor      bigint CHECK (paid_minor BETWEEN 0 AND 9007199254740991),
  paid_currency   text CHECK (paid_currency ~ '^[A-Z]{3}$'),
  component_ref   jsonb CHECK (component_ref IS NULL OR (jsonb_typeof(component_ref) = 'object' AND char_length(component_ref::text) <= 300)),
  attributes      jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(attributes) = 'array' AND jsonb_array_length(attributes) <= 50 AND char_length(attributes::text) <= 20000),
  notes           text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 10000),
  version         int NOT NULL DEFAULT 1,
  seq             bigint NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text,
  PRIMARY KEY (workspace_id, id),
  UNIQUE (workspace_id, robot_id, id),
  -- A line belongs to one robot, and its parent to the same robot. Deleting either takes the lines below with it.
  FOREIGN KEY (workspace_id, robot_id) REFERENCES app.robots (workspace_id, id) ON DELETE CASCADE,
  FOREIGN KEY (workspace_id, robot_id, parent_id) REFERENCES app.bom_items (workspace_id, robot_id, id) ON DELETE CASCADE,
  CHECK (parent_id IS NULL OR parent_id <> id),
  CHECK ((price_minor IS NULL) = (price_currency IS NULL)),
  CHECK ((paid_minor IS NULL) = (paid_currency IS NULL))
);
CREATE INDEX bom_items_robot ON app.bom_items (workspace_id, robot_id);

CREATE TRIGGER stamp BEFORE INSERT OR UPDATE ON app.bom_items FOR EACH ROW EXECUTE FUNCTION app.stamp();

-- 2,000 lines per robot (the lock on the robot makes concurrent inserts count one after the other), at most 10 levels, and
-- no line inside itself or below its own sub-lines.
CREATE FUNCTION app.check_bom_line() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE cap int; above int := 0; below int := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT coalesce((w.limits ->> 'bom_lines_per_robot')::int, app.default_limit('bom_lines_per_robot')) INTO cap
      FROM app.robots r JOIN app.workspaces w ON w.id = r.workspace_id
     WHERE r.workspace_id = NEW.workspace_id AND r.id = NEW.robot_id FOR UPDATE OF r;
    IF (SELECT count(*) FROM app.bom_items WHERE workspace_id = NEW.workspace_id AND robot_id = NEW.robot_id) >= cap THEN
      RAISE EXCEPTION 'This robot already has the maximum of % BOM lines.', cap USING ERRCODE = '54000';
    END IF;
  END IF;
  IF NEW.parent_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id) THEN
    WITH RECURSIVE up(id, parent_id, n) AS (
      SELECT p.id, p.parent_id, 1 FROM app.bom_items p WHERE p.workspace_id = NEW.workspace_id AND p.id = NEW.parent_id
      UNION ALL
      SELECT p.id, p.parent_id, up.n + 1 FROM app.bom_items p JOIN up ON p.id = up.parent_id AND p.workspace_id = NEW.workspace_id WHERE up.n < 40
    )
    SELECT count(*) INTO above FROM up;
    IF TG_OP = 'UPDATE' AND EXISTS (
      WITH RECURSIVE up(id, parent_id, n) AS (
        SELECT p.id, p.parent_id, 1 FROM app.bom_items p WHERE p.workspace_id = NEW.workspace_id AND p.id = NEW.parent_id
        UNION ALL
        SELECT p.id, p.parent_id, up.n + 1 FROM app.bom_items p JOIN up ON p.id = up.parent_id AND p.workspace_id = NEW.workspace_id WHERE up.n < 40
      ) SELECT 1 FROM up WHERE up.id = NEW.id
    ) THEN
      RAISE EXCEPTION 'A line cannot be moved inside itself.' USING ERRCODE = '55000';
    END IF;
    IF TG_OP = 'UPDATE' THEN
      WITH RECURSIVE down(id, n) AS (
        SELECT c.id, 1 FROM app.bom_items c WHERE c.workspace_id = NEW.workspace_id AND c.parent_id = NEW.id
        UNION ALL
        SELECT c.id, down.n + 1 FROM app.bom_items c JOIN down ON c.parent_id = down.id AND c.workspace_id = NEW.workspace_id WHERE down.n < 40
      )
      SELECT coalesce(max(n), 0) INTO below FROM down;
    END IF;
    IF above + 1 + below > 10 THEN
      RAISE EXCEPTION 'Lines can be nested at most 10 levels deep.' USING ERRCODE = '54000';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER check_line BEFORE INSERT OR UPDATE ON app.bom_items FOR EACH ROW EXECUTE FUNCTION app.check_bom_line();

ALTER TABLE app.bom_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.bom_items FORCE ROW LEVEL SECURITY;

REVOKE ALL ON FUNCTION app.check_bom_line() FROM PUBLIC;

GRANT SELECT, DELETE ON app.bom_items TO app_api;
-- Never version, seq, created_at, updated_at or updated_by (the trigger sets them), and a line never changes workspace or robot.
GRANT INSERT (workspace_id, id, robot_id, parent_id, position, kind, name, part_number, manufacturer, category, supplier, material, method,
  product_url, cad_url, quantity, spare_quantity, optional, included, estimated_mass_kg, measured_mass_kg, price_minor, price_currency,
  units_per_pack, paid_minor, paid_currency, component_ref, attributes, notes) ON app.bom_items TO app_api;
GRANT UPDATE (parent_id, position, kind, name, part_number, manufacturer, category, supplier, material, method,
  product_url, cad_url, quantity, spare_quantity, optional, included, estimated_mass_kg, measured_mass_kg, price_minor, price_currency,
  units_per_pack, paid_minor, paid_currency, component_ref, attributes, notes) ON app.bom_items TO app_api;

CREATE POLICY read ON app.bom_items FOR SELECT TO app_api USING (app.has_role(workspace_id, '{owner,editor,viewer}'));
CREATE POLICY add ON app.bom_items FOR INSERT TO app_api WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
CREATE POLICY change ON app.bom_items FOR UPDATE TO app_api
  USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active())
  WITH CHECK (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
CREATE POLICY remove ON app.bom_items FOR DELETE TO app_api USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active());
