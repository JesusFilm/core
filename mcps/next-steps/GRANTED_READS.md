# Granted journey reads

Implements #10573 under PRD #10157. This document covers `journeys_list` and `journey_read`. Reads support ordinary draft and published journeys under both current Admin rights and the connection's selected resources. The shared relay also supports the [saved Typography edit and operation lookup](SAVED_EDITS.md) from #10553. Source discovery, media and undo/redo use the implemented owning handlers. See [local Media setup](LOCAL_MEDIA.md) for participant configuration and availability checks.

Normal local startup and endpoint bindings are specified in [the API Users cutover workflow](LOCAL_AUTHORIZATION.md). The standalone wrapper remains an explicit rollback route.

## Service configuration

Keep each service's environment separate. Supply secrets at runtime. The MCP launcher admits its `MCP_*` settings and `GOOGLE_APPLICATION_JSON` for trusted actor targeting. Database and issuer signing credentials stay outside MCP.

| Process        | Settings                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| api-users      | Embedded authority enabled, separate restricted Users authorization credential and private service origin, plus `AUTH_EXCHANGE_CLIENT_SECRET`, `AUTH_READ_OWNER_SECRET`, `AUTH_READ_GATEWAY_AUDIENCE`, `AUTH_PERMISSION_JOURNEYS_SECRET`, `AUTH_PERMISSION_USERS_SECRET` |
| mcp-next-steps | `MCP_AUTH_MODE=granted-reads`, `MCP_PUBLIC_URL`, `MCP_ISSUER_URL`, `MCP_AUTHORITY_URL`, `MCP_GATEWAY_URL`, `MCP_EXCHANGE_CLIENT_SECRET`                                                                                                                                  |
| api-gateway    | `MCP_READS_ENABLED=true`, `MCP_READ_ISSUER`, `MCP_READ_GATEWAY_AUDIENCE`, `MCP_READ_ENVIRONMENT`, `MCP_READ_PUBLIC_KEY`, `MCP_READ_OWNER_URL`, `GATEWAY_MCP_INTERNAL_SECRET`                                                                                             |
| api-journeys   | The same public issuer/audience/environment/key and enable setting, plus `MCP_READ_AUTHORITY_URL`, `JOURNEYS_MCP_INTERNAL_SECRET`, `JOURNEYS_MCP_AUTHORITY_SECRET`, `MCP_PERMISSION_AUTHORITY_SECRET`, existing `JOURNEYS_ADMIN_URL`                                     |

`AUTH_READ_GATEWAY_AUDIENCE` is a distinct internal audience, for example `http://127.0.0.1:4000/mcp/reads`. It must equal both APIs' `MCP_READ_GATEWAY_AUDIENCE`; the external OAuth resource remains `AUTH_AUDIENCE`, matching `MCP_PUBLIC_URL`. `MCP_READ_PUBLIC_KEY` is the public RSA JWK corresponding to the issuer's RSA signing key. Never provide private signing material to MCP, gateway or Journeys. Owner and authority URLs are respectively the exact `/mcp/reads` endpoint and the private Users origin. The public issuer remains the token identity and browser discovery origin. Outside loopback, use HTTPS and private service networking.

The shared contract has an explicit Node ES-module scope inside Yoga. Its module-only `package.json` is excluded from pnpm workspace and Nx project inference; its code remains part of the Yoga library and caller checks.

Configure the users retirement participant and distinct permission-change credentials described in [PERMISSIONS.md](../../apis/api-users/authorization/PERMISSIONS.md) before enabling reads. These are required in addition to the read credentials.

Use three different read service credentials. The exchange secret matches MCP's exchange secret. The owner secret matches `JOURNEYS_MCP_AUTHORITY_SECRET`. The gateway internal secret matches `JOURNEYS_MCP_INTERNAL_SECRET`. None is a Firebase/interop credential. Apply the generated additive Users authorization migration and the [scoped role/grant verification](../../libs/prisma/users/AUTHORIZATION.md) before starting the embedded issuer. The issuer rejects incomplete configurations and database roles missing `ReadPermit` permissions.

