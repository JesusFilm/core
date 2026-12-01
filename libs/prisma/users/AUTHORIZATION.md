# Agent authorization storage

Issue #10778 moves the extracted authority's persistence to the Users logical
database. `UserAIAgent` replaces `AgentConnection` in this adapter. Its `id` remains
the external `connectionId`, with the same grant, version and history contracts.
The other 13 tables retain their prior fields, indexes and consumption semantics.
OAuth artifacts associate by grant ID; reviews, permits and changes associate by
connection ID. Their retention and transaction boundaries remain independent.
There is no second approval table in Users.

`profileId` references `User.id`, the profile UUID. `userId` is the original verified
Firebase UID, and `firebaseCreatedAt` is the original Firebase account creation
evidence. Approval and credential checks never derive authority from the profile
reference or email. New approvals lock the profile matching the verified UID.
The reference becomes null only after account retirement drains accepted work.
`ON DELETE RESTRICT` prevents deletion from bypassing that protocol. Retirement
also drains earlier UIDs attached to a relinked profile before releasing it.
Retirement tombstones, audit, grants and history identity survive profile cleanup.
Multiple approvals for the same user and client have independent connection IDs.

The ordinary global Users Prisma client and GraphQL projections are unchanged.
`authorizationClient.ts` creates an explicit client with a separate credential and
bounded connection, statement, lock and idle-transaction timeouts. Do not supply
this credential to ordinary profile consumers.

## Provisioning order

These commands apply to isolated local fixtures first. Mike provisions stage and
production through #10583. This ticket does not activate either environment or
change shared preview configuration.

1. Back up Users and inspect pending migrations with the existing Users migrator.
   Historical Users migrations must already be applied. The dedicated agent
   migrator must only apply the new additive authorization migration. It does not
   own existing profiles, deletion audit or the migration journal.
2. Inventory every Users reader, inherited membership, database owner and default
   ACL. A reader with owner, superuser, inherited owner, `pg_read_all_data` or
   equivalent authority requires a restricted replacement credential before
   activation. Direct revocation cannot remove those powers. Database `CREATE`/`TEMP` and schema `CREATE` privileges through PUBLIC or
   inherited roles must be resolved by the Users owner. Removing TEMP prevents
   the runtime from creating temporary schemas/tables as well. The setup refuses that posture; it does not change shared schema
   ownership or database/schema-wide PUBLIC ACLs.
3. As the fixture administrator or approved provisioner, run the role setup.
   Supply explicit role names and externally supplied passwords. It rejects unsafe migrator default grants before creating any tables and
   rejects table or column profile-write grants on an existing runtime. Rerunning it
   preserves existing role passwords. Password rotation is a separate operation.

   ```sh
   psql "$USERS_ADMIN_URL" -v migration_role="$AGENT_MIGRATION_ROLE" \
     -v runtime_role="$AGENT_RUNTIME_ROLE" \
     -v migration_password="$AGENT_MIGRATION_PASSWORD" \
     -v runtime_password="$AGENT_RUNTIME_PASSWORD" \
     -f libs/prisma/users/authorization-roles.sql
   ```

4. Apply the generated migration with the dedicated migrator. Keep this URL out
   of runtime environments. The schema's normal `PG_DATABASE_URL_USERS` input is
   used only by this migration command.

   ```sh
   PG_DATABASE_URL_USERS="$PG_DATABASE_URL_USERS_AUTH_MIGRATION" \
     pnpm exec prisma migrate deploy --config libs/prisma/users/prisma.config.ts
   ```

5. As the administrator, grant DML on the 14 authorization objects and install the
   bounded profile-lock function. The function has a fixed `pg_catalog` search
   path and a fully qualified query, belongs to the dedicated migrator and is
   executable only by the authorization runtime and owner. Runtime cannot edit
   profiles. This script refuses unexpected authorization object ownership.

   ```sh
   psql "$USERS_ADMIN_URL" -v migration_role="$AGENT_MIGRATION_ROLE" \
     -v runtime_role="$AGENT_RUNTIME_ROLE" \
     -f libs/prisma/users/authorization-grants.sql
   psql "$USERS_ADMIN_URL" -v migration_role="$AGENT_MIGRATION_ROLE" \
     -v runtime_role="$AGENT_RUNTIME_ROLE" -v reader_roles="$USERS_READER_ROLES_JSON" \
     -f libs/prisma/users/authorization-verify.sql
   ```

   Supply a JSON array containing every deployed profile-reader role. The verifier
   inspects effective table and column grants, PUBLIC ACLs, inherited owner powers
   and migrator default table/sequence privileges. It prints memberships/defaults
   for review. No authorization model uses a database sequence. Repeat the grant
   and verification steps after relevant migrations. A failure prevents cutover.

6. Generate with `DISABLE_ERD=true pnpm exec nx prisma-generate prisma-users`.
   Give only the authority `PG_DATABASE_URL_USERS_AUTH`, connected to the same
   logical database as profiles. Startup/readiness reject ownership, inherited
   privileged roles, database/schema creation and missing object privileges.

## Doppler references and activation prerequisites

Use the existing approved Doppler project/configuration for the authority host.
Mike must provision these references, without values in source, PRs or logs:

- `PG_DATABASE_URL_USERS_AUTH`: restricted authority runtime in Users.
- `PG_DATABASE_URL_USERS_AUTH_MIGRATION`: separate migration/provisioning job only.
- `PG_DATABASE_URL_USERS`: existing profile credential, retained for its consumers.
- Existing `AUTH_*`, `GOOGLE_APPLICATION_JSON` and participant coordination secret
  references remain scoped to their existing owners. Never give the MCP process a
  database URL, private issuer keys or Firebase service-account credentials.

The first two are required new references, not a claim that secrets have already
been provisioned. #10583 must replace privileged existing reader credentials and
verify the actual Users schema/default ACL posture before activation. Never use a
migration credential to make runtime readiness pass.

## Fresh approval and rollback

Keep old Auth storage and its migrations intact. Do not copy old registrations,
grants, tokens or consent into Users. The environment binding includes the new
Users storage topology. Use an isolated issuer/configuration and fresh explicit
approval for this cutover. Existing clients must register/approve again. A profile
must already exist through the ordinary API Users reconciliation path.

The historical original-store rollback stops the new isolated authority and restores the previously pinned
binary/adapter plus its prior issuer/configuration and `PG_DATABASE_URL_AUTH`.
Keep both databases intact. The previous adapter uses the unchanged Auth schema;
new Users approvals do not become old grants. Do not drop tables, reverse Users
migration history, copy credentials or broaden privileges during rollback.
After #10781, normal rollback restores the embedded Users predecessor, not the standalone topology. See [source retirement and rollback](../../../apis/api-users/AUTHORIZATION-RETIREMENT.md). Environment, provider, actual image and real-client checks remain explicit
pending checks until executed.
