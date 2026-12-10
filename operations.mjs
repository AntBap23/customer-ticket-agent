// Aggregate only: never return customer identities, message text, subjects or notes.
export async function operations(db, from, until) {
 const rowsQuery = db.prepare(`WITH cohort AS (
 SELECT * FROM tickets WHERE created_at>=? AND created_at<?
 ), timings AS (
 SELECT t.id,t.created_at,
 (SELECT min(m.created_at) FROM messages m WHERE m.conversation_id=t.conversation_id AND m.role='support' AND m.internal=0) AS first_response,
 (SELECT min(e.created_at) FROM events e WHERE e.ticket_id=t.id AND e.kind='ticket_resolved') AS first_resolution
 FROM cohort t
 ) SELECT count(*) AS ticket_volume,
 sum(CASE WHEN severity=1 THEN 1 ELSE 0 END) AS p1,
 sum(CASE WHEN severity=2 THEN 1 ELSE 0 END) AS p2,
 sum(CASE WHEN severity=3 THEN 1 ELSE 0 END) AS p3,
 sum(CASE WHEN severity=4 THEN 1 ELSE 0 END) AS p4,
 sum(CASE WHEN status='resolved' THEN 1 ELSE 0 END) AS currently_resolved
 FROM cohort`).bind(from,until);
 const timingQuery = db.prepare(`WITH timings AS (
 SELECT t.id,t.created_at,
 (SELECT min(m.created_at) FROM messages m WHERE m.conversation_id=t.conversation_id AND m.role='support' AND m.internal=0 AND m.created_at>=t.created_at) AS first_response,
 (SELECT min(e.created_at) FROM events e WHERE e.ticket_id=t.id AND e.kind='ticket_resolved' AND e.created_at>=t.created_at) AS first_resolution
 FROM tickets t WHERE t.created_at>=? AND t.created_at<?
 ) SELECT count(first_response) AS responded_tickets,count(first_resolution) AS resolved_tickets,
 avg((julianday(first_response)-julianday(created_at))*86400) AS first_response_seconds,
 avg((julianday(first_resolution)-julianday(created_at))*86400) AS resolution_seconds FROM timings`).bind(from,until);
 const eventsQuery = db.prepare(`SELECT
 count(DISTINCT CASE WHEN e.kind='ticket_reopened' THEN t.id END) AS reopened_tickets,
 sum(CASE WHEN e.kind='ticket_reopened' THEN 1 ELSE 0 END) AS reopen_events,
 count(DISTINCT CASE WHEN e.kind='handoff_requested' THEN t.id END) AS handed_off_tickets,
 sum(CASE WHEN e.kind='handoff_requested' THEN 1 ELSE 0 END) AS handoff_events,
 sum(CASE WHEN e.kind='triage_reviewed' THEN 1 ELSE 0 END) AS triage_reviews,
 sum(CASE WHEN e.kind='triage_reviewed' AND json_extract(e.metadata,'$.disagrees')=1 THEN 1 ELSE 0 END) AS triage_disagreements
 FROM tickets t LEFT JOIN events e ON e.ticket_id=t.id WHERE t.created_at>=? AND t.created_at<?`).bind(from,until);
 const messagesQuery = db.prepare(`SELECT
 sum(CASE WHEN m.author_kind='ai' THEN 1 ELSE 0 END) AS ai_answers,
 sum(CASE WHEN m.author_kind='fallback' THEN 1 ELSE 0 END) AS fallback_answers,
 sum(CASE WHEN m.role='support' AND m.internal=0 THEN 1 ELSE 0 END) AS staff_responses,
 sum(CASE WHEN m.author_kind='system' THEN 1 ELSE 0 END) AS system_messages,
 sum(CASE WHEN m.role='assistant' AND m.author_kind='legacy' THEN 1 ELSE 0 END) AS unclassified_legacy_answers
 FROM messages m WHERE m.created_at>=? AND m.created_at<?`).bind(from,until);
 const outcomesQuery=db.prepare(`SELECT outcome,count(*) AS count FROM answer_runs WHERE created_at>=? AND created_at<? GROUP BY outcome`).bind(from,until);
 const snapshot=await db.batch([rowsQuery,timingQuery,eventsQuery,messagesQuery,outcomesQuery]);
 const [rows,timing,events,messages]=snapshot.slice(0,4).map(r=>r.results[0]);const outcomes=snapshot[4];
 const volume=rows.ticket_volume;
 return {window:{from,until},cohort:'Tickets created in window; lifecycle observations through query time',
 ticket_volume:volume,priority_distribution:{P1:rows.p1||0,P2:rows.p2||0,P3:rows.p3||0,P4:rows.p4||0},
 currently_resolved:rows.currently_resolved||0,
 first_human_response:{mean_seconds:timing.first_response_seconds,sample_size:timing.responded_tickets,unanswered:volume-timing.responded_tickets},
 first_resolution:{mean_seconds:timing.resolution_seconds,sample_size:timing.resolved_tickets,without_observed_resolution:volume-timing.resolved_tickets},
 ...Object.fromEntries(Object.entries(events).map(([k,v])=>[k,v||0])),
 handoff_frequency:volume?(events.handed_off_tickets||0)/volume:null,
 messages:Object.fromEntries(Object.entries(messages).map(([k,v])=>[k,v||0])),model_outcomes:outcomes.results,
 coverage:{resolution:'Structured events recorded after operations migration only; legacy history is not inferred.',message_authorship:'Legacy assistant messages remain unclassified.',response:'Public staff messages only; internal notes and AI do not count.'}};
}
export function customerTicket(t) {
 return Object.fromEntries(['id','conversation_id','subject','area','status','severity','handoff_state','handoff_requested_at','created_at','updated_at','version'].map(k=>[k,t[k]]));
}
export function handoffView(t) {
 return {handoff_state:t?.handoff_state||'none',ticket_status:t?.status||null,
 support_ownership:t?.assignee?'assigned':'unassigned',
 handoff_notice:!t?null:t.status==='resolved'?'Support marked this ticket resolved. Reply if you still need help.':t.handoff_state==='active'?'A support person has joined. Replies appear when this conversation refreshes.':t.handoff_state==='requested'?'Waiting for staff to join. You can add details here; no response time is guaranteed.':'Saved for support review. You can request a human.'};
}
