# Published MCP delivery

Published edits, undo and redo are live saved changes. They preserve publication
state. Their receipt, history and `public_revalidation` effect commit in one
Journeys transaction. The effect stores the committed revision and the union of
trusted public page paths before and after the edit. Draft saves and no-ops do
not create public invalidation work. No new public API cache is introduced.

The existing MCP reconciliation timer dispatches pending effects at startup and
every minute to the existing `api-journeys-revalidate` BullMQ queue. Each job has
five attempts with exponential backoff starting at one second. Redis loss and
lost dispatch acknowledgments recover from the database and deterministic job
identity. Every path must return a successful authenticated Next.js revalidation
response before delivery is recorded. Duplicate jobs cannot repeat the edit.
Social scraping and existing Admin/Campaign jobs keep their independent behavior.

Paths cover root and applicable team domains, main, embed and Step pages with
both stored Step slug and ID. Step paths are purged even outside website mode to
clear cached redirects when website presentation changes. Collection domains
follow the current viewer query, which resolves journeys by the collection's
owning team. Campaign Domains and foreign team domains are excluded. No job may
supply an outbound URL or a preview path. The configured viewer origin and its
existing revalidation credential are the only delivery destination.

A receipt's `publicDelivery` is an immutable snapshot at commit. `status:
committed` means saved, while `publicDelivery.state: pending` means delivery had
not been acknowledged at that point. Exact replay and operation recovery return
the same saved receipt. This snapshot never claims current cache freshness.
Do not repeat the content operation to refresh a page. Write handshake version 2
is required across MCP, gateway and owner; version 1 is rejected before effects.

## Operator recovery

Use the owning environment's normal restricted database and Redis configuration.
The receipt supplies the intent ID. These commands print only the intent ID,
saved revision, delivery status and acknowledgment time, without content, paths
or credentials:

```sh
pnpm exec tsx --tsconfig apis/api-journeys/tsconfig.app.json -r tsconfig-paths/register apis/api-journeys/src/workers/revalidate/publicDeliveryCli.ts status <intent-id>
pnpm exec tsx --tsconfig apis/api-journeys/tsconfig.app.json -r tsconfig-paths/register apis/api-journeys/src/workers/revalidate/publicDeliveryCli.ts retry <intent-id>
```

`pending` includes work awaiting dispatch or bounded worker retry. `failed`
retains an unresolved intent after exhaustion. Investigate the viewer's health,
revalidation credential, environment and Redis availability before retrying.
`retry` accepts only a failed intent and removes only its exhausted queue job,
then returns that intent to dispatch. It cannot repeat content/history or remove
an active job. `delivered` means every internal Next page regeneration was
acknowledged. Deployed CDN and client freshness still require release checks.

Delivery does not require current agent consent, the AI setting or private
preview access. A later disable denies new protected work/output while an
already committed public save continues to delivery. Failed/pending intents are
retained during connection cleanup. Recovery is an operator action, unavailable
to agent tools.