The external token is opaque, issued through the existing OAuth consent/PKCE flow. Exchange validates that token's subject, client, resource audience, scope and current durable grant, then issues a separate signed credential lasting at most 60 seconds. That credential binds the exact typed request, user, connection/version, resources, mode, environment and gateway audience. MCP cannot select another user. Gateway verifies the credential and signs the internal request body. The owning service verifies both signatures. These credentials cannot execute arbitrary GraphQL, federation entities, batches, mutations or public fallback paths. Analytics retains its existing Bearer authentication.

## Acceptance and output

Authoring capability projection uses contract version `1`. MCP retains the original
owner payload fingerprint. Its authenticated output request carries that `dataHash`,
the exact projected wire response's `outputHash`, and the versioned
`capabilityProjection` descriptor. Gateway signs this complete request. The owner
re-reads current authorized data and compares the original fingerprint before
accepting the exact output hash. Projection only filters command alternatives,
history eligibility and capability metadata; it never changes or grants access to
journey content. A permission reduction before output still denies release.
Missing authoring configuration projects an empty feature set. No flag state or
targeting identity is exposed. See [authoring configuration](README.md#authoring-flags).

If the initial history read or its output check fails, MCP can refresh once
within the remaining request deadline. The authenticated internal
`withholdHistoryMedia: true` option makes Journeys withhold next restores that
need Media inspection in both passes, without calling Media or capturing its
unrelated gate. Clears and source-independent actions retain their normal
eligibility checks. For an output failure, MCP first verifies that the buffered
structured result matches its original projection. MCP obtains a fresh owner
page and current capabilities, then authorizes the replacement using its own
full owner hash and exact wire hash.
A failed refresh or its output check releases nothing. An initial-read retry
also consumes the single refresh, so a later output failure cannot retry again.
The option is accepted only for history reads and output checks, never for a
write or public tool input.
Gateway and Journeys must support this option before MCP uses the refresh path.
Older participants reject it, so output remains denied rather than releasing a
stale page during rollout or rollback. This does not change execution permission
or feature requirements for any restore.

Filtered command lists always remain on journey pages. The optional actor feature
summary is omitted when it would push an otherwise full authorized page over the
512 KiB limit; content is preserved. Refresh discovery or a smaller settings page
for that summary.

The owner resolves resource teams, captures stable account/connection/journey/team and user-membership gate generations, then locks journeys in ascending ID order. It reads authoritative ACLs, lifecycle state, accepted terms and the shared revision in a repeatable-read transaction. The coordinator locks gate IDs in lexical order, then the connection, then the permit. It checks current Firebase eligibility before that transaction and checks matching generations, grant/version/resources/mode and authoritative `clock_timestamp()` after lock waits. No coordinator transaction waits for an owner or external service.

Each accepted bounded read has a durable `ReadPermit`, including its real owner or MCP executor boot UUID. MCP logs its boot UUID at startup; deployment/recovery must preserve the mapping needed for positive process fencing. The owner acknowledges settlement only after its read transaction succeeds. A lost response leaves an unresolved permit. There is no lease, timeout or absent-receipt rule that declares an accepted executor stopped. These reads change no owning content/history/effect state; mutation receipts remain with the write participant. Before MCP releases its bounded response, the owner repeats the current checks and verifies that a fresh authorized page has the buffered data's hash. The output permit additionally binds the exact response hash and MCP boot UUID. MCP acknowledges only once its socket closes, after the guarded sender can no longer release more bytes, including when acceptance returns after the close. A bounded action accepted before expiry may settle later; every later output acceptance must still be current.

Connection withdrawal and coordinated account/ACL changes remain owned by #10575 and #10550. Those participants must close the named gates, advance generations, and include accepted read/output permits in Pending until they settle or their executor is positively fenced. Accepted permits are never removed by timed cleanup. Unaccepted preparations expire after a day; settled permits and security audits expire after 90 days. This slice does not implement connection-management or recovery UI. Direct SQL/Firebase Console changes cannot provide the coordinated Pending/Complete guarantee; subsequent current checks deny observed loss of authority.

Every successful read page and expected tool-error result includes `contractVersion: "1"` in `structuredContent`, independently of the MCP transport version. The owning service includes this field before applying the 512 KiB structured-result bound and computing the data hash checked at output acceptance. MCP rejects missing or unsupported result versions from the owner.

Invalid tool arguments return the same versioned `VALIDATION_FAILED` envelope with the tool's fixed JSON Schema in `fieldRules`. Rejected values and unknown field names are never echoed, and no read is admitted. Malformed MCP messages and unknown tools or methods remain protocol errors on both supported profiles.

Read pages contain at most 100 content objects, explicit Step selection caps at 20, list limits default to 20 and cap at 50, query text caps at 200 characters, and structured results cap at 512 KiB. Signed cursors bind user, connection/version, filters, resource and shared revision. Changed revisions return `REVISION_CONFLICT`. Foreign block references are cleared; unrelated memberships, analytics tokens, source credentials and form destinations are omitted. Settings include the current Host's display fields without exposing a Host mutation. Omitted/unmodeled fields have preservation warnings. Ready image/video URLs keep their existing public delivery behavior. No asset creation or cleanup occurs.

## Local verification

Follow [TESTING.md](TESTING.md) for unit checks. The former full-path coverage runner and Playwright cases were removed under #10799. Manual authorization and editor Preview checks remain required.

Use three distinct approved synthetic identities: a Manager, a journey-only Editor and a stranger. Prepare a never-published ordinary draft and website draft with poll branches, media, forms and external actions. Use an issue-specific local Journeys database and the compatible Admin, gateway, Users, identity and viewer configuration. The existing loopback-only seeding command is available for this manual check:

```sh
PRIVATE_PREVIEW_TEST_POSTGRES_URL=postgresql://postgres:postgres@localhost:5432/postgres \
PRIVATE_PREVIEW_MANAGER_UID=<manager-firebase-uid> \
PRIVATE_PREVIEW_EDITOR_UID=<editor-firebase-uid> \
PRIVATE_PREVIEW_STRANGER_UID=<stranger-firebase-uid> \
  pnpm exec tsx apis/api-journeys/test/seedPrivatePreview.ts
```

Record its printed database and journey IDs. Manually play saved branches, verify form/external-effect and visitor/analytics suppression, warm page and serialized data as the Manager, and confirm Editor/stranger restrictions including website routes. Publish through normal Admin with Manage rights; confirm Editor denial and subsequent public playback. Confirm MCP edits to published journeys preserve publication state and that undo/redo and media attachment retain their current permission checks. Check archive, trash and restore for never-published drafts. Retain media-player and identity observations. Dispose only the synthetic fixture database when its services are stopped. Missing local identity/browser setup leaves these checks pending; later staged and real-client qualification remain separate.

## Review in Admin and human publication

Journey reads and saved-operation receipts return `adminLink`, the ordinary
`/journeys/<id>` editor link. Share it when an author needs to review an edit.
The author opens Preview from the editor to play the current saved content.
MCP does not create version-specific playback links or route checklists.
Opening Admin checks the human's current session and rights independently of
the connection grant.

Admin serves `/journeys/<id>/preview` through request-time authentication and
an uncached owning-service check. Page props contain no journey or Apollo cache.
The client fetches current saved content with `no-cache`; denied reads cannot
hydrate warmed content. Legacy `/api/preview?slug=...` locators resolve current
Admin access and redirect to this private route. There is no public-viewer fallback.
Playback uses the shared Conductor or website shell in `preview` mode. Branches,
forms, media and the existing Host render; visitor events, analytics, submissions,
chat and external actions are disabled. Known public media files stay public.
Publish is offered in the ordinary editor only after a current Manage check.
The ordinary publication mutation independently enforces that right and uses the
existing permission coordinator and shared database publication/revision fence.
MCP has no Publish operation.

The manual procedure above replaces the removed automated browser and full-path runners. Observe the real owning read and output-release boundaries, grant expiry/withdrawal and publication fencing. Record pending checks with their existing owners.
