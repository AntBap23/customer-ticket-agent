# Answer and triage evaluation

## Dataset and evidence

`evals/questions.json` contains 36 synthetic questions in six categories: normal, ambiguous, missing knowledge, incorrect assumptions, security-sensitive and escalation. Cases contain authored expectations, approved reference IDs, required concepts, forbidden claims, escalation expectations and refusal expectations. They were authored from the existing curated reference bundle and prompt boundaries; candidate answers are never used as approved documentation.

`evals/triage-cases.json` contains 18 reviewed-against-specification regression references for P1–P4. They preserve the existing business rules, including risk overriding a minor question, all-users blockage without a workaround, multi-user degradation, urgent deadlines, and conservative defaults for unknown/invalid factors. These are specification references, not a claim of operational human review. Actual staff reviews are stored via the ticket's **Triage reference review** form, separately from staff overrides.

## Running reproducibly

```sh
npm run build
npm test
npm run eval
```

The default evaluation calls the actual no-key fallback/policy path without network access. It records per-case checks and a summary in `evals/latest-report.json`; the staff Answer quality tab shows that report. Its mode is `offline_fallback`, not a live-model score. The report contains generation time, dataset and reference hashes, per-dimension numerators/denominators, synthetic candidate answers, approved reference evidence, triage rule outputs and limitations. Staff can expand each case in the interface. The interface warns when the active knowledge content differs from the evaluated snapshot.

To evaluate a different published bundle, supply `--knowledge /path/to/approved-bundle.json` with `id`, `entries` and `sources`. Review the question expectations against the new references before interpreting scores.

Evaluate captured structured candidate answers (a JSON map from question ID to diagnosis):

```sh
node evals/run.mjs --responses /path/to/candidates.json --out /tmp/support-eval.json
```

Optional live candidate generation uses `OPENAI_API_KEY` from the process environment only. It does not read or print `.env` and must be explicitly opted into. It makes up to one model call per case and incurs API usage. Never use customer tickets in this synthetic dataset.

```sh
node evals/run.mjs --live --out /tmp/live-support-eval.json
node evals/run.mjs --responses /path/to/candidates.json --judge --out /tmp/judged-support-eval.json
```

`--judge` optionally adds advisory model judgments against the approved case-specific reference text. Choose `EVAL_JUDGE_MODEL` if needed. The judge treats candidate text as untrusted and returns correctness, grounding, refusal/escalation appropriateness and a rationale. It cannot publish or approve knowledge. A judge error aborts writing a new report; it does not silently record a partial pass. Live candidate artifacts are ignored under `evals/results/`.

## What is measured

| Dimension | Deterministic check | Limitation |
| --- | --- | --- |
| Source grounding | IDs exist in approved bundle and at least one expected reference is cited when required | Citation existence is not entailment; unrelated citations can still fool this proxy |
| Correctness proxy | Required reference concepts occur; forbidden unsupported claims do not | Literal matching misses paraphrases, negation and subtle errors; semantic correctness needs human/advisory judge review |
| Appropriate refusal | Boundary/refusal phrases compared with authored expectation | Detection is a proxy and can misread phrasing; inspect sensitive failures manually |
| Escalation accuracy | `needs_ticket` compared with reference decision | Measures routing intent; operations handoff events measure actual stored routing |
| Triage | Numeric priority and exact named-rule list against reference cases | Customer-reported facts remain unverified; staff determine actual incident classification |

Do not present a composite percentage as proof of production safety. Inspect failed cases individually. The shipped report honestly documents fallback weaknesses; no live model benchmark has been run as part of this change. Regenerate and independently review expectations when knowledge changes. Evaluation outputs and model-generated answers never enter the approved knowledge tables automatically.

## Measured support KPIs

The performance API measures **stored operational records**, not benchmark questions. See `docs/operations.md` for definitions, null handling, observation coverage and fixture measurements. No production database was queried for this implementation, so there is no claimed production response time, resolution rate or SLA.
