# Support operations architecture

The existing Cloudflare Worker and D1 support desk remain the system of record. The Studio's authenticated backend relays customer chat; the independent staff application uses Cloudflare Access. This increment adds operations measurement, a controlled reference workflow and evaluation artifacts without changing those identity boundaries.

```mermaid
flowchart LR
  Customer --> Studio[Qualitative AI Studio session]
  Studio --> Backend[Authenticated Studio backend]
  Backend -->|Bridge secret + verified customer UUID| Worker
  Staff --> Access[Cloudflare Access JWT + staff allowlist]
  Access --> Worker
  Worker -->|Published reference snapshot only| Model[OpenAI Responses API]
  Worker --> D1[(D1: tickets, conversations, messages, requests, events)]
  D1 --> Ops[Staff operations aggregates]
  Staff --> Review[Draft / independent review / approve / publish / rollback]
  Review --> KB[(Immutable knowledge snapshots + active pointer)]
  KB --> Worker
  Worker --> Runs[Answer runs: version, hash, provenance, outcome, triage]
```

## Request and persistence flow

1. Verify the staff JWT (issuer, RS256, audience, expiry and allowlisted email), or verify the server-to-server bridge secret and UUID. Browser roles and Studio researcher cookies never grant staff access. An existing opt-in, hash-verified temporary owner session retains its fixed deadline; this increment does not enable or extend it.
2. Restrict bridge routes to customer conversation/message/ticket reads and sends. Operations, knowledge, evaluation, reviews and staff updates are outside the bridge allowlist.
3. Validate the JSON body and ownership. Reserve a request ID scoped to the owner with its content fingerprint, unique attempt token and two-minute lease. A completed request returns the original stored response. A different payload with the same ID returns 409. An abandoned lease is reclaimable with the original payload; an older worker cannot commit or delete the replacement's reservation.
4. Load the current immutable published knowledge bundle. Run bounded model inference, or record a classified fallback outcome. Never log provider error bodies or customer prompts. No automatic model retries incur duplicate calls; the fallback records intake and requests human review.
5. Compute deterministic severity and named rules. Sensitive/account intervention and urgent cases must enter human review independently of the model's `needs_ticket` choice. A requested/active human handoff pauses AI answers. New security/data-loss signals can still increase urgency while AI is paused.
6. In **one D1 batch transaction**, compare-and-swap the conversation and the ticket snapshot, then condition all message, ticket, event, answer-run and cached-response writes on the unique attempt token. A staff update increments the conversation version as well as the ticket version; an in-flight model response from the previous state gets 409 without persisting stale content. D1 batch transactions commit together or roll back together ([Cloudflare API documentation](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)).
7. Staff status, ownership, public replies, private notes, severity overrides and handoff transitions are audited. Public staff replies count as first human response; internal notes never do. Staff can record a reviewed reference severity without changing the ticket; disagreements retain factors, matched rules, reference, rationale and ticket version. Staff severity overrides still require a reason.

## Data and audit records

- `events.kind` and `metadata`: structured lifecycle/review evidence. Existing free-text events stay `legacy`; their meaning is not guessed or backfilled.
- `messages.author_kind`: `customer`, `ai`, `fallback`, `system`, `staff`, or `legacy`. The existing role remains compatible with Studio chat. A `support` message with `internal=0` is human-authored; staff using AI outside the product is not observable and is not inferred.
- `answer_runs`: one durable record for each successful incoming message transaction, linking the visible answer when present to the knowledge version/hash, cited source snapshot/hash/section, model outcome and triage factors/rules. Paused human mode is recorded as `human_waiting`, with no AI answer. No mutable answer becomes a source automatically.
- `knowledge_versions`: immutable content and provenance; only lifecycle fields change. The migration imports the existing curated bundle as `baseline-2026-11-23` and preserves its original reviewed dates. This is not a claim that the underlying Studio source was reverified today.
- `knowledge_control`: one versioned active pointer, updated with CAS. `knowledge_events`: actor, target version, action, rationale and timestamp for every new transition.

## Knowledge lifecycle

Staff save a complete draft snapshot with HTTPS source URLs, reference hashes, review dates and basis. They must declare `human_verified_reference` origin; model outputs are not accepted as a source origin. Submit changes `draft` to `review`. A **different staff identity** must attest that they verified the sources to produce `approved`. Publish requires the current active-pointer revision; the old snapshot becomes `superseded`. Rollback activates a previously published snapshot and marks the replaced one `rolled_back`. All pointer/state/event changes commit together. Neither draft content nor customer-supplied prompts become model instructions.

This is a human governance workflow, not an automated truth detector. Staff must actually compare source text with its claimed hash and reject malicious or AI-only material. Two distinct allowlisted staff identities are needed to approve a new version. Do not bypass independent review when only one staff member is configured.

## Security boundaries and residual risks

- Customer ticket projections exclude diagnosis, factors, severity override notes, internal events, assignee identities and model trace records. Customer-visible state exposes only whether ownership is assigned, plus a waiting/joined/resolved explanation.
- Internal notes remain visible only to staff. Metrics are aggregate and staff-only; they include no customer IDs, ticket IDs, subjects, message text or private notes. Logs contain only a generic error event/type on unexpected failures. Access/infrastructure logging should be reviewed separately; application payloads must not be added to logs.
- Knowledge administration, triage review and operations require the existing staff session. Mutations retain same-origin checks. There is no automatic grant of staff privileges, public dashboard, new credential, notification service or production deployment.
- Model citation validation rejects unknown IDs and unreferenced output, but does not prove that cited text entails an answer. Synthetic evaluation and human review expose this limit. Prompt injection resistance cannot be guaranteed solely by instructions.
- Existing temporary owner access is a separately configured break-glass mechanism, not the normal review workflow. Its actor is distinct and deadline enforced. Staff allowlist/Access changes remain operational tasks outside this change.
- Request leases recover crashed workers but may permit another provider call after a lease expires. Database writes remain fenced; exactly-once inference billing is not claimed. Provider timeout (35 seconds) is shorter than the lease (120 seconds).

## Studio compatibility

The existing `POST /api/support-chat/messages` and conversation reads remain unchanged. Customer response fields are additive (`author_kind`, `support_ownership`, `handoff_notice`) except the intentional removal of staff-only ticket fields. Bridge route restrictions, verified owner scoping, secret verification and the Studio session remain unchanged. The existing widget already displays requested/active/resolved states and polls while open; this is periodic refresh, not a push notification or an SLA.

`index.html` remains the staff queue/preview. `/operations` is the staff-only performance, answer-quality and knowledge-workflow interface. Staff ticket detail exposes triage reference review and answer provenance. Ownership changes also create a public system status message, without assignee identity, so existing Studio clients can display assignment changes. The customer gets waiting/joined/resolved messages and an ownership indicator through the API; consuming clients should display `handoff_notice` and `support_ownership` rather than rendering staff identities.
