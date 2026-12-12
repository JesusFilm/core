# Upgrading Plausible: v2.1.1 → v3.2.2

Stage and prod both run `ghcr.io/plausible/community-edition:v2.1.1` (the
`plausible_version` default; neither environment overrides it). This is the
plan for moving both to v3.2.2. It comes from Plausible's release notes for
v2.1.2 to v3.2.2, and from a diff of its PostgreSQL and ClickHouse migrations
between the two tags.

**Why now.** v3.2.2 fixes a remote code execution in the Plugins API
([GHSA-g297-gc38-5wjr](https://github.com/plausible/analytics/security/advisories/GHSA-g297-gc38-5wjr)).
It affects v2.1.0 up to v3.2.1, so it affects what we run today. Exploiting it
needs a Plugins API token. Until the upgrade, check that none exists
(`SELECT count(*) FROM plugins_api_tokens;` in `plausible_db`) and that
`DISABLE_REGISTRATION` in the `plausible` Doppler project is not `false`.

## What core depends on, checked against v3.2.2

| Core relies on                                                                                                                       | In v3.2.2                                                                                                                                                                                                                 | Action                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `api-analytics` writes `sites`, `goals` and `shared_links` straight into `plausible_db`, owning sites through `site_memberships`     | **Breaks.** Sites belong to teams (`sites.team_id`); access is checked through `team_memberships`, and `site_memberships` is no longer read. A site created the old way has no team, and the Stats API answers 401 for it | Code change, in PR #10919                                                           |
| `siteCreate` and `sites-add-goals` insert goals with only `event_name`                                                               | **Breaks.** `goals.display_name` is `NOT NULL` (since v2.1.2), so the insert, and with it the whole site insert, fails                                                                                                    | Code change, in PR #10919                                                           |
| API key check: SHA-256 of `SECRET_KEY_BASE` + key, looked up by 6-character prefix                                                   | Unchanged. Keys gain an optional `team_id`; ours predates teams and has none                                                                                                                                              | Covered: a team-scoped key is honoured too                                          |
| Stats API v1: `aggregate`, `breakdown`, `timeseries`, `realtime/visitors`                                                            | All still routed. v3's `7d` and `30d` end yesterday, but core's own clients send `period=custom` (and the template breakdown resolves its own range); a caller that sends `7d` or `30d` straight through would lose today | None                                                                                |
| Shared links: `/share/:domain?auth=` embedded in journeys-admin, with its `/share`, `/js`, `/css`, `/api/stats`, `/favicon` rewrites | Still routed. The dashboard UI is v3's                                                                                                                                                                                    | Verify on stage (below)                                                             |
| Event ingestion: `next-plausible` proxy at `/plausible` → `/api/event`                                                               | Unchanged. The tracker also sends `engagement` events on page leave (`sd`, `e` params), which the proxy passes through                                                                                                    | Watch the extra ingest load                                                         |
| ClickHouse Cloud as the event store, user `plausible` (`clickhouse-cloud/users.sql`)                                                 | **Breaks** with the current grants. Migrations create dictionaries and SQL functions, and queries read the dictionaries. v3's own compose runs ClickHouse 24.12                                                           | Grant first (below); `users.sql` updated for new environments                       |
| PostgreSQL: Aurora 17.11                                                                                                             | Supported (Plausible's own compose runs 16)                                                                                                                                                                               | None                                                                                |
| Doppler config (six keys) and the ALB health check on `/login`                                                                       | No new required settings. `/login` is unchanged. `/api/health` still works but is soft-deprecated in favour of `/api/system/health/ready`                                                                                 | None                                                                                |
| Local dev: compose ClickHouse 23.3, `plausible.sql` seed (a user and a pre-v3 key, no team)                                          | v3 wants ClickHouse 24.12, and the seeded user owns no team, so local `siteCreate` would fail                                                                                                                             | In PR #10919: ClickHouse 24.12 and a team for the seeded user in `pnpm setup:local` |

### The code and database changes (PR #10919)

- `libs/prisma/analytics`: `teams`, `team_memberships`, `sites.team_id`,
  `api_keys.team_id` and `goals.display_name`, added by hand from the v3
  migrations. Docker could not run where this was written, so nothing was
  re-introspected; see stage step 6.
- `api-analytics` puts each new site in a team the caller owns: the API key's
  own team, or for a pre-v3 key the caller's first owned team (Plausible's own
  rule). `sites`, `sitesDelete`, `sitesDeletePrepare` and
  `sitesAllowEventProps` see the sites in teams the caller owns. Goals get
  `display_name` = event name. `Site.memberships` now lists the site team's
  members. The GraphQL schema is unchanged, so the gateway needs nothing.
- No change to core's own databases. Plausible's migrations do all of
  Plausible's. Its v3 upgrade gives every user that owns sites a personal team
  ("My Personal Sites") and moves their sites into it. That covers the
  platform's sites, which all belong to the user behind `api-journeys`'
  `PLAUSIBLE_API_KEY`.

**The new `api-analytics` cannot run against v2.1.1.** Its Prisma client reads
`sites.team_id` and `api_keys.team_id`, so against the old schema every request,
including the API-key check, fails. Merging #10919 deploys `api-analytics` to
prod (and `stage` deploys whatever is on the `stage` branch). So **#10919 reaches
each environment only after that environment's Plausible is on v3**. The old
`api-analytics` against v3 is less harmful: its site inserts fail and roll back
on the goals, `api-journeys` logs `failed to create … site in Plausible`, and
its startup backfill creates those sites later. The gap between the two
deploys should still be minutes.

## Behaviour changes people will notice

- **Bounce rate drops.** Since v3.1 a session with an interactive custom event
  is not a bounce, and every journey event (button click, video play…) is one.
- **Time on page** uses the new `engagement` events from the day of the
  upgrade. Earlier days keep the old calculation: the migration sets each
  site's `legacy_time_on_page_cutoff` to the upgrade date. Sites created
  afterwards use the new one throughout.
- Referrer sources are capitalised (`Google`, not `google`), and past events are
  remapped. Core filters only on `utm_source`, which is unchanged.
- Conversion rate shows 2 decimals, exit rate 1. Embedded dashboards get the v3
  UI, and a brand-new site's dashboard defaults to "today".

## The map

Do stage first and let it soak. Then repeat for prod. Each environment follows
the same order: **prepare → Plausible → `api-analytics` → verify**.

Atlantis `automerge: true` merges a PR after its first successful apply
(`infrastructure/UPGRADES.md`). So each environment's version bump is a PR of
its own, and #10919 is merged by hand, last. The Plausible ECS service does not
wait for a steady state, so an apply can return before the new task has run its
migrations. Merging #10919 from the apply would deploy `api-analytics` while
`api_keys.team_id` is still missing, and every authenticated request would fail.

### Before either environment

1. Get #10919 mergeable: reviewer approval, the CLA, and the
   `skip-migration-check` label. `libs/prisma/analytics` has no migrations, so
   `prisma-migration-check` fails until the label is set; re-run the job after.
   Automerge cannot merge it otherwise.

### Stage

1. **ClickHouse** (`jfp-clickhouse-stage`). As `default` (the
   `SHORT_LINKS_CLICKHOUSE_ADMIN_PASSWORD` in the `core` Doppler project, with
   `clickhouse client --secure`; the SQL console login may not be able to pass
   on `CREATE FUNCTION`):

   ```sql
   SELECT version();                 -- 24.12 or later
   SHOW GRANTS FOR plausible;
   GRANT CREATE DICTIONARY, DROP DICTIONARY, dictGet ON plausible_events_db.* TO plausible;
   GRANT CREATE FUNCTION, DROP FUNCTION ON *.* TO plausible;
   ```

2. **Back up `plausible_db`** (`pg_dump -Fc`) over an existing approved
   connection. Plausible's migrations are irreversible (below).
3. **Plausible.** Open an infrastructure PR that sets
   `plausible_version = "v3.2.2"` in the `plausible` module call of
   `infrastructure/environments/stage/main.tf`. Then:
   `atlantis plan -d infrastructure -- -target=module.stage.module.plausible`.
   Check that the plan changes only the task definition's image, then
   `atlantis apply`. The PR merges itself.
4. **Watch the first start** (Datadog, `service:plausible`): `createdb`, then
   `migrate` through `20251211110619` (Postgres) and `20251106111224`
   (ClickHouse), then the server. **Time the migration.** The ALB allows 120 s
   (`health_check_grace_period_seconds` in `locals.tf`). If it came close,
   raise that for prod before step P3, or a slow migration gets the task
   killed partway.
5. **`api-analytics`.** As soon as Plausible serves, put #10919 on stage: add
   the `on stage` label and merge it into `stage`. The push deploys it.
6. **Verify** (below). Also, while #10919 is still open, run
   `nx prisma-introspect prisma-analytics` against stage's `plausible_db`.
   Diff it against the hand-written models, and push any correction to #10919.
7. Force a new deployment of stage `api-journeys`. Its startup backfill then
   creates the sites whose creation failed during the gap.
8. Soak for a few days, including at least one nightly `plausibleSiteCleanup`
   run.

### Prod

1. **ClickHouse** (`jfp-clickhouse-prod`): the same SQL as stage step 1.
2. **Back up `plausible_db`**, as in stage step 2.
3. In a quiet hour, **open a separate prod bump PR** (not #10919). Set the
   `plausible_version` default in `variables.tf` to `"v3.2.2"`, and remove the
   stage override (it is now equal to the default). Then:
   `atlantis plan -d infrastructure -- -target=module.prod.module.plausible`.
   Check that it changes only the prod task definition's image. Then
   `atlantis apply`, with no push or plan in between.
4. **Watch the first start**, as in stage step 4. Plausible is down while it
   migrates (the deploy is 0/100), and events sent meanwhile are lost.
5. Once the migration has finished and Plausible serves, **merge #10919 by
   hand**. The push to `main` deploys `api-analytics`.
6. **Verify** (below). Then force a new deployment of prod `api-journeys`, as in
   stage step 7.

### Verify

PostgreSQL (`plausible_db`):

```sql
SELECT max(version) FROM schema_migrations;          -- 20251211110619
SELECT count(*) FROM sites WHERE team_id IS NULL;    -- 0
-- The API key's user owns a team, and it holds the platform's sites:
SELECT t.id, t.name, count(s.id) AS sites
FROM api_keys k
JOIN team_memberships tm ON tm.user_id = k.user_id AND tm.role = 'owner'
JOIN teams t ON t.id = tm.team_id
LEFT JOIN sites s ON s.team_id = t.id
WHERE k.key_prefix = '<first 6 characters of PLAUSIBLE_API_KEY>'
GROUP BY t.id, t.name;
```

If any site has no team (one created by the old `api-analytics` between the two
deploys without goals; none of today's callers do that), give it its owner's
team:

```sql
UPDATE sites s SET team_id = (
  SELECT tm.team_id FROM site_memberships sm
  JOIN team_memberships tm ON tm.user_id = sm.user_id AND tm.role = 'owner'
  WHERE sm.site_id = s.id AND sm.role = 'owner'
  ORDER BY tm.team_id LIMIT 1)
WHERE s.team_id IS NULL;
```

ClickHouse:

```sql
SELECT max(version) FROM plausible_events_db.schema_migrations;   -- 20251106111224
SELECT name, status FROM system.dictionaries WHERE database = 'plausible_events_db';
-- Several migrations rewrite referrer sources across events_v2 and sessions_v2
-- as background mutations. Watch them finish; they load the replica that
-- short links share.
SELECT table, command, parts_to_do, latest_fail_reason
FROM system.mutations WHERE database = 'plausible_events_db' AND NOT is_done;
```

The service and core:

- `/api/system/health/ready` answers, and a test pageview reaches `events_v2`
  (README, "Smoke test").
- The Stats API answers for an existing journey site:
  `curl -H "Authorization: Bearer $PLAUSIBLE_API_KEY" "$PLAUSIBLE_URL/api/v1/stats/aggregate?site_id=api-journeys-journey-<id>&period=30d&metrics=visitors"`.
- A **new** site works end to end. Create a journey in journeys-admin. The
  `api-journeys` log says `journey site created in Plausible`, its row in
  `sites` has a `team_id`, and the curl above answers 200 for its domain.
- In journeys-admin: the journey analytics overlay, the reports page (the
  embedded shared dashboard; look for 404s in the browser's network tab, which
  would be a path the rewrites in `next.config.js` miss), campaign stats, the
  template breakdown and a QR code's scan count.
- The next nightly `plausibleSiteCleanup` deletes without errors.
- For a few days: README "What to watch". Also the ECS task memory, and ingest
  volume, which the new `engagement` events raise.

### If it goes wrong

- **The first start fails partway through the migrations** (a missing
  ClickHouse grant, say). Fix the cause and let ECS restart the task.
  `db migrate` resumes from the first migration not yet recorded. A ClickHouse
  migration that failed partway through may need its finished statements
  checked by hand.
- **There is no clean rollback.** Plausible's migrations are irreversible: the
  teams backfill raises on `down`, and the ClickHouse mutations rewrite
  events in place. v2.1.1 against a migrated database is untested, so roll
  forward. As a last resort, restore the `pg_dump` into a new database, point
  the `<cfg>_ecs` Doppler `DATABASE_URL` at it, set the image back, and apply
  (README, "Taking the service down for maintenance"). `api-analytics` must go
  back to its pre-#10919 version at the same time.

## Local development

After pulling #10919, `pnpm services:up` recreates ClickHouse (24.12) and
Plausible (v3.2.2), which migrates the existing local `plausible_db`. Then run
`pnpm setup:local` once more. It is idempotent, and it gives the seeded user
(`admin@example.com`) the team that `siteCreate` needs. ClickHouse 24.12 should
start on the existing 23.3 data volume. That jump skips several LTS releases and
was not tried here. If it fails, remove the `event-data` volume: it holds only
local analytics events.
