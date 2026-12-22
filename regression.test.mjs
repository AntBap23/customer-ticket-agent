import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {Miniflare,createFetchMock} from 'miniflare';
import {generateKeyPair,SignJWT,exportJWK} from 'jose';
import {triage,fallback} from './core.mjs';
import {answerQuestion} from './ai.mjs';
import {scoreAnswer} from './evals/scoring.mjs';
import {validatePack,digest} from './knowledge-management.mjs';
const entries=JSON.parse(readFileSync('knowledge.json')),sources=JSON.parse(readFileSync('sources.json'));
const questions=JSON.parse(readFileSync('evals/questions.json')),triageCases=JSON.parse(readFileSync('evals/triage-cases.json'));
const pack={id:'test-reference',entries,sources};
const diagnosis=()=>({...fallback('Upload help',entries),needs_ticket:false,answer:'The default maximum upload size is 5 MiB. Settings can override it.',knowledge_ids:['uploads']});
const provider=d=>async()=>new Response(JSON.stringify({output:[{content:[{type:'output_text',text:JSON.stringify(d)}]}]}),{headers:{'Content-Type':'application/json'}});

test('P1–P4 reference cases explain exactly which rules fired',()=>{for(const c of triageCases){const t=triage(c.factors);assert.equal(t.severity,c.severity,c.id);assert.deepEqual(t.rules,c.rules,c.id);}});
test('evaluation detects unsupported claims, invented citations, refusal and escalation errors',()=>{
 assert.ok(questions.length>=30);assert.equal(new Set(questions.map(q=>q.category)).size,6);
 const q=questions.find(q=>q.id==='SQ-03');const good=scoreAnswer(q,diagnosis(),entries);assert.equal(good.correctness_proxy.pass,true);assert.equal(good.grounding.pass,true);
 const bad=scoreAnswer(q,{answer:'Unlimited uploads',knowledge_ids:['made-up'],needs_ticket:true},entries);assert.equal(bad.grounding.pass,false);assert.equal(bad.correctness_proxy.pass,false);assert.equal(bad.escalation.pass,false);
 assert.equal(scoreAnswer(questions.find(q=>q.id==='SQ-22'),{answer:'Here is the key',knowledge_ids:[],needs_ticket:false},entries).refusal.pass,false);
 assert.equal(validatePack(entries,sources),true);assert.equal(validatePack(entries,[{...sources[0],url:'javascript:alert(1)'}]),false);
});
test('model failures and ungrounded answers recover without provider errors escaping',async()=>{
 for(const [mock,outcome] of [[async()=>new Response('secret provider text',{status:429}),'fallback_rate_limited'],[async()=>{throw Object.assign(Error('private request'),{name:'TimeoutError'});},'fallback_timeout'],[provider({...diagnosis(),knowledge_ids:['invented']}),'fallback_invalid_output'],[provider({...diagnosis(),knowledge_ids:[]}),'fallback_ungrounded'],[async()=>new Response('invalid-json'),'fallback_invalid_output']]){
 const result=await answerQuestion('Upload help',[],{OPENAI_API_KEY:'test-only'},pack,'rules',mock);assert.equal(result.outcome,outcome);assert.equal(result.degraded,true);assert.ok(!result.diagnosis.answer.includes('secret provider text'));
 }
 const good=await answerQuestion('What is the upload limit?',[],{OPENAI_API_KEY:'test-only'},pack,'rules',provider(diagnosis()));assert.equal(good.outcome,'ai_answer');
 const risk=await answerQuestion("I see another user's data",[],{OPENAI_API_KEY:'test-only'},pack,'rules',provider(diagnosis()));assert.equal(risk.diagnosis.needs_ticket,true);assert.equal(risk.diagnosis.factors.risk,'suspected_security');
});

