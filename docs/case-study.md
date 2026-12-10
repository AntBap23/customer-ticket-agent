# From support assistant to measurable support operations

## Business process

Qualitative AI Studio supports researchers who create studies, upload source documents, configure personas and guides, run simulations and compare outputs. Support work includes straightforward product guidance, incomplete fault reports, urgent workflow blockage and sensitive account/data concerns. An assistant can organize this work, but cannot verify every customer report, reset accounts, certify privacy policy or decide that an incident is resolved.

The Customer Ticket Agent already had a Worker/D1 support queue, authenticated Studio bridge, independent staff sign-in, deterministic severity and human handoff. This increment preserves those working parts and adds evidence that a support owner can inspect: response/resolution timing, routing frequency, reference versions and staff review decisions.

## Automation boundaries

The assistant answers from a published reference snapshot, records a structured diagnosis and recommends routing. Rule-based triage translates reported impact, scope, workaround, urgency and suspected risk to P1–P4. Named rules make the recommendation explainable. Security/data-loss signals, account interventions, failures and human requests require review even when a candidate answer claims no ticket is needed.

Staff own assignment, public replies, private notes, severity overrides and resolution. An override requires a reason. A separate triage review records what a person thinks the recommendation should have been, without silently changing the ticket. The system can therefore distinguish a rule disagreement from an operational priority decision.

## Human oversight of knowledge and answers

Synthetic evaluation asks 36 questions spanning ordinary guidance, uncertainty, unsupported product promises, unsafe requests and escalation. Deterministic checks identify missing references, known unsupported claims and routing/refusal mistakes. They expose weaknesses instead of claiming a model is correct because it cites something. An optional judge can provide an advisory second opinion; humans still review failures and source material.

The knowledge workflow requires staff drafts, independent reference review, explicit approval and audited publication. Version hashes and provenance remain attached to each AI answer. A rollback reactivates earlier approved knowledge without rewriting history. Neither a persuasive customer message, an assistant answer nor a model judge can publish new product facts.

## Reliability as a support concern

A duplicate click should not create duplicate tickets. A staff member joining a conversation should not be overwritten by a delayed AI response. A worker crash should not leave a permanent "processing" reservation. Request fingerprints, expiring attempt leases, shared conversation/ticket version fencing and transactional writes address those failure modes. Conflicts require a fresh view rather than guessing which writer should win.

Customer data and staff reasoning remain separated. Customers can read their public conversation and safe ticket state. Staff notes, override reasons and answer traces remain staff-only. Operations analytics return aggregates, and application error logs contain no customer payloads.

## Outcomes that can be defended

The implementation makes performance measurable from stored messages and lifecycle events, with sample sizes and missing-history warnings. It does not claim production improvements in response time or resolution rate: no production database was read or changed. Controlled tests check exact fixture durations and concurrency/privacy properties. The offline evaluation report reveals fallback limitations; it is not a live-model benchmark.

The resulting project demonstrates a bounded automation process: AI assists with guidance and intake, deterministic policy routes risk, staff control consequential support actions, and an audit trail connects each important decision to its actor, timestamp and reference evidence. Real business impact should be measured after an approved staged rollout and a representative observation period.
