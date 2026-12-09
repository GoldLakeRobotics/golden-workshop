-- Milestone 1.7: robots and settings are saved in the cloud workspace.
-- The API role may now delete a robot, but only one that is already in Trash, and only owners and editors with an active account.
-- Every other rule (columns it may write, version checks in the API, quotas) is unchanged.

GRANT DELETE ON app.robots TO app_api;

CREATE POLICY remove ON app.robots FOR DELETE TO app_api
  USING (app.has_role(workspace_id, '{owner,editor}') AND app.is_active() AND deleted_at IS NOT NULL);
