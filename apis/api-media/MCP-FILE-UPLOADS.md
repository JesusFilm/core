# MCP file upload capacity

MCP image and video files share two active slots per person. The existing
`McpMediaUser` row lock serializes admission across connections and Media
replicas. Current authorization and exact replay precede capacity checks. A
fresh allocation and its ordinary asset commit in the same transaction. Editor
uploads bypass this admission path. Generation retains its independent quota.

`McpMediaAllocation` owns the claim after ordinary asset deletion. The five
nullable lifecycle fields add provider upload identity, Mux asset identity,
terminal evidence, observation time and the next observation time. The same
nullable fields on the existing `McpMediaLegacyUpload` table retain evidence
for uploads whose original idempotency key was never recorded. Provider
outcomes include `mux_upload:timed_out` and `mux_asset:ready`. Neither cleanup
nor replay clears these fields.

Each fresh allocation and ordinary asset also commit an `upload_reserved`
receipt in the existing executor journal. The receipt retains the original
claim before authority preparation or executor creation. The provider callback
must win the `upload_reserved` to `upload_dispatched` compare-and-set before
sending. Recovery can fence a reservation after two minutes by changing it to
`upload_abandoned`. A delayed original callback then cannot send. This receipt
has no authority permit to settle.

`executor:undispatched` records a positive fence before the provider callback
can run. The live caller records this outcome when its callback was never
entered. Both an abandoned reservation and a fenced prepared executor retain
the original claim and an explicit undispatched flag, so recovery can retry
the evidence write. Fencing a sending executor does not establish that no
provider work began. Such work still needs provider evidence, including when
the process stops after the dispatch transition but before a response. Every
claim remains spent and cannot dispatch again.

Image completion and Mux status retain authenticated provider confirmations
under the same user lock before ordinary completion writes, playable checks
or cleanup. Output still requires current authority. A later missing provider
record cannot erase an already retained confirmation.

Owner deletion of an MCP-bound Cloudflare image reads authenticated readiness
before deleting the provider image. A ready response is committed through the
independent Media client under the upload owner's lock and binding checks before
cleanup starts, so an ordinary deletion rollback cannot erase it. Provider reads
stay outside that lock. Drafts and missing images supply no terminal evidence;
deleting them does not release their retained upload claims. Ordinary editor
images do not use this readiness path.

The existing Media background callback selects at most ten due identities per
invocation across allocations, MCP-bound ordinary records and legacy tombstones. Each observation claims a five-minute scheduling lease under the
user lock, calls the provider outside the transaction, then reacquires the user
lock and checks the reservation identity, provider identities and lease before
writing evidence. SDK reads have no retries and a ten-second timeout. A Mux
observation can make two reads. A local invocation cannot overlap itself;
replicas use the durable lease. Unknown results retry after one minute. A crash
leaves the lease recoverable after five minutes. These intervals schedule work;
they never establish termination or change provider upload lifetimes.

Selection alternates priority between unscheduled and overdue identities on
successive passes. Each group rotates by source and immutable record identity,
wrapping after its own cursor. A selected identity advances that cursor before
claiming, including when the lock or schedule write fails. Either group can
fill unused batch capacity. Cursors and priority live in the worker instance
and restart from the beginning after process replacement; replica leases remain
durable. Selection still returns at most ten identities per pass.

