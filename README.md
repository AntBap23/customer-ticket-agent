# Customer Ticket Agent — AI Support with Human Handoff

An integrated support desk for **Qualitative AI Studio** that connects grounded AI assistance to a human-owned ticket workflow. Researchers ask for help inside the Studio; support staff receive a prioritized queue with the conversation, diagnosis, and next action.

## Why this project stands out

The application goes beyond a chat interface: it models severity, durable conversations, identity boundaries, staff assignment, internal notes, concurrency, and a user-requested human handoff.

- Product documentation and source provenance ground support answers.
- Deterministic triage rules make priority decisions inspectable.
- Customer and staff access are handled separately on the server.
- A handoff preserves the existing ticket and pauses AI replies.
- The local test suite exercises D1 behavior without paid model calls.

For a quick review, watch a demo below, inspect [triage logic](core.mjs) and [authentication](auth.mjs), then read [the tests](test.mjs).

## Video demos

Both videos use captures from the actual live websites, with a sample support conversation and AI-generated Cedar narration. Visible email addresses are blurred. They are edited for pacing; no interface screens are recreated.

- [Customer Ticket Agent — 1 minute](demo/customer-ticket-agent-live-demo.mp4)
- [Qual AI researcher + Customer Ticket Agent — 1 minute 42 seconds](demo/qual-ai-live-websites-demo.mp4)

See [video details](demo/README.md).

## Features

- Customer chat with durable conversations and product-source links
- Automatic ticket creation and updates, with guided intake if the AI is unavailable
- P1–P4 severity based on impact, affected users, urgency, workarounds and suspected security/data-loss risk
- Searchable support queue, status changes, assignment, customer replies and private internal notes
- Severity overrides require a reason and appear in the activity trail
- Customer records scoped by verified identity; staff access checked server-side
- Duplicate-request protection and optimistic concurrency checks
- Cloudflare Workers for the application and D1 for ticket storage
- Configurable low-cost OpenAI model (`gpt-6-luna` by default)

Research supplies brief project background. Most answers use Studio product documentation, settings and support context. `knowledge.json` is the editable knowledge base; `sources.json` records provenance. No participant research data is included.

## Local development

Requires Node.js 22 or newer.

```sh
npm ci
cp .env.example .env
# Configure OPENAI_API_KEY securely in the ignored .env file.
npm run build
npm run dev
```

Open http://127.0.0.1:8010. The development server runs only on loopback, supplies a test-only identity and persists its D1 simulation under `.local/`. Do not expose this development server to the internet.

```sh
npm test
```

Tests run in Miniflare/D1 and cover authentication, cookie security, rejection of spoofed identity headers, customer isolation, idempotency, severity, staff changes, internal-note privacy and activity history. Tests do not spend OpenAI credits.

## Cloudflare deployment

`cloudflare-deployment.json` records the account, script, D1 database and non-secret configuration. `npm run build` creates the bundled ES module at `dist/server/index.js`. Upload it using the connected Cloudflare API with `main_module: worker.js` and the declared bindings. Runtime secrets are `OPENAI_API_KEY` and `STUDIO_BRIDGE_SECRET`; keep them out of source, build output and browser code. Keep preview URLs disabled.

The support dashboard has an independent Cloudflare Access staff identity. Approved staff receive an email code through the support login gateway at `/staff-login`. The Worker verifies the token's signature, issuer, audience, expiry and approved staff email. Its HttpOnly `__Host-qual_support_staff` cookie is separate from researcher cookies. Qual AI researcher sessions and browser-supplied role or identity headers do not grant dashboard access. Signing out of support does not sign out the research app.

Review `auth.mjs` and the deployment configuration when provisioning Cloudflare Access. Set `SUPPORT_AUTH_DOMAIN` and `SUPPORT_ACCESS_AUD` from the actual Access application before enabling staff login. Keep customer-bridge and staff authorization boundaries separate.

