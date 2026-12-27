# MCP file upload capacity

MCP image and video files share two active slots per person. The existing
`McpMediaUser` row lock serializes admission across connections and Media
replicas. Current authorization and exact replay precede capacity checks. A
fresh allocation and its ordinary asset commit in the same transaction. Editor
uploads bypass this admission path. Generation retains its independent quota.

`McpMediaAllocation` owns the claim after ordinary asset deletion. The five
nullable lifecycle fields add provider upload identity, Mux asset identity,
terminal evidence, observation time and the next observation time. A terminal
value records the confirming provider response, such as `mux_upload:timed_out`
or `mux_asset:ready`. Neither cleanup nor replay clears these fields.

The existing Media background callback observes at most ten due allocations per
invocation. Each observation claims a five-minute scheduling lease under the
user lock, calls the provider outside the transaction, then reacquires the user
lock and checks the reservation identity, provider identities and lease before
writing evidence. SDK reads have no retries and a ten-second timeout. A Mux
observation can make two reads. A local invocation cannot overlap itself;
replicas use the durable lease. Unknown results retry after one minute. A crash
leaves the lease recoverable after five minutes. These intervals schedule work;
they never establish termination or change provider upload lifetimes.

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
Ordinary editor records with no MCP binding do not count. An existing exact
retry can adopt a legacy claim even at capacity. Unknown legacy work may leave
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

Real Cloudflare/Mux qualification, assembled service authorization, browser and
Claude/ChatGPT checks remain with the Round 2 coordinator under #11248 and the
promotion checklist in #11177.