Cloudflare's authenticated image details response confirms readiness only when
the recorded identity has an uploaded timestamp and is no longer a draft. A
missing image, a draft past its apparent lifetime, a client-reported HTTP 415,
or an unsuccessful details response does not confirm termination. Such claims
remain active. The current Cloudflare details API supplies no definitive expiry
or failure state for those cases, so the worker cannot safely release them from
elapsed time alone. See [Cloudflare direct creator upload](https://developers.cloudflare.com/images/storage/upload-images/direct-creator-upload/).

Mux confirms transfer expiry with `timed_out`, definitive failure with `errored`
or `cancelled`, and processing completion with the original asset's `ready` or
`errored` response. `asset_created` alone still occupies a slot. The discovered
asset identity survives an unsuccessful asset lookup and ordinary record
deletion. See [Mux direct upload status](https://www.mux.com/docs/api-reference/video/direct-uploads/get-direct-upload).

## Legacy records

Null lifecycle fields mean unresolved work, including allocations written by a
previous Media version. They count until reconciled. The worker can use the
original Cloudflare resource identity and adopt the existing ordinary Mux
record's upload ID under the user lock. It never generates a replacement ID.

MCP-bound ordinary records and `McpMediaLegacyUpload` tombstones without an
allocation also count conservatively, deduplicated by kind and resource ID.
Ordinary editor records with no MCP binding do not count. The worker snapshots
an unclaimed ordinary record into its existing legacy tombstone under the user
lock before observation. It retains the original owner, team, binding and
provider IDs without inventing an idempotency key. Confirmed legacy outcomes
stop charging both the ordinary row and its tombstone.

Image deletion also retains an unresolved legacy claim under the upload owner's
lock before removing the ordinary row. This includes deletion by another
authorized publisher, which still skips provider cleanup. Retention commits
through the independent Media client before cleanup, and preserves any existing
claim, evidence and observation schedule. Deletion and the worker's first
snapshot serialize on the same user lock. A missing ordinary row and an
inconclusive provider response leave this claim active until positive evidence
arrives.

An existing exact retry can adopt a legacy claim even at capacity. Adoption
copies the retained provider identities, evidence and observation schedule into
the original connection/key claim. A legacy observation completing during
adoption also records its evidence on the matching allocation under the user
lock. Changed bindings or provider identities cannot receive that observation. Unknown legacy work may leave
a person above the new limit; fresh starts remain denied until enough claims
have provider-confirmed terminal evidence. Drain and disable new MCP starts on old Media binaries before enabling admission
on this version across all replicas. Old binaries ignore the new capacity
evidence. The nullable fields themselves remain compatible with old readers.
No rollout index, backfill that
assumes readiness, or time-based release is required.

## Investigating an unresolved claim

The Media owner can read `McpMediaAllocation` by `connectionId_key`, or list the
person's file allocations by `userId`. Inspect `kind`, `resourceId`,
`uploadProviderId`, `uploadAssetId`, `uploadTerminal`, `uploadObservedAt` and
`uploadNextObservationAt`. Inspect the corresponding ordinary record and legacy
tombstone if present. Use synthetic identifiers in shared reports; do not copy
upload URLs, credentials or private file metadata.

Query Cloudflare image details for the stored custom identity, or Mux upload
and asset details for the stored IDs, in their original account. An unresolved
Mux allocation response may have lost the upload ID. Investigate the original
resource ID in Mux's passthrough/provider records before attaching an identity;
do not issue another direct-upload allocation or use a different key. A missing
ordinary record or HTTP 404 alone leaves the claim unresolved.

Let the normal worker record confirmed outcomes. If the owner recovers a
previously missing provider identity from provider evidence, reconcile that
same claim under its `McpMediaUser` transaction lock, check the unchanged
connection/key, person, kind, resource and payload hash, and fill only the
missing identity. Never overwrite an existing identity or clear terminal
evidence. Record the evidence and owner decision in the investigation. If the
provider cannot establish an outcome, retain the claim and escalate to the
Media owner. Do not delete the allocation to restore capacity.

## Local verification for issue #11257

The isolated unit suites exercise mixed admission, replay, authorization,
provider outcomes, late success, missing ordinary records and replica leases.
Existing generation quota regression cases remain in place. The separate
PostgreSQL observation uses disposable `media_issue_11257` with two Node
processes, separate Prisma clients, production allocation and lifecycle modules,
synthetic people/connections, and controlled provider callbacks. It checks
cross-process admission and reconciliation against a real database; it does
not establish deployed authority, HTTP federation or real-provider behavior.
The fixture and captured output live under `/tmp/phoebe-issue-11257/` for this
runner pass and are not part of the MCP unit inventory.

The PR #11296 review pass adds isolated lifecycle, evidence, completion/status
and executor cases. Admission supplies controlled lifecycle state; lifecycle
cases seed persisted inputs directly and do not run allocation or execution.
The review's disposable PostgreSQL observation applied only the nullable legacy
columns and exercised production admission, lifecycle and evidence functions
with synthetic observations. It verified legacy ordinary/tombstone release,
original identities, exact adoption, cleanup-safe evidence and two positive
undispatched outcomes. Its temporary script and output are in the worktree's
private Git directory, outside the unit inventory. No real provider was called.

Real Cloudflare/Mux qualification, assembled service authorization, browser and
Claude/ChatGPT checks remain with the Round 2 coordinator under #11248 and the
promotion checklist in #11177.

## Local verification for issue #11333

Controlled allocation and executor units cover reservation loss before executor
creation, prepared-executor recovery, delayed original callbacks, competing
dispatch and recovery transitions, retrying an evidence write, original-key
replay, restored capacity and ambiguous provider sends. The reservation journal
write runs in the same source transaction as the ordinary asset and allocation.
No schema or GraphQL contract changes are required.

A disposable PostgreSQL observation in `media_issue_11333_recovery_20261230`
ran production reservation, dispatch and recovery code with controlled team,
authority, provider and executor-liveness responses. It confirmed that two
reservations lost before executor creation release both slots, late callbacks
before and after executor creation cannot send, original keys stay spent,
uncertain sends remain charged and a failed journal insert rolls back the
ordinary asset and allocation. The temporary fixture and output are under
`/tmp/phoebe-issue-11333/`. This observation does not establish deployed authority
or real-provider behavior.

Round 3 assembled restart, real-provider and client qualification remain with
the coordinator under #11332 and the promotion checklist in #11177.

## Local verification for issue #11337

Controlled lifecycle units cover persistent lock and schedule-write failures in
both unscheduled and overdue batches, recovery after those failures stop, and
ten fresh arrivals on each pass alongside an overdue retry. Existing replica
lease cases remain in the passing Media unit inventory.

A disposable PostgreSQL observation in `media_issue_11337_rotation_20261230`
used the production lifecycle and evidence modules, separate Prisma clients,
synthetic allocations and legacy records, injected claim failures and controlled
provider callbacks. It confirmed progress past ten failed claims, overdue
progress during repeated fresh arrivals, the ten-observation budget and no
duplicate observation under a live lease. Fixtures and output are under
`/tmp/phoebe-issue-11337/`. No real provider, deployed authority, browser or
Claude/ChatGPT qualification ran; those checks remain with the Round 3
coordinator under #11332 and #11177.
