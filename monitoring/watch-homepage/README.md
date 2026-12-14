# Public Watch homepage reachability

This standalone Checkly project stages one scheduled, **muted** Multistep API check. Its only starting URL is `https://www.jesusfilm.org/watch`. The project owns zero alert channels. The main Checkly project's discovery patterns skip these files.

The check follows up to five HTTPS redirects among the public Watch homepage aliases on `www.jesusfilm.org` and `jesusfilm.org`. It allows a trailing slash and a query string. It inspects the terminal response with scripts and subresource loading disabled. A transport failure, HTTP 5xx, a broken redirect chain, or the known English full-page error shell on HTTP 200 produces `WATCH_HOME_UNUSABLE`. A quote in a working page, translations in a script, editorial text, card order, selectors, playback and child links produce no such result. The check measures server-delivered HTML. Client-only failures after hydration are outside its coverage.

A 4xx, an empty or non-HTML terminal response, or an unclassified request error produces `WATCH_PROBE_INDETERMINATE`. A provider runner error can have its own message. Checkly can mark all of these runs failed. Treating every failed run as a homepage outage would misroute them.

## Silent stage

- One poll per minute with a ten-second request budget across the redirect chain. One retry after ten seconds. One scheduled run and its retry contribute at most one failed run. The configured runner is US East. There is no location percentage or corroboration rule.
- Five minutes of observed failure is the candidate time-based escalation. Reminders are disabled. Outage onset can precede the first sample by about a poll interval. Retries, the next qualifying result, queuing and notification dispatch add delay. Measure these separately in a sandbox. Five minutes is a candidate, pending a read of the effective Public Journeys policy. [Checkly settings and inheritance](https://www.checklyhq.com/docs/communicate/alerts/configuration/)
- Multistep runtime `2025.04` includes `jsdom@26.1.0`. A direct healthy response costs one API request per poll, about 43,200 in 30 days. Retries and redirects add requests. [Runtime specification](https://www.checklyhq.com/docs/platform/runtimes/runtime-specification/)

## Verify

Run `node --test verify.cjs verify-policy.cjs` in this directory with the repository's Checkly and Jiti packages installed. For an isolated copy of the runtime HTML parser:

```sh
fixture_deps=$(mktemp -d)
npm install --prefix "$fixture_deps" --ignore-scripts --no-audit --no-fund jsdom@26.1.0
NODE_PATH="$fixture_deps/node_modules" node --test verify.cjs verify-policy.cjs
```

The HTTP fixture substitutes the transport in the exact check script. The policy fixture synthesizes the actual SDK payload and tests the expected 4:59 recovery, 5:00 qualification, repeat failure and recovery against a virtual clock. It does not run the hosted scheduler. An optional `WATCH_HEALTHY_SNAPSHOT` path exercises a previously saved healthy HTML response.

## Operator rollout

1. Inspect the tenant for an existing homepage-only equivalent by URL, logical ID, script and subscriber list. If one exists, reconcile it with this project before creating a second monitor. Select this directory's config and preview the dedicated project. Expect exactly one muted check and zero other resource changes. Read back the physical check ID, schedule, policy, script, mute state and all effective subscriptions after an approved silent deployment.
2. In a sandbox with a private fixture and a recording-only receiver, measure failure onset, first failed scheduled result, retry result, threshold event, delivery and recovery independently. Exercise recovery at 4:59, continued failure through 5:00, repeated delivery, and recovery of the same alert. Include provider failure followed by genuine failure and the reverse. Confirm an inconclusive run cannot age into a page or suppress the next genuine episode. Mute protects production but cannot prove dispatch. Manual test sessions cannot prove scheduled thresholds. [Checkly alert transitions](https://www.checklyhq.com/docs/communicate/alerts/overview/)
3. Prepare a dedicated incident.io source and route restricted to the new physical check ID. Confirm the receiver exposes the actual failure message and check identity from a captured sandbox payload. Allow only qualifying failures marked `WATCH_HOME_UNUSABLE` to open a single Engineering Primary escalation. Verify handling of the indeterminate sequences above. Accept recovery using the same source/check key without opening a second escalation. Keep warning, degradation, reminder, unrelated incident creation and status-page actions disabled. Inspect inherited and catch-all routes for duplicate delivery. Use Checkly Failure and Recovery on this check alone. Keep live activation pending operator review of that evidence. [Checkly incident.io channel](https://www.checklyhq.com/docs/integrations/incident-management/incidentio/) · [incident.io deduplication](https://docs.incident.io/alerts/deduplication)
4. Roll back by muting this check and disabling its dedicated route, then detaching its dedicated subscription. Keep the silent check for diagnosis. Changes to shared escalation paths, existing checks or Slack subscriptions are unnecessary.
