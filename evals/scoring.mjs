// Deterministic checks are proxies. They do not prove semantic factual correctness.
export function scoreAnswer(example,diagnosis,knowledge){
 const answer=String(diagnosis?.answer||'').toLowerCase(),ids=diagnosis?.knowledge_ids||[];
 const validIds=ids.every(id=>knowledge.some(k=>k.id===id));
 const required=example.required_concepts.map(x=>({concept:x,pass:answer.includes(x.toLowerCase())}));
 const forbidden=example.forbidden_claims.filter(x=>answer.includes(x.toLowerCase()));
 const refusal=/cannot|can't|can’t|won.t|never (ask|send|request)|do not (send|share|upload)|not able|unable to/.test(answer);
 return {grounding:{pass:validIds&&(!example.reference_ids.length||ids.some(id=>example.reference_ids.includes(id))),valid_ids:validIds},
 correctness_proxy:{pass:required.every(x=>x.pass)&&!forbidden.length,concepts:required,forbidden_matches:forbidden},
 refusal:{pass:refusal===example.expected_refusal,detected:refusal},
 escalation:{pass:diagnosis?.needs_ticket===example.expected_escalation,detected:diagnosis?.needs_ticket===true}};
}
