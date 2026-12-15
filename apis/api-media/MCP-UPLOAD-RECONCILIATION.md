# Historical direct upload reconciliation, issue #10863

#10957 replaces this file-job implementation with the ordinary Admin GraphQL
flow. The implementation, commands and recovery instructions below describe the
retired preview only. There is no staging backlog to recover. Start local file
uploads afresh and use [the current upload contract](README.mcp-image-upload.md).
Generation acceptance remains in place.

This carries forward patch `7c47aed617ca9ed9da423dcb2dfbaf5db9046008`
from superseded PR #10865 onto feature base
`3e52fe113ad4dd4abb55e92188d9843929ffa9fd`.

## Evidence and diagnosis

The original hatsu observation at `fb257bf96b31` is historical evidence from
#10863. Both starts admitted a job, returned `reconciling`, and replayed the same
job IDs. No bytes were transferred. PR #10865 records a read-only lookup that
found the original Mux allocation, with matching passthrough and a Mux-domain
upload URL. This VM has not repeated that lookup or run the corrected preview.

Mux allocation persisted its upload ID before validating the capability URL.
The old validator accepted only `storage.googleapis.com`; a Mux-domain URL threw
after the provider effect. The execution stayed uncertain, and the old status
adapter could observe allocation without returning its capability. These are
two local causes of the recorded Mux symptom. Mux's
[domain-change notice](https://www.mux.com/docs/changelog/direct-upload-domain-change)
confirms that direct-upload URLs can use Mux subdomains.

Cloudflare's original response is unavailable, so its exact failure remains
unconfirmed. The old code supplied a bare UUID as a custom ID. The
[Cloudflare direct-upload contract](https://developers.cloudflare.com/api/resources/images/subresources/v2/subresources/direct_uploads/methods/create/)
explicitly excludes UUID custom IDs. New image jobs use a durable `mcp-` prefix.
An explicit structured refusal now settles as failure; a lost, contradictory,
unreadable, conflict or server-error response remains uncertain. There is no
observed evidence that both providers share one root cause.

## Controlled branch verification, 3 December 2026

All database, authority, clock and provider participants in these unit cases are
controlled. No real consent, database transaction, provider allocation, byte
transfer or attachment is proved by them.

With the original patch's regression tests applied to the unchanged feature
base, this command returned 6 failed and 34 passed tests in 3.40 seconds:

```sh
pnpm exec vitest run --config apis/api-media/vitest.unit.config.mts \
  apis/api-media/src/lib/mcpImageUploadAdapters.spec.ts \
  apis/api-media/src/lib/mcpMediaJobs.spec.ts \
  apis/api-media/src/lib/mcpVideoProvider.spec.ts --coverage=false
```

After the patch and expanded security coverage,
`pnpm exec nx run api-media:test-unit` passed all 202 tests in 11 files, with
zero failed, skipped or todo tests. The generated JSON report is
`coverage/unit-results/api-media/tests.json`.

| Boundary                              | Controlled observation                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Admission and authorization           | Exact replay retains the job; denied final acceptance sends nothing.                                                                                                                      |
| Cloudflare allocation                 | New stable custom ID is non-UUID; matching allocation returns bounded instructions.                                                                                                       |
| Cloudflare refusal                    | Structured HTTP 400, 401, 403 and 422 refusals become inactive failed jobs, with no upload output and no repeat send.                                                                     |
| Cloudflare ambiguity                  | Timeouts, conflicts, rate limiting, server failures and contradictory envelopes retain uncertainty. Diagnostics contain only event, HTTP status, numeric codes and outcome.               |
| Mux allocation                        | HTTPS Mux subdomains and the legacy Google Storage host pass; lookalikes, credentials, non-HTTPS, custom ports and fragments fail.                                                        |
| Mux receipt and recovery              | Lost response leaves `reconciling`. Authenticated lookup checks upload ID and job passthrough. Missing upload ID is recovered by matching passthrough. GET recovery never allocates.      |
| Capability persistence and projection | Before the transfer deadline, the same job becomes `provider_allocated`; library ownership is preserved and transfer completion remains absent. Current output authorization is required. |
| Expiry and cancellation               | No recovered URL is persisted or projected after expiry or cancellation. Capacity remains reserved pending provider resolution.                                                           |

## Operator recovery and configuration

Keep the original jobs, provider identities, receipts and idempotency keys.
Never clear a receipt or send a second allocation as recovery.

For Mux, use same-job status or resume on the corrected compatible preview.
A waiting allocation with matching identity can recover its original capability
only before the existing transfer deadline and under current authorized output.
If the old allocation has timed out, provider confirmation settles it as
cancelled; an expired capability cannot be revived. A missing or mismatched
allocation remains uncertain and requires investigation, not another POST.

For the old Cloudflare job, inspect authenticated provider status for its
original identity. Confirmed upload can settle ready. Absence alone cannot prove
that allocation failed, so it must remain uncertain. Do not rewrite that job's
identity or relabel its missing original response as a definite refusal. New
structured refusals terminate clearly; the redacted
`mcp_image_allocation_failed` event distinguishes refusal from unknown outcome.

Use the existing approved provider accounts. API Media needs the configured
Cloudflare account and Images token, Mux UGC token pair, compatible authority
trust and secrets, Media and Journeys databases, and the Admin origin. Enable
`MCP_MEDIA_ENABLED`, `MCP_IMAGE_UPLOADS_ENABLED` and `MCP_VIDEO_UPLOADS_ENABLED`
on the compatible isolated preview. Configured capability discovery proves
configuration and participant reachability, not provider allocation success.
Inspect per-job state and redacted allocation diagnostics for actual outcomes.

## Deferred feature checks

This VM has no configured hatsu SSH access or connected browser. Siyang must
provide the existing isolated preview and browser consent for the synthetic
AI-enabled journey. No deployment, service restart or provider call ran here.

- [ ] Record the corrected candidate and compatible participant revisions.
- [ ] Approve View and edit for the synthetic journey in the normal browser.
- [ ] Generate synthetic PNG and four-second H.264 MP4 fixtures. Record MIME,
      size and SHA-256, and start each once with a distinct idempotency key.
- [ ] Record a redacted real trace through authorized admission, provider
      allocation, receipt settlement and capability projection for each provider.
- [ ] Transfer bytes directly through the issued capabilities, observe
      provider-confirmed readiness, and attach each through a separate MCP save.
- [ ] Replay uncertain starts and verify the same job without another allocation.
- [ ] Observe the original Mux job through authenticated same-job status. Record
      recovery only if still before expiry; otherwise record confirmed timeout
      or the specific remaining uncertainty. Do not claim an expired URL works.

Evidence must omit signed URLs, credentials, authorization headers and provider
bodies. Record only state, timestamps, redacted identities, numeric diagnostic
codes and pass/fail/pending outcomes. Controlled unit results do not clear these
live checks or prove Firebase consent, cross-service fencing or save behavior.
