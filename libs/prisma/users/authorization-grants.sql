\set ON_ERROR_STOP on
-- Administrator only, after migration. New objects must belong to the dedicated
-- migrator with private default ACLs. Never adopt existing Users objects.
BEGIN;
SELECT set_config('agent.migration_role', :'migration_role', true), set_config('agent.runtime_role', :'runtime_role', true);
CREATE TEMP TABLE agent_authorization_objects(name text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO agent_authorization_objects VALUES
  ('AuthEnvironment'), ('OAuthArtifact'), ('UserAIAgent'), ('ConsentReview'),
  ('AgentRenewalReview'), ('AuthorizationGate'), ('SecurityAudit'), ('ReadPermit'),
  ('AgentAccessReview'), ('ConnectionChange'), ('ConnectionHistoryPurge'),
  ('ReadExecutor'), ('PermissionChange'), ('RetiredAccount');
DO $$
BEGIN
  IF EXISTS (SELECT FROM agent_authorization_objects o LEFT JOIN pg_tables t ON t.schemaname = 'public' AND t.tablename = o.name WHERE t.tableowner IS DISTINCT FROM current_setting('agent.migration_role'))
  THEN RAISE EXCEPTION 'Authorization objects must be created by the dedicated migrator'; END IF;
END $$;
SELECT format('REVOKE ALL ON TABLE public.%I FROM PUBLIC', name) FROM agent_authorization_objects \gexec
-- Remove defaults/direct grants only on the newly introduced objects.
SELECT format('REVOKE ALL ON TABLE public.%I FROM %I', o.name, r.rolname)
FROM agent_authorization_objects o JOIN pg_class c ON c.oid = format('public.%I', o.name)::regclass
CROSS JOIN LATERAL aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
WHERE r.rolname NOT IN (:'migration_role', :'runtime_role') \gexec
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO %I', name, :'runtime_role') FROM agent_authorization_objects \gexec
GRANT SELECT (id, "userId") ON public."User" TO :"runtime_role";
-- Only this fixed query has profile-lock authority. Runtime cannot edit User.
CREATE OR REPLACE FUNCTION public.agent_approval_profile(firebase_uid text)
RETURNS TABLE(id text) LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog
AS $$ SELECT id FROM public."User" WHERE "userId" = firebase_uid FOR SHARE $$;
ALTER FUNCTION public.agent_approval_profile(text) OWNER TO :"migration_role";
REVOKE ALL ON FUNCTION public.agent_approval_profile(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.agent_approval_profile(text) TO :"runtime_role";
COMMIT;
