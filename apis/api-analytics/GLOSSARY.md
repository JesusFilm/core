# Plausible Provisioning

The measurement-provisioning context (deployable: `api-analytics`). A thin GraphQL federation subgraph sitting **directly on top of [Plausible Analytics](https://plausible.io)' own database** — its Prisma schema is _introspected_ from Plausible, not owned. Its sole job is to provision the Plausible **Sites**, **Goals**, and **Shared Links** that the rest of the platform (chiefly `api-journeys`) reports traffic against. It exposes `siteCreate`, plus `sites`, `sitesDeletePrepare` and `sitesDelete` so a caller can find and remove the Sites it owns; every operation is limited to Sites the calling Plausible User owns.

## Language

### Measurement

**Site**:
A Plausible tracking site — the unit that traffic, goals, and dashboards hang off. Uniquely identified by its `domain`. Every Site created here is put in a Team the caller owns (`sites.team_id`) and given, by default, one Shared Link. A Site with no Team is invisible to Plausible v3: its Stats API answers 401 for it.
_Avoid_: property, project, dashboard, tenant

**domain**:
A Site's unique key. Despite the name it is **not a web URL** — for platform-created sites it is a synthetic identifier (`api-journeys-journey-<id>`, `api-journeys-team-<id>`, `api-journeys-template-<id>`). It is the string events are reported against, and the natural key `siteCreate` de-duplicates on.
_Avoid_: url, hostname, website, address

**Orphaned Site**:
A platform-created Site whose journey, team or template no longer exists, because the row was hard-deleted (the e2e and anonymous journey cleanups, a user deletion). Plausible loads every Site into memory at boot, so orphans are not harmless clutter. `api-journeys`' `plausibleSiteCleanup` worker finds them nightly with `sites`, clears their goals with `sitesDeletePrepare` and removes them with `sitesDelete`; the Site's shared links and memberships cascade with it, and its ClickHouse events stay behind unreferenced.
_Avoid_: stale site, dead site, leaked site

**Goal**:
A Plausible conversion goal attached to a Site — a named custom event (`eventName`) to be counted. Supplied as a list at creation; back-fillable across all sites via the `sites-add-goals` script. Its `display_name` (required since Plausible v2.1.2, unique per Site) is set to the event name, as Plausible's own goals default to.
_Avoid_: conversion, event, metric, target

**Shared Link**:
An unguessable public link (`slug`) that exposes a Site's dashboard without authentication — the mechanism by which journeys surfaces analytics to users who have no Plausible account. Created named `api-analytics`; suppressed per-site with `disableSharedLinks`.
_Avoid_: public link, embed link, dashboard link, share URL

**Team**:
Since Plausible v3, the owner of Sites (`teams`). A Plausible User owns a Site by holding the `owner` role in its Team. Plausible's v3 upgrade gave every user that owned Sites a personal Team (named "My Personal Sites") and moved their Sites into it. This context reads Teams and never creates one: `siteCreate` uses the API Key's own Team, or for a key made before v3 the caller's first owned Team.
_Avoid_: organisation, workspace, account, journeys Team (a different thing in another context)

**Membership**:
A Plausible User's role in a Team (`team_memberships`): `owner`, `admin`, `editor`, `viewer`, `billing` or `guest`. A guest's access is to particular Sites only. A Site's `memberships` field lists its Team's non-guest members. The per-site `site_memberships` table from before v3 is still in the database, but neither Plausible nor this context reads or writes it.
_Avoid_: access, permission, collaborator, seat

### Identity

**Plausible User**:
The identity this context authenticates — a row in **Plausible's own `users` table**. It is _not_ an `api-users` / Firebase user; it is a separate identity space local to the Plausible database and must never be joined to a Firebase UID.
_Avoid_: user (unqualified), account, Firebase user, currentUser (that is only the context field)

**API Key**:
The only credential. A Bearer token resolved to a Plausible User by looking up its 6-character prefix, then confirming a SHA-256 hash computed with Plausible's own algorithm and `PLAUSIBLE_SECRET_KEY_BASE`. There is no other sign-in. Keys made in Plausible v3 are scoped to a Team (`api_keys.team_id`) and reach only that Team's Sites; keys made before v3, like the one `api-journeys` uses, have no Team.
_Avoid_: token, secret, bearer token, session

**isAuthenticated / isAnonymous**:
The two auth scopes, both derived from the resolved Plausible User: _authenticated_ = a user row **with** an email; _anonymous_ = a user row with a **null** email. Note this is a different notion of "anonymous" from the Users context's Anonymous User.
_Avoid_: loggedIn, guest

> **Two traps worth stating plainly.**
>
> 1. **`users` here is Plausible's table, not the Users context.** The `currentUser` on every request is a _Plausible_ identity keyed by an API key — a distinct identity space. Never conflate it with a Firebase UID or an `api-users` User.
> 2. **This context owns none of its schema.** The tables (`sites`, `goals`, `shared_links`, `teams`, `team_memberships`, `api_keys`, `users`, …) are Plausible's, pulled in with `nx prisma-introspect prisma-analytics` — there are **no migrations here**. A Plausible upgrade can therefore break this context without any change to its code: read Plausible's migrations before bumping it (`infrastructure/modules/plausible/UPGRADE-v3.md` is the worked example). Numeric Plausible ids (`BigInt`) are surfaced to the graph as `String`.