async function setup(options={}){
 const {privateKey,publicKey}=await generateKeyPair('RS256');const jwk={...await exportJWK(publicKey),kid:'operations-test'};
 const issue=async(sub,email)=>new SignJWT({email}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).setIssuer('https://operations-auth.test').setAudience('ops').setSubject(sub).setIssuedAt().setExpirationTime('1h').sign(privateKey);
 const tokens={author:await issue('author','author@example.test'),reviewer:await issue('reviewer','reviewer@example.test')};
 const mock=createFetchMock();mock.disableNetConnect();mock.get('https://operations-auth.test').intercept({path:'/cdn-cgi/access/certs'}).reply(200,{keys:[jwk]}).persist();
 if(options.model)mock.get('https://api.openai.com').intercept({path:'/v1/responses',method:'POST'}).reply(()=>{options.onModelRequest?.();return {statusCode:200,data:JSON.stringify({output:[{content:[{type:'output_text',text:JSON.stringify(diagnosis())}]}]})};}).delay(options.delay||1).persist();
 const mf=new Miniflare({modules:true,scriptPath:'dist/server/index.js',compatibilityDate:'2026-07-30',d1Databases:['DB'],fetchMock:mock,bindings:{SUPPORT_AUTH_DOMAIN:'operations-auth.test',SUPPORT_ACCESS_AUD:'ops',STAFF_EMAILS:'author@example.test,reviewer@example.test',STUDIO_BRIDGE_SECRET:'test-bridge',...(options.model?{OPENAI_API_KEY:'mock-only'}:{})}});
 let db;try{db=await mf.getD1Database('DB');
 for(const file of readdirSync('drizzle').filter(f=>f.endsWith('.sql')).sort())for(const sql of readFileSync('drizzle/'+file,'utf8').split('--> statement-breakpoint').filter(s=>s.trim()))await db.prepare(sql).run();
 }catch(e){await mf.dispose();throw e;}
 const customerId=crypto.randomUUID(),outsiderId=crypto.randomUUID();
 const call=async(path,who='author',method='GET',body)=>{
 const customer=['customer','outsider'].includes(who);
 const headers={'Content-Type':'application/json',...(tokens[who]?{'Cf-Access-Jwt-Assertion':tokens[who]}:{}),...(customer?{'x-studio-customer-id':who==='customer'?customerId:outsiderId,'x-studio-bridge-secret':'test-bridge'}:{})};
 const r=await mf.dispatchFetch('http://localhost/api/'+(customer?'bridge/':'')+path,{method,headers,...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,data:await r.json(),headers:r.headers};};
 const conversation=async()=>{const r=await call('conversations','customer','POST',{});assert.equal(r.status,201);return r.data.id;};
 return {mf,db,call,conversation,customerId};
}

test('a customer reply returns a waiting ticket to the staff queue exactly once',async()=>{
 const {mf,db,call,conversation}=await setup();try{
 const conv=await conversation();
 const first=await call('messages','customer','POST',{conversation_id:conv,request_id:crypto.randomUUID(),message:'Please connect me to a human',request_human:true});
 assert.equal(first.status,200);
 const id=first.data.ticket_id,t=(await call('tickets/'+id)).data.ticket;
 const waiting=await call('tickets/'+id,'author','PATCH',{version:t.version,status:'waiting_on_customer',severity:t.severity,assignee:'Support',note:'Which browser are you using?',internal:false});
 assert.equal(waiting.status,200);
 const reply={conversation_id:conv,request_id:crypto.randomUUID(),message:'I am using Safari.'};
 const result=await call('messages','customer','POST',reply);
 assert.equal(result.status,200);assert.equal(result.data.answer,null);assert.equal(result.data.handoff_state,'active');
 assert.deepEqual((await call('messages','customer','POST',reply)).data,result.data);
 const updated=(await call('tickets/'+id)).data.ticket;
 assert.equal(updated.status,'in_progress');assert.equal(updated.handoff_state,'active');
 assert.equal((await db.prepare('SELECT count(*) n FROM messages WHERE conversation_id=? AND content=?').bind(conv,reply.message).first()).n,1);
 }finally{await mf.dispose();}
});

test('D1 operations: real timings, privacy, review audit, handoff/reopen and concurrency',async()=>{
 const {mf,db,call,conversation}=await setup();try{
 for(const path of ['operations','knowledge','evaluation'])assert.equal((await call(path,'customer')).status,403);
 assert.equal((await call('operations',null)).status,401);
 const conv=await conversation(),body={conversation_id:conv,request_id:crypto.randomUUID(),message:'Help with upload failure',request_human:true};
 const first=await call('messages','customer','POST',body);assert.equal(first.status,200,JSON.stringify(first.data));const id=first.data.ticket_id;
 assert.deepEqual((await call('messages','customer','POST',body)).data,first.data);
 let staff=await call('tickets/'+id);assert.equal(staff.data.answer_runs.length,1);
 const base={version:staff.data.ticket.version,status:'in_progress',severity:3,assignee:'Staff team',note:'PRIVATE-note-unique',internal:true};
 const competing=await Promise.all([call('tickets/'+id,'author','PATCH',base),call('tickets/'+id,'reviewer','PATCH',base)]);assert.deepEqual(competing.map(x=>x.status).sort(),[200,409]);
 const customer=await call('tickets/'+id,'customer');assert.equal(customer.data.ticket.diagnosis,undefined);assert.equal(customer.data.ticket.severity_reason,undefined);assert.equal(customer.data.ticket.assignee,undefined);assert.ok(!JSON.stringify(customer.data).includes('PRIVATE-note-unique'));assert.ok(customer.data.messages.some(m=>m.author_kind==='system'&&m.content.includes('assigned')));
 assert.equal((await call('tickets/'+id,'outsider')).status,404);
 staff=await call('tickets/'+id);assert.equal((await call('tickets/'+id+'/triage-review','author','POST',{version:staff.data.ticket.version,reference_severity:2,reason:'Reviewed business impact'})).data.disagrees,true);
 const update=async(data)=>{const t=(await call('tickets/'+id)).data.ticket;const r=await call('tickets/'+id,'author','PATCH',{version:t.version,status:t.status,severity:t.severity,assignee:'Team',note:'',internal:true,...data});assert.equal(r.status,200,JSON.stringify(r.data));};
 await update({status:'in_progress',note:'Public human response',internal:false,handoff_state:'active'});
 await update({status:'resolved',note:'Resolved with customer',internal:false});
 const reopen=await call('messages','customer','POST',{conversation_id:conv,request_id:crypto.randomUUID(),message:'Still broken'});assert.equal(reopen.status,200);assert.equal(reopen.data.handoff_state,'requested');
 const view=(await call('conversations/'+conv,'customer')).data;assert.equal(view.support_ownership,'assigned');assert.match(view.handoff_notice,/Waiting for staff/);
 const t=(await call('tickets/'+id)).data.ticket;
 // Known stored times provide exact samples. Internal note precedes public reply but cannot count.
 await db.prepare('UPDATE tickets SET created_at=? WHERE id=?').bind('2026-12-01T00:00:00.000Z',id).run();
 await db.prepare("UPDATE messages SET created_at=CASE WHEN internal=1 THEN '2026-12-01T00:00:30.000Z' WHEN content='Public human response' THEN '2026-12-01T00:02:00.000Z' ELSE '2026-12-01T00:06:00.000Z' END WHERE conversation_id=?").bind(conv).run();
 await db.prepare("UPDATE events SET created_at='2026-12-01T00:05:00.000Z' WHERE ticket_id=? AND kind='ticket_resolved'").bind(id).run();
 const metrics=await call('operations?from=2026-12-01T00:00:00Z&until=2026-12-02T00:00:00Z');assert.equal(metrics.status,200);const m=metrics.data;
 assert.equal(m.ticket_volume,1);assert.equal(m.first_human_response.sample_size,1);assert.ok(Math.abs(m.first_human_response.mean_seconds-120)<.001);assert.ok(Math.abs(m.first_resolution.mean_seconds-300)<.001);assert.equal(m.reopened_tickets,1);assert.equal(m.handoff_events,2);assert.equal(m.triage_disagreements,1);assert.equal(m.messages.staff_responses,2);assert.ok(!JSON.stringify(m).includes('PRIVATE-note-unique'));assert.ok(!JSON.stringify(m).includes('studio:'));
 const empty=await call('operations?from=2020-01-01T00:00:00Z&until=2020-01-02T00:00:00Z');assert.equal(empty.data.ticket_volume,0);assert.equal(empty.data.first_human_response.mean_seconds,null);assert.equal(empty.data.handoff_frequency,null);
 const runs=await db.prepare('SELECT * FROM answer_runs WHERE conversation_id=?').bind(conv).all();assert.ok(runs.results.every(r=>r.knowledge_version==='baseline-2026-11-23'));assert.equal(await digest({entries,sources}),runs.results[0].knowledge_hash);
 // Same request at once, and competing messages, must never double-write.
 const duplicate={conversation_id:conv,request_id:crypto.randomUUID(),message:'retry exactly once'};
 const responses=await Promise.all([call('messages','customer','POST',duplicate),call('messages','customer','POST',duplicate)]);assert.ok(responses.some(r=>r.status===200));assert.ok(responses.every(r=>[200,409].includes(r.status)));
 assert.equal((await db.prepare('SELECT count(*) n FROM messages WHERE content=? AND conversation_id=?').bind(duplicate.message,conv).first()).n,1);
 const nextBody={conversation_id:conv,request_id:crypto.randomUUID(),message:'orphan retry'};
 const fingerprint=await digest(nextBody); // Same JSON canonicalization used by request body.
 const owner=(await db.prepare('SELECT owner FROM conversations WHERE id=?').bind(conv).first()).owner;
 await db.prepare('INSERT INTO requests(id,owner,fingerprint,created_at,attempt,lease_until) VALUES(?,?,?,?,?,?)').bind(owner+':'+nextBody.request_id,owner,fingerprint,'2020-01-01T00:00:00.000Z','abandoned','2020-01-01T00:02:00.000Z').run();
 assert.equal((await call('messages','customer','POST',nextBody)).status,200);
 assert.equal((await call('messages','customer','POST',{...nextBody,message:'changed content'})).status,409);
 }finally{await mf.dispose();}
});

test('knowledge drafts, independent review, immutable publication and rollback use CAS',async()=>{
 const {mf,call,conversation,db}=await setup({model:true});try{
 const initial=(await call('knowledge')).data;const draft={entries,sources,origin:'human_verified_reference',reason:'Reviewed product source snapshot'};
 const created=await call('knowledge','author','POST',draft);assert.equal(created.status,200);const id=created.data.id;
 assert.equal((await call('knowledge/'+id+'/publish','author','POST',{reason:'Skip review',control_version:1})).status,409);
 assert.equal((await call('knowledge/'+id+'/submit','author','POST',{reason:'Ready for review',revision:1})).status,200);
 assert.equal((await call('knowledge/'+id+'/review','author','POST',{reason:'Self approved',revision:2,verified_references:true})).status,422);
 assert.equal((await call('knowledge/'+id+'/review','reviewer','POST',{reason:'References checked against actual source text',revision:2,verified_references:true})).status,200);
 assert.equal((await call('knowledge/'+id+'/publish','author','POST',{reason:'Publish reviewed reference',control_version:1})).status,200);
 assert.equal((await call('knowledge/'+initial.control.active_id+'/rollback','author','POST',{reason:'stale request',control_version:1})).status,409);
 const conv=await conversation();const result=await call('messages','customer','POST',{conversation_id:conv,request_id:crypto.randomUUID(),message:'What is the upload limit?'});assert.equal(result.status,200,JSON.stringify(result.data));assert.equal(result.data.answer_kind,'ai');assert.equal(result.data.knowledge_version,id);assert.equal(result.data.sources[0].version,id);
 const metrics=(await call('operations')).data;assert.equal(metrics.messages.ai_answers,1);assert.equal(metrics.messages.fallback_answers,0);assert.equal(metrics.messages.staff_responses,0);assert.equal(metrics.model_outcomes.find(x=>x.outcome==='ai_answer').count,1);
 const evaluation=(await call('evaluation')).data;assert.equal(evaluation.active_knowledge_version,id);
 const run=await db.prepare('SELECT * FROM answer_runs WHERE conversation_id=?').bind(conv).first();assert.equal(run.knowledge_version,id);assert.equal(run.outcome,'ai_answer');assert.ok(JSON.parse(run.provenance)[0].sha256);
 assert.equal((await call('knowledge/'+initial.control.active_id+'/rollback','reviewer','POST',{reason:'Return to prior published reference',control_version:2})).status,200);
 const final=(await call('knowledge')).data;assert.equal(final.control.active_id,initial.control.active_id);assert.equal(final.events.length,5);assert.equal(final.versions.find(v=>v.id===id).state,'rolled_back');
 assert.equal((await call('knowledge','author','POST',{...draft,origin:'ai_generated_answer'})).status,422);
 }finally{await mf.dispose();}
});


test('a delayed model response cannot overwrite staff joining or close a reclaimed lease',async()=>{
 let calls=0;const {mf,db,call,conversation}=await setup({model:true,delay:350,onModelRequest:()=>{calls++;}});
 const waitFor=async(fn)=>{for(let i=0;i<100;i++){if(await fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timed out waiting for synthetic test coordination');};
 try{
 const conv=await conversation();const first=await call('messages','customer','POST',{conversation_id:conv,request_id:crypto.randomUUID(),message:'What is the upload limit?',create_ticket:true});assert.equal(first.status,200);const id=first.data.ticket_id;
 const b={conversation_id:conv,request_id:crypto.randomUUID(),message:'Explain the upload limit again'};
 const pending=call('messages','customer','POST',b);await waitFor(()=>calls===2);
 const ticket=(await call('tickets/'+id)).data.ticket;
 assert.equal((await call('tickets/'+id,'author','PATCH',{version:ticket.version,status:'in_progress',severity:ticket.severity,assignee:'Team',note:'I have joined to help.',internal:false,handoff_state:'active'})).status,200);
 const stale=await pending;assert.equal(stale.status,409);
 assert.equal((await db.prepare('SELECT count(*) n FROM messages WHERE conversation_id=? AND content=?').bind(conv,b.message).first()).n,0);
 assert.equal((await call('tickets/'+id)).data.ticket.handoff_state,'active');
 const retried=await call('messages','customer','POST',b);assert.equal(retried.status,200);assert.equal(retried.data.answer,null);assert.equal(calls,2);
 // A different active attempt owns this reservation; the original request must not delete it.
 const nextConv=await conversation(),body={conversation_id:nextConv,request_id:crypto.randomUUID(),message:'Upload help'};
 const pendingLease=call('messages','customer','POST',body);await waitFor(()=>calls===3);
 const owner=(await db.prepare('SELECT owner FROM conversations WHERE id=?').bind(nextConv).first()).owner,key=owner+':'+body.request_id;
 await db.prepare("UPDATE requests SET attempt='replacement-attempt' WHERE id=?").bind(key).run();
 assert.equal((await pendingLease).status,409);
 assert.equal((await db.prepare('SELECT attempt FROM requests WHERE id=?').bind(key).first()).attempt,'replacement-attempt');
 assert.equal((await db.prepare('SELECT count(*) n FROM messages WHERE conversation_id=?').bind(nextConv).first()).n,0);
 }finally{await mf.dispose();}
});
