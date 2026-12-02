\set ON_ERROR_STOP on
-- Administrator only. Supply migration_role, runtime_role and both passwords.
-- Existing Users ownership and database/schema-wide ACLs are never changed.
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'migration_role', :'migration_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'migration_role') \gexec
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD %L', :'runtime_role', :'runtime_password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = :'runtime_role') \gexec
SELECT set_config('agent.migration_role', :'migration_role', false), set_config('agent.runtime_role', :'runtime_role', false);
DO $$
BEGIN
  IF current_setting('agent.migration_role') = current_setting('agent.runtime_role')
    OR EXISTS (SELECT FROM pg_roles WHERE rolname IN (current_setting('agent.migration_role'), current_setting('agent.runtime_role')) AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls))
    OR EXISTS (SELECT FROM pg_auth_members WHERE member IN (SELECT oid FROM pg_roles WHERE rolname IN (current_setting('agent.migration_role'), current_setting('agent.runtime_role'))))
  THEN RAISE EXCEPTION 'Separate restricted roles without inherited powers required'; END IF;
  IF EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('User', 'UserDeleteAuditLog', '_prisma_migrations') AND pg_has_role(current_setting('agent.migration_role'), tableowner, 'MEMBER'))
  THEN RAISE EXCEPTION 'Dedicated authorization migrator cannot own existing Users objects'; END IF;
  IF EXISTS (SELECT FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a WHERE d.defaclrole = current_setting('agent.migration_role')::regrole AND a.grantee <> d.defaclrole AND d.defaclobjtype IN ('r','S'))
  THEN RAISE EXCEPTION 'Migrator default table/sequence grants must be private before migration'; END IF;
  IF has_any_column_privilege(current_setting('agent.runtime_role'), 'public."User"', 'INSERT,UPDATE')
    OR has_table_privilege(current_setting('agent.runtime_role'), 'public."User"', 'DELETE,TRUNCATE')
  THEN RAISE EXCEPTION 'Authorization runtime must not have profile write privileges'; END IF;
  IF has_database_privilege(current_setting('agent.runtime_role'), current_database(), 'CREATE,TEMP')
    OR EXISTS (SELECT FROM pg_namespace WHERE nspname = 'public' AND has_schema_privilege(current_setting('agent.runtime_role'), oid, 'CREATE'))
  THEN RAISE EXCEPTION 'Users owner must remove inherited/PUBLIC database CREATE/TEMP and schema CREATE before provisioning authorization'; END IF;
END $$;
SELECT format('GRANT CONNECT ON DATABASE %I TO %I, %I', current_database(), :'migration_role', :'runtime_role') \gexec
GRANT USAGE, CREATE ON SCHEMA public TO :"migration_role";
GRANT USAGE ON SCHEMA public TO :"runtime_role";
GRANT SELECT (id, "userId"), UPDATE (id), REFERENCES (id) ON public."User" TO :"migration_role";
-- The dedicated migrator may append this additive migration to existing history.
GRANT SELECT, INSERT, UPDATE ON public._prisma_migrations TO :"migration_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_role" IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_role" IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE :"migration_role" IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
