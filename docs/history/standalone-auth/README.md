# Historical standalone Auth storage

These files are inert evidence from pre-retirement revision
`900a9dba3180082dcbcf11a234c5ccd81964bcc8`. The migration SQL, migration lock,
role/grant SQL and schema snapshot retain their original contents. The schema
snapshot has a `.txt` suffix so current schema/migration discovery excludes it.
There is no Nx project, package, Prisma config, client or launcher here. Do not
apply these files to Users or replay them through current deployment discovery.

Retiring source does not authorize deleting databases, local records, credentials
or cloud resources. Existing old Auth storage remains intact. A deliberate return
to that topology needs separate approval, the original binary/adapter and its
matching configuration. The original README and reliability investigation record
refer only to historical paths/commands at their recorded revisions.

Normal rollback restores the embedded Users predecessor and its configuration.
See [the retirement runbook](../../../apis/api-users/AUTHORIZATION-RETIREMENT.md).