For schema updates, edit `db-schema.ts`, run `npm run db:generate`, review the new SQL and apply only unapplied migrations to the configured D1 database. Applied migration files are immutable. The initial migration is `drizzle/0000_giant_midnight.sql`.

## Qual AI website connection

The Studio's shared frontend loads a **Get help** panel for signed-in users. Same-origin `/api/support-chat/*` routes validate the Studio session and relay customer requests to `/api/bridge/*` here. Identity is derived on the Studio server, not accepted from browser input.

The Studio server needs `CUSTOMER_AGENT_URL` and `CUSTOMER_AGENT_BRIDGE_SECRET`. The same bridge secret is stored as `STUDIO_BRIDGE_SECRET` on the Worker. The legacy `CUSTOMER_AGENT_ACCESS_TOKEN` is not needed on Cloudflare. The bridge permits only customer conversation/message/ticket operations; it never permits staff-queue access or ticket administration. The old support-request form remains available.

## Severity

| Priority | Default interpretation |
| --- | --- |
| P1 · Critical | Suspected security/data-loss risk, or all reported users blocked with no workaround |
| P2 · High | Core work blocked; multiple users degraded without a workaround; immediate deadline without a workaround |
| P3 · Normal | Limited reported impact, or details not yet known |
| P4 · Low | How-to question or minor inconvenience |

These are routing recommendations, not confirmed incident classifications or response-time commitments. New replies can raise severity; staff lower it with a recorded reason. The AI does not automatically resolve tickets. No email, external alert, refund or account change is performed.

## Migration from Sites

Existing conversations, tickets, messages, activity, idempotency records and legacy staff records are copied to the user-owned Cloudflare D1 database and verified before the Studio connection changes. Legacy staff rows are retained for history; current staff authorization uses the independent Cloudflare Access identity described above. Migration does not delete the source database.

OpenAI calls use a bounded history window, token limit and timeout. OpenAI API usage is billed separately from hosting and database allowances.

## Human handoff

Support queue is the staff landing screen. Customer preview is a staff testing area; researchers use Get help inside Qual AI. Researchers can select Talk to a human, or ask to speak to one in chat. This creates or updates the same ticket, preserves context, and pauses AI responses. The support dashboard shows an in-app alert and title count for waiting requests and new customer replies. Join chat assigns the ticket and posts a visible introduction. Public replies appear in Qual AI; internal notes remain staff-only. Resolving the ticket closes the handoff; a subsequent customer reply reopens it.

Both apps poll while visible: four seconds for the customer chat, five for support. This is near-live chat, with no delivery promise or external email/browser push notification. A staff member must have the dashboard open to receive its alerts. Existing separate support authentication and the approved temporary owner session are preserved. Apply drizzle/0001_human_handoff.sql before deploying this version.

## Support operations increment

Staff can open **Support operations** from the queue (or `/operations`) to inspect aggregate performance, the synthetic answer-quality report and the controlled knowledge workflow. Ticket details include **Triage reference review** and answer provenance. Public customer responses omit staff diagnosis, override reasons and private audit data.

- [Architecture, data flow and security boundaries](docs/architecture.md)
- [KPI definitions, measured test fixtures and pending rollout](docs/operations.md)
- [36-question answer evaluation and 18 severity references](docs/evaluation.md)
- [Business process case study and human oversight](docs/case-study.md)
- [Validation evidence and measured evaluation results](docs/validation.md)

Run `npm run build`, `npm test`, and `npm run eval`. Tests use isolated Miniflare/D1 and mocked services. Evaluation defaults to offline fallback and reports failures honestly; optional live generation/judging is opt-in. The additive `0002_support_operations.sql` migration was applied to production with explicit approval on December 9, 2026. The tested support-operations Worker is deployed; owner-only email-code staff sign-in is configured through Cloudflare Access. See [production release status](docs/production-release.md) and [staff sign-in instructions](docs/staff-sign-in.md). Future deployment and remote database changes require approval. Knowledge publication requires an independent staff reviewer; a draft or an AI answer cannot become product documentation automatically.
