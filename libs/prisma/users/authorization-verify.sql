\set ON_ERROR_STOP on
-- Administrator inspection. reader_roles is an explicit JSON array of every
-- deployed profile-reader credential. Run before activation and after migrations.
BEGIN;
SELECT set_config('agent.runtime_role', :'runtime_role', true), set_config('agent.migration_role', :'migration_role', true), set_config('agent.reader_roles', :'reader_roles', true);
CREATE TEMP TABLE agent_authorization_objects(name text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO agent_authorization_objects VALUES
  ('AuthEnvironment'), ('OAuthArtifact'), ('UserAIAgent'), ('ConsentReview'),
  ('AgentRenewalReview'), ('AuthorizationGate'), ('SecurityAudit'), ('ReadPermit'),
  ('AgentAccessReview'), ('ConnectionChange'), ('ConnectionHistoryPurge'),
  ('ReadExecutor'), ('PermissionChange'), ('RetiredAccount');
DO $$
DECLARE reader text; runtime text := current_setting('agent.runtime_role'); migrator text := current_setting('agent.migration_role');
BEGIN
  IF runtime = migrator OR NOT EXISTS (SELECT FROM pg_roles WHERE rolname = runtime)
    OR EXISTS (SELECT FROM pg_roles r WHERE pg_has_role(runtime, r.oid, 'MEMBER') AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls))
    OR has_database_privilege(runtime, current_database(), 'CREATE,TEMP')
    OR EXISTS (SELECT FROM pg_database WHERE datname = current_database() AND pg_has_role(runtime, datdba, 'MEMBER'))
    OR EXISTS (SELECT FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' AND has_schema_privilege(runtime, oid, 'CREATE'))
    OR EXISTS (SELECT FROM pg_tables WHERE schemaname !~ '^pg_' AND schemaname <> 'information_schema' AND pg_has_role(runtime, tableowner, 'MEMBER'))
  THEN RAISE EXCEPTION 'Restricted authorization runtime required'; END IF;
  IF EXISTS (SELECT FROM agent_authorization_objects o CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) p WHERE NOT has_table_privilege(runtime, format('public.%I', o.name), p))
    OR NOT has_column_privilege(runtime, 'public."User"', 'id', 'SELECT')
    OR NOT has_column_privilege(runtime, 'public."User"', 'userId', 'SELECT')
  THEN RAISE EXCEPTION 'Required runtime privileges missing'; END IF;
  IF has_any_column_privilege(runtime, 'public."User"', 'INSERT,UPDATE')
    OR has_table_privilege(runtime, 'public."User"', 'DELETE,TRUNCATE')
    OR NOT has_function_privilege(runtime, 'public.agent_approval_profile(text)', 'EXECUTE')
  THEN RAISE EXCEPTION 'Runtime must use the bounded profile-lock function, without profile writes'; END IF;
  IF EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclrole = migrator::regrole AND a.grantee <> d.defaclrole AND d.defaclobjtype IN ('r','S'))
  THEN RAISE EXCEPTION 'Migrator default table/sequence grants must be private'; END IF;
  IF EXISTS (SELECT FROM agent_authorization_objects o JOIN pg_class c ON c.oid = format('public.%I', o.name)::regclass CROSS JOIN LATERAL aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a WHERE a.grantee = 0)
  THEN RAISE EXCEPTION 'PUBLIC authorization privileges forbidden'; END IF;
  FOR reader IN SELECT jsonb_array_elements_text(current_setting('agent.reader_roles')::jsonb) LOOP
    IF NOT has_table_privilege(reader, 'public."User"', 'SELECT') THEN RAISE EXCEPTION 'Profile read unavailable for %', reader; END IF;
    IF EXISTS (SELECT FROM agent_authorization_objects o CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p WHERE has_table_privilege(reader, format('public.%I', o.name), p))
      OR EXISTS (SELECT FROM agent_authorization_objects o CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p WHERE has_any_column_privilege(reader, format('public.%I', o.name), p))
      OR EXISTS (SELECT FROM pg_roles r WHERE pg_has_role(reader, r.oid, 'MEMBER') AND (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls OR r.rolname = migrator OR r.rolname = runtime))
      OR EXISTS (SELECT FROM agent_authorization_objects o JOIN pg_tables t ON t.schemaname = 'public' AND t.tablename = o.name WHERE pg_has_role(reader, t.tableowner, 'MEMBER'))
    THEN RAISE EXCEPTION 'Reader % requires a restricted replacement credential before activation', reader; END IF;
  END LOOP;
END $$;
-- Review these records too. Effective checks above include PUBLIC and inherited ACLs.
SELECT current_database(), current_setting('agent.runtime_role') AS runtime;
SELECT r.rolname AS member, parent.rolname AS inherited_role FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member JOIN pg_roles parent ON parent.oid = m.roleid;
SELECT defaclrole::regrole, defaclnamespace::regnamespace, defaclobjtype, defaclacl FROM pg_default_acl WHERE defaclrole = :'migration_role'::regrole;
COMMIT;
