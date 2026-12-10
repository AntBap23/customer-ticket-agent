# Validation evidence

Validated December 9, 2026, using the existing pinned package-lock dependencies in an isolated temporary copy. Repository-local dependency/file reads stalled on this machine; a fresh `npm ci --ignore-scripts --no-audit --no-fund` in the temporary copy restored normal Miniflare execution. No credentials were copied to that validation directory.

- Worker build: passed with esbuild 0.25.12.
- Existing plus new Node/Miniflare/D1 test suites: **9 tests passed, 0 failed** (Node 24.22.3, Miniflare 4.20260730.0, compatibility date retained from the existing test harness).
- Severity references: **18/18** priorities and named-rule lists matched.
- Schema metadata check: Drizzle reported **no schema changes** after the new snapshot was generated and its migration tag synchronized.
- Both inline interface scripts: Node syntax checks passed.
- Chrome local UI check: performance metrics, answer quality and knowledge workflow rendered against a synthetic ephemeral D1 fixture. No production identity, API key or database was used.

The D1 tests cover first public human response (120 seconds) and first resolution (300 seconds) from deliberately stored fixture timestamps, private-note exclusion, empty-cohort nulls, reopen/handoff events, authored-response counts, reviewed triage disagreements, customer separation, private-field projection, idempotent duplicate sends, expired reservation recovery, competing staff writes, delayed-model conflicts, attempt-token fencing, published reference traces, independent review, stale publication rejection and rollback.

Offline fallback evaluation:

| Dimension | Passed / total |
| --- | --- |
| Reference grounding proxy | 19 / 36 |
| Correctness concept/forbidden-claim proxy | 18 / 36 |
| Refusal proxy | 32 / 36 |
| Escalation decision | 20 / 36 |

These are measured synthetic fallback results, not production KPIs or a live model benchmark. Failures remain visible in `evals/latest-report.json` and the staff Answer quality interface. Literal checks do not prove semantic correctness. Optional live generation/model judging was implemented but not executed; API usage was not incurred.

No deployment, remote migration, production database write, Access policy change or credential change was performed. The new schema must be reviewed and applied only after explicit rollout approval. Knowledge publication needs a second independently allowlisted reviewer.
