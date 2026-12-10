# Operations measurement and rollout

## Metric contract

`GET /api/operations?from=<ISO instant>&until=<ISO instant>` is staff-only. It accepts an inclusive start, exclusive end and a maximum 366-day interval. Defaults to the last 30 days. All aggregates use one D1 read batch for a consistent snapshot and do not inherit the queue UI's 200-ticket limit.

| KPI | Stored evidence and denominator |
| --- | --- |
| Ticket volume | All tickets with `created_at` in the window |
| Priority distribution | Current P1–P4 priority of tickets created in the window |
| Time to first human response | First non-internal `support` message at/after ticket creation, minus creation; mean and observed sample size, unanswered count |
| Time to first resolution | First structured `ticket_resolved` event at/after creation, minus creation; mean and observed sample size |
| Reopened tickets | Distinct cohort tickets with `ticket_reopened`; repeat event count also reported |
| Human handoff frequency | Distinct cohort tickets with `handoff_requested` / ticket volume; repeat event count also reported |
| Triage disagreement | `triage_reviewed` events whose deterministic recommendation differs from the staff reference; review denominator included |
| AI / fallback / staff responses | Explicit message authorship; public staff messages only; selected by message timestamp, including conversations without tickets |
| Model outcomes | Stored `answer_runs` outcome counts selected by run timestamp |

Durations are elapsed time, not business hours. Unobserved duration means are `null`, never zero. A reopened ticket's first resolution still counts in first-resolution duration; current resolved count is separate. Ticket cohort lifecycle observations extend through query time, so a cohort can mature after its creation window closes. No response/resolution promise is derived from the mean.

Legacy free-text events remain `legacy`. Historical resolution, reopen or handoff events are not invented. Existing public support-message timestamps may establish first human response; legacy assistant authorship is unclassified rather than guessed. Staff-preview tickets currently share the system of record and count if selected; filter production/test data operationally before interpreting business performance.

## Development measurements

The regression suite inserts known timestamps into an **isolated Miniflare D1 database**. It verifies a fixture with first public human response at 120 seconds and first resolution at 300 seconds, one reopened ticket, two handoff-request events and one triage disagreement. An earlier private note is explicitly excluded. Empty windows yield no-observation/null durations. These are test fixture results, not real customer performance. The test suite also checks customer isolation, private-field projection, duplicate requests, orphan lease recovery, competing staff writes, source trace persistence, independent knowledge review, stale publication rejection and rollback.

## Local review

```sh
npm ci
npm run build
npm test
npm run eval
```

Tests create ephemeral Miniflare databases and apply every migration in order. They mock Access keys and provider requests; no production database or OpenAI credits are used. Miniflare needs local loopback networking for its runtime. `npm run dev` is a separate existing local preview that can use the configured local key; it is not the mocked test command.

## Production approval boundary

The implementation phase made no production changes. The subsequent explicitly authorized deployment is recorded in [production release status](production-release.md). `drizzle/0002_support_operations.sql` is an additive migration (applied in the authorized production release) and seeds the existing reference snapshot. Keep previous migration files immutable.

Before an approved rollout, review the additive migration and backup/restore plan, configure two independent allowlisted staff identities for knowledge review, validate the current reference sources, apply only unapplied migrations to a staging database, run staged Access/bridge/ownership smoke tests, then request explicit approval for production migration and deployment. Deploying the new Worker without its new schema fails closed; coordinate schema-first additive migration before Worker activation. Rolling code back leaves the additive schema/evidence intact. Knowledge rollback changes only the active reference snapshot; it does not delete historical records or revert schema.

No scheduler, notification service or email delivery was added. Existing widgets poll while open. Failed provider calls save guided intake and request staff review instead of claiming someone has been notified. Assignment/queue visibility is operational ownership, not evidence a person has read a message.
