import html from './index.html';
import loginHtml from './login.html';
import operationsHtml from './operations.html';
import evaluationReport from './evals/latest-report.json';
import evaluationQuestions from './evals/questions.json';
import {supportSession,readSupportToken,supportCookie,clearSupportCookies,temporarySession,temporaryCookie} from './auth.mjs';
import {publishedKnowledge,references,knowledgeRoute} from './knowledge-management.mjs';
import {operations,customerTicket,handoffView} from './operations.mjs';
import {answerQuestion} from './ai.mjs';
import prompt from './prompts.md';
import {triage,cleanFactors,fallback,statuses,escalationPolicy} from './core.mjs';
const security={'X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','X-Frame-Options':'DENY','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"};
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{...security,'Content-Type':'application/json'}});
const fail=(status,message)=>{throw Object.assign(new Error(message),{status})};
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const now=()=>new Date().toISOString();
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);
async function readBody(req){
 if(!req.headers.get('content-type')?.includes('application/json'))fail(415,'Use JSON content');
 const reader=req.body?.getReader(); if(!reader)fail(400,'Missing request body');
 let total=0,chunks=[];
 while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>24000){await reader.cancel();fail(413,'Message too large');}chunks.push(value);}
 const bytes=new Uint8Array(total);let p=0;for(const c of chunks){bytes.set(c,p);p+=c.length;}
 try{const value=JSON.parse(new TextDecoder().decode(bytes));if(!value||Array.isArray(value)||typeof value!=='object')throw new Error();return value;}catch{fail(400,'Invalid JSON object');}
}
async function identity(req,env){
 const session=await supportSession(req,env);
 if(!session.user)fail(401,'Sign in with your support staff account');
 return session.user;
}
async function getConversation(db,id,owner){
 const c=await stmt(db,'SELECT * FROM conversations WHERE id=? AND owner=?',id,owner).first();
 if(!c)fail(404,'Conversation not found');return c;
}
async function sendMessage(req,env,user){
 const b=await readBody(req);
 if(!b||typeof b.message!=='string'||!b.message.trim()||b.message.length>6000)fail(422,'Enter a message of up to 6,000 characters');
 if(!uuid(b.request_id)||!uuid(b.conversation_id))fail(422,'Valid conversation and request IDs are required');
 const requestId=user.id+':'+b.request_id;
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(b))))).map(v=>v.toString(16).padStart(2,'0')).join('');
 const cached=await stmt(env.DB,'SELECT * FROM requests WHERE id=? AND owner=?',requestId,user.id).first();
 if(cached){
 if(cached.fingerprint!==hash)fail(409,'Request ID was already used for different content');
 if(cached.response)return json(JSON.parse(cached.response));
 if((cached.lease_until||new Date(Date.parse(cached.created_at)+120000).toISOString())>now())fail(409,'That message is still processing. Retry the same request after two minutes if needed.');
 }
 const count=await stmt(env.DB,'SELECT count(*) AS n FROM requests WHERE owner=? AND created_at>?',user.id,new Date(Date.now()-60000).toISOString()).first();
 if(count.n>=12)fail(429,'Please wait a minute before sending more messages');
 const attempt=crypto.randomUUID(),reservedAt=now(),lease=new Date(Date.now()+120000).toISOString();
 const reserved=cached
 ?await stmt(env.DB,`UPDATE requests SET attempt=?,lease_until=? WHERE id=? AND fingerprint=? AND response IS NULL AND COALESCE(lease_until,strftime('%Y-%m-%dT%H:%M:%fZ',created_at,'+2 minutes'))<=?`,attempt,lease,requestId,hash,reservedAt).run()
 :await stmt(env.DB,'INSERT OR IGNORE INTO requests(id,owner,fingerprint,response,created_at,attempt,lease_until) VALUES(?,?,?,NULL,?,?,?)',requestId,user.id,hash,reservedAt,attempt,lease).run();
 if(!reserved.meta.changes)fail(409,'Message is already processing');
 try{
 const conv=await getConversation(env.DB,b.conversation_id,user.id);
 const hist=await stmt(env.DB,'SELECT role,content FROM messages WHERE conversation_id=? AND internal=0 ORDER BY created_at DESC,rowid DESC LIMIT 8',conv.id).all();
 const existing=await stmt(env.DB,'SELECT * FROM tickets WHERE conversation_id=? AND owner=?',conv.id,user.id).first();
 const pack=await publishedKnowledge(env.DB),policy=escalationPolicy(b.message);
 const requestHuman=b.request_human===true||policy.reason==='customer_request';
 const humanMode=requestHuman||(existing&&existing.handoff_state!=='none');
 const {diagnosis:d,degraded,outcome}=humanMode?{diagnosis:fallback(b.message,pack.entries),degraded:false,outcome:'human_waiting'}:await answerQuestion(b.message,hist.results.reverse(),env,pack,prompt);
 const supplied=Object.fromEntries(Object.entries(b.factors||{}).filter(([k,v])=>v!=='unknown'&&!(k==='risk'&&v==='none')));
 const factors=cleanFactors({...d.factors,...supplied});
 if(policy.risk!=='none')factors.risk=policy.risk;
 const t=triage(factors),refs=references(d.knowledge_ids,pack);
 // Escalation is explicit even if the model says an answer was sufficient.
 const handoffNeeded=humanMode||policy.required||t.severity<=2||degraded||d.needs_ticket;
 const handoffState=handoffNeeded?(existing?.handoff_state==='active'?'active':'requested'):'none';
 const answer=humanMode?(handoffState!=='active'&&(requestHuman||existing?.handoff_state==='resolved')?'Your request is in the human support queue. No one has joined yet; replies will appear here. You can add more details while you wait.':null):d.answer;
 if(handoffNeeded)d.next_action='Staff review required. Join the conversation and review the reported issue.';
 const needs=existing||handoffNeeded||b.create_ticket===true;
 const ticketId=existing?.id||(needs?'TKT-'+crypto.randomUUID().toUpperCase():null);
 const result={answer,sources:humanMode?[]:refs,degraded,handoff_state:handoffState,conversation_id:conv.id,ticket_id:ticketId,knowledge_version:pack.id,answer_kind:humanMode?'system':degraded?'fallback':'ai',ticket_notice:ticketId?`${existing?'Updated':'Created'} ${ticketId}. Saved for support review; no email has been sent.`:null};
 const stamp=now(),runId=crypto.randomUUID(),messageId=answer?crypto.randomUUID():null;
 // One D1 transaction: both the conversation and ticket snapshot must still match.
 const batch=[stmt(env.DB,`UPDATE conversations SET version=version+1,last_request=? WHERE id=? AND version=?
 AND EXISTS(SELECT 1 FROM requests WHERE id=? AND attempt=? AND response IS NULL AND lease_until>?)
 AND ${existing?'EXISTS(SELECT 1 FROM tickets WHERE id=? AND version=?)':'NOT EXISTS(SELECT 1 FROM tickets WHERE conversation_id=?)'}`,
 attempt,conv.id,conv.version,requestId,attempt,stamp,...(existing?[existing.id,existing.version]:[conv.id]))];
 const gate='(SELECT last_request FROM conversations WHERE id=?)=?';
 if(needs){
 if(existing){batch.push(stmt(env.DB,`UPDATE tickets SET diagnosis=?,factors=?,severity=CASE WHEN ? THEN severity ELSE min(severity,?) END,severity_reason=CASE WHEN ?=0 AND ?<=severity THEN ? ELSE severity_reason END,updated_at=?,version=version+1,handoff_state=?,handoff_requested_at=CASE WHEN ?='requested' AND handoff_state IN ('none','resolved') THEN ? ELSE handoff_requested_at END,status=CASE WHEN status='resolved' THEN 'open' WHEN status='waiting_on_customer' THEN 'in_progress' ELSE status END WHERE id=? AND ${gate}`,
 JSON.stringify({...d,sources:refs,knowledge_version:pack.id,triage:t}),JSON.stringify(factors),humanMode&&policy.risk==='none'?1:0,t.severity,humanMode&&policy.risk==='none'?1:0,t.severity,t.reason,stamp,handoffState,handoffState,stamp,ticketId,conv.id,attempt));}
 else batch.push(stmt(env.DB,`INSERT INTO tickets(id,conversation_id,owner,subject,description,area,status,severity,severity_reason,factors,diagnosis,assignee,created_at,updated_at,version,handoff_state,handoff_requested_at) SELECT ?,?,?,?,?,?,'open',?,?,?,?, '',?,?,1,?,? WHERE ${gate}`,ticketId,conv.id,user.id,d.subject||b.message.slice(0,100),b.message,d.area,t.severity,t.reason,JSON.stringify(factors),JSON.stringify({...d,sources:refs,knowledge_version:pack.id,triage:t}),stamp,stamp,handoffState,handoffState==='requested'?stamp:null,conv.id,attempt));
 const event=(kind,details,metadata={})=>stmt(env.DB,`INSERT INTO events(id,ticket_id,actor,kind,details,metadata,created_at) SELECT ?,?,?,?,?,?,? WHERE ${gate}`,crypto.randomUUID(),ticketId,user.id,kind,details,JSON.stringify(metadata),stamp,conv.id,attempt);
 batch.push(event(existing?'customer_message':'ticket_created',existing?'Customer added a message':'Ticket created: '+t.reason,{recommendation:t,factors,knowledge_version:pack.id}));
 if(handoffState==='requested'&&(!existing||['none','resolved'].includes(existing.handoff_state)))batch.push(event('handoff_requested','Human support requested',{reason:policy.reason||outcome}));
 if(existing?.status==='resolved')batch.push(event('ticket_reopened','Customer replied after resolution'));
 }
 batch.push(stmt(env.DB,`INSERT INTO messages(id,conversation_id,ticket_id,owner,role,content,internal,created_at,author_kind) SELECT ?,?,?,?,?,?,0,?,'customer' WHERE ${gate}`,crypto.randomUUID(),conv.id,ticketId,user.id,'user',b.message,stamp,conv.id,attempt));
 if(answer)batch.push(stmt(env.DB,`INSERT INTO messages(id,conversation_id,ticket_id,owner,role,content,internal,created_at,author_kind,answer_run_id) SELECT ?,?,?,?,?,?,0,?,?,? WHERE ${gate}`,messageId,conv.id,ticketId,user.id,'assistant',answer,stamp,result.answer_kind,runId,conv.id,attempt));
 batch.push(stmt(env.DB,`INSERT INTO answer_runs(id,conversation_id,message_id,knowledge_version,knowledge_hash,provenance,outcome,model,triage,created_at) SELECT ?,?,?,?,?,?,?,?,?,? WHERE ${gate}`,runId,conv.id,messageId,pack.id,pack.hash,JSON.stringify(humanMode?[]:refs),outcome,outcome==='ai_answer'?(env.OPENAI_MODEL||'gpt-6-luna'):null,JSON.stringify({recommendation:t,factors}),stamp,conv.id,attempt));
 batch.push(stmt(env.DB,`UPDATE requests SET response=? WHERE id=? AND attempt=? AND ${gate}`,JSON.stringify(result),requestId,attempt,conv.id,attempt));
 const outcomeBatch=await env.DB.batch(batch);
 if(!outcomeBatch[0].meta.changes)fail(409,'Conversation or ticket changed; reload it before retrying');
 return json(result);
 }catch(e){await stmt(env.DB,'DELETE FROM requests WHERE id=? AND attempt=? AND response IS NULL',requestId,attempt).run();throw e;}
}
async function handler(req,env,state){
 const u=new URL(req.url);let p=u.pathname;
 if(p==='/owner-access'&&req.method==='GET')return new Response(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Opening your support desk</title><p id="message">Opening your private support desk…</p><script>
const token=location.hash.slice(1);history.replaceState(null,'','/owner-access');
fetch('/api/auth/temporary',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token})}).then(async r=>{if(r.ok)location.replace('/');else document.getElementById('message').textContent='This private access link is invalid or expired.'}).catch(()=>document.getElementById('message').textContent='Could not connect. Please try again.');
</script>`,{headers:{...security,'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer'}});
 if(p==='/operations'&&req.method==='GET'){await identity(req,env);return new Response(operationsHtml,{headers:{...security,'Content-Type':'text/html; charset=utf-8'}});}
 if(p==='/health')return json({status:'ok'});
 if((p==='/'||p==='/sign-in')&&req.method==='GET'){
 if(p==='/sign-in')return new Response(loginHtml,{headers:{...security,'Content-Type':'text/html; charset=utf-8'}});
 const session=await supportSession(req,env);
 if(!session.user)return new Response(null,{status:302,headers:{...security,Location:'/sign-in'}});
 return new Response(html,{headers:{...security,'Content-Type':'text/html; charset=utf-8'}});
 }
 if(p==='/staff-login'&&req.method==='GET'){
 const session=await supportSession(req,env);
 if(!session.user)fail(401,'Support staff authentication is required');
 return new Response(null,{status:302,headers:{...security,Location:'/', 'Set-Cookie':supportCookie(readSupportToken(req),session.expiresAt)}});
 }
 if(!p.startsWith('/api/'))return json({error:'Not found'},404);
 if(!env.DB)fail(503,'Database is not configured');
 if(!['GET','HEAD'].includes(req.method)){const origin=req.headers.get('origin');if(origin&&origin!==u.origin)fail(403,'Origin not allowed');}
 if(p==='/api/auth/temporary'&&req.method==='POST'){
 const {token}=await readBody(req);const session=await temporarySession(token,env);
 if(!session.user)fail(401,'Private access link is invalid or expired');
 const response=json({authenticated:true});response.headers.set('Set-Cookie',temporaryCookie(token,session.expiresAt));return response;
 }
 if(p==='/api/auth/sign-in'&&req.method==='POST')fail(410,'Use independent support staff sign-in at /staff-login');
 if(p==='/api/auth/sign-out'&&req.method==='POST'){
 const response=json({authenticated:false,sign_out_url:'/cdn-cgi/access/logout'});for(const cookie of clearSupportCookies)response.headers.append('Set-Cookie',cookie);return response;
 }
 let user;
 if(p.startsWith('/api/bridge/')){
 const supplied=req.headers.get('x-studio-bridge-secret')||'';
 if(!env.STUDIO_BRIDGE_SECRET||supplied.length>512)fail(401,'Invalid service credentials');
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(env.STUDIO_BRIDGE_SECRET),{name:'HMAC',hash:'SHA-256'},false,['sign','verify']);
 const signature=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(env.STUDIO_BRIDGE_SECRET));
 if(!await crypto.subtle.verify('HMAC',key,signature,new TextEncoder().encode(supplied)))fail(401,'Invalid service credentials');
 const customer=req.headers.get('x-studio-customer-id');if(!uuid(customer))fail(401,'Valid customer identity required');
 p=p.replace('/api/bridge/','/api/');
 if(!/^\/api\/(conversations(?:\/[a-f0-9-]+)?|messages|tickets(?:\/TKT-[A-Z0-9-]+)?)$/.test(p)||!['GET','POST'].includes(req.method))fail(403,'Customer operation not allowed');
 user={id:'studio:'+customer,email:'',staff:false};
 }else user=await identity(req,env);
 if(p==='/api/evaluation'&&req.method==='GET'){if(!user.staff)fail(403,'Support access required');const active=await publishedKnowledge(env.DB);return json({report:evaluationReport,questions:evaluationQuestions,active_knowledge_version:active.id,stale:evaluationReport.knowledge_sha256!==active.hash});}
 if(p==='/api/operations'&&req.method==='GET'){
 if(!user.staff)fail(403,'Support access required');
 const until=u.searchParams.get('until')||now(),from=u.searchParams.get('from')||new Date(Date.now()-30*86400000).toISOString();
 if(!/^\d{4}-\d{2}-\d{2}T/.test(from)||!/^\d{4}-\d{2}-\d{2}T/.test(until)||!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(until))||Date.parse(from)>=Date.parse(until)||Date.parse(until)-Date.parse(from)>366*86400000)fail(422,'Choose an ISO date window of up to 366 days');
 return json(await operations(env.DB,new Date(from).toISOString(),new Date(until).toISOString()));
 }
 if(p==='/api/knowledge'||p.startsWith('/api/knowledge/'))return json(await knowledgeRoute(req,env.DB,user,p,readBody));
 if(p==='/api/me'&&req.method==='GET'){
 return json({...user,ai_ready:!!env.OPENAI_API_KEY,model:env.OPENAI_MODEL||'gpt-6-luna'});
 }
 if(p==='/api/conversations'&&req.method==='POST'){const id=crypto.randomUUID();await stmt(env.DB,'INSERT INTO conversations(id,owner,version,created_at) VALUES(?,?,0,?)',id,user.id,now()).run();return json({id},201);}
 if(p.startsWith('/api/conversations/')&&req.method==='GET'){
 const id=p.split('/')[3];await getConversation(env.DB,id,user.id);const ms=await stmt(env.DB,'SELECT id,role,content,created_at,author_kind FROM messages WHERE conversation_id=? AND internal=0 ORDER BY created_at,rowid',id).all();const t=await stmt(env.DB,'SELECT id,handoff_state,status,assignee FROM tickets WHERE conversation_id=? AND owner=?',id,user.id).first();return json({messages:ms.results,ticket_id:t?.id||null,...handoffView(t)});
 }
 if(p==='/api/messages'&&req.method==='POST')return sendMessage(req,env,user);
 if(p==='/api/tickets'&&req.method==='GET'){
 const staff=u.searchParams.get('queue')==='true';if(staff&&!user.staff)fail(403,'Support access required');
 const rows=await stmt(env.DB,staff?"SELECT t.*,(SELECT role FROM messages WHERE conversation_id=t.conversation_id AND internal=0 AND author_kind<>'system' ORDER BY created_at DESC,rowid DESC LIMIT 1) AS latest_role FROM tickets t ORDER BY CASE WHEN handoff_state='requested' THEN 0 ELSE 1 END,severity,updated_at DESC LIMIT 200":'SELECT * FROM tickets WHERE owner=? ORDER BY updated_at DESC LIMIT 200',...(staff?[]:[user.id])).all();return json({tickets:user.staff?rows.results:rows.results.map(customerTicket)});
 }
 const review=p.match(/^\/api\/tickets\/(TKT-[A-Z0-9-]+)\/triage-review$/);
 if(review&&req.method==='POST'){
 if(!user.staff)fail(403,'Support access required');
 const b=await readBody(req),ticket=await stmt(env.DB,'SELECT * FROM tickets WHERE id=?',review[1]).first();
 if(!ticket)fail(404,'Ticket not found');
 if(![1,2,3,4].includes(b.reference_severity)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>2000||b.version!==ticket.version)fail(b.version!==ticket.version?409:422,'Provide current ticket version, reviewed severity and rationale');
 const recommendation=triage(JSON.parse(ticket.factors));
 const metadata={recommendation,reference_severity:b.reference_severity,disagrees:recommendation.severity!==b.reference_severity,reason:b.reason,ticket_version:ticket.version};
 const result=await stmt(env.DB,"INSERT INTO events(id,ticket_id,actor,kind,details,metadata,created_at) SELECT ?,?,?,'triage_reviewed',?,?,? WHERE EXISTS(SELECT 1 FROM tickets WHERE id=? AND version=?)",crypto.randomUUID(),ticket.id,user.id,'Triage reviewed: '+b.reason,JSON.stringify(metadata),now(),ticket.id,ticket.version).run();
 if(!result.meta.changes)fail(409,'Ticket changed; review the latest facts');
 return json(metadata);
 }
 const match=p.match(/^\/api\/tickets\/(TKT-[A-Z0-9-]+)$/);
 if(match){
 const ticket=await stmt(env.DB,'SELECT * FROM tickets WHERE id=?',match[1]).first();if(!ticket||(!user.staff&&ticket.owner!==user.id))fail(404,'Ticket not found');
 if(req.method==='GET'){
 const msgs=await stmt(env.DB,'SELECT id,role,content,internal,created_at,author_kind,answer_run_id FROM messages WHERE conversation_id=? AND (?=1 OR internal=0) ORDER BY created_at,rowid',ticket.conversation_id,user.staff?1:0).all();
 const ev=user.staff?await stmt(env.DB,'SELECT * FROM events WHERE ticket_id=? ORDER BY created_at,rowid',ticket.id).all():{results:[]};
 const runs=user.staff?await stmt(env.DB,'SELECT * FROM answer_runs WHERE conversation_id=? ORDER BY created_at,rowid',ticket.conversation_id).all():{results:[]};
 return json({ticket:user.staff?ticket:customerTicket(ticket),...handoffView(ticket),messages:msgs.results,events:ev.results,answer_runs:runs.results});
 }
 if(req.method==='PATCH'){
 if(!user.staff)fail(403,'Support access required');const b=await readBody(req);
 if(b.version!==ticket.version)fail(409,'Ticket changed. Reload before saving');
 if(!statuses.includes(b.status)||![1,2,3,4].includes(b.severity)||typeof b.assignee!=='string'||b.assignee.length>120||typeof b.note!=='string'||b.note.length>6000)fail(422,'Invalid ticket update');
 if(b.severity!==ticket.severity&&!b.note.trim())fail(422,'Add a reason when overriding severity');
 if(b.handoff_state!==undefined&&!['active'].includes(b.handoff_state))fail(422,'Invalid handoff transition');
 const nextHandoff=b.status==='resolved'?'resolved':(b.handoff_state==='active'||(b.internal===false&&b.note.trim()))?'active':ticket.status==='resolved'?'requested':ticket.handoff_state;
 const stamp=now(),note=b.note.trim(),updateId=crypto.randomUUID();
 const gate='(SELECT last_update FROM tickets WHERE id=?)=?';
 const batch=[stmt(env.DB,'UPDATE conversations SET version=version+1,last_request=? WHERE id=? AND EXISTS(SELECT 1 FROM tickets WHERE id=? AND version=?)',updateId,ticket.conversation_id,ticket.id,ticket.version),
 stmt(env.DB,`UPDATE tickets SET handoff_state=?,status=?,severity=?,severity_reason=?,assignee=?,updated_at=?,version=version+1,last_update=? WHERE id=? AND version=? AND (SELECT last_request FROM conversations WHERE id=?)=?`,nextHandoff,b.status,b.severity,b.severity!==ticket.severity?'Support override: '+note:ticket.severity_reason,b.assignee,stamp,updateId,ticket.id,ticket.version,ticket.conversation_id,updateId)];
 const event=(kind,details,metadata={})=>stmt(env.DB,`INSERT INTO events(id,ticket_id,actor,kind,details,metadata,created_at) SELECT ?,?,?,?,?,?,? WHERE ${gate}`,crypto.randomUUID(),ticket.id,user.id,kind,details,JSON.stringify(metadata),stamp,ticket.id,updateId);
 batch.push(event('ticket_updated',`Status: ${b.status}; severity: P${b.severity}; assignee: ${b.assignee||'Unassigned'}${note?'; '+note:''}`,{from:ticket.status,to:b.status,previous_severity:ticket.severity,severity:b.severity,internal:b.internal!==false}));
 if(ticket.status!=='resolved'&&b.status==='resolved')batch.push(event('ticket_resolved','Staff marked ticket resolved'));
 if(ticket.status==='resolved'&&b.status!=='resolved')batch.push(event('ticket_reopened','Staff reopened ticket'));
 if(ticket.handoff_state!=='active'&&nextHandoff==='active')batch.push(event('handoff_joined','Staff joined human support'));
 if(ticket.handoff_state!=='requested'&&nextHandoff==='requested')batch.push(event('handoff_requested','Staff requested human support'));
 if(b.severity!==ticket.severity)batch.push(event('severity_overridden','Staff overrode severity',{previous:ticket.severity,severity:b.severity,reason:note}));
 const ownershipChanged=b.assignee!==ticket.assignee;
 if(ownershipChanged){
 const notice=b.assignee?'A support person is assigned to this ticket. Staff replies will appear here; no response time is guaranteed.':'This ticket is currently unassigned and remains in the support queue.';
 batch.push(event('ownership_changed','Support ownership changed',{assigned:!!b.assignee}));
 batch.push(stmt(env.DB,`INSERT INTO messages(id,conversation_id,ticket_id,owner,role,content,internal,created_at,author_kind) SELECT ?,?,?,?,?,?,0,?,'system' WHERE ${gate}`,crypto.randomUUID(),ticket.conversation_id,ticket.id,ticket.owner,'assistant',notice,stamp,ticket.id,updateId));
 }
 if(note)batch.push(stmt(env.DB,`INSERT INTO messages(id,conversation_id,ticket_id,owner,role,content,internal,created_at,author_kind) SELECT ?,?,?,?,?,?,?,?,'staff' WHERE ${gate}`,crypto.randomUUID(),ticket.conversation_id,ticket.id,ticket.owner,'support',note,b.internal===false?0:1,stamp,ticket.id,updateId));
 const done=await env.DB.batch(batch);if(!done[1].meta.changes)fail(409,'Ticket changed. Reload before saving');return json({ok:true});
 }
 }
 return json({error:'Not found'},404);
}
export default {async fetch(req,env){
 const state={cookies:[]};let response;
 try{response=await handler(req,env,state);}catch(e){if(!e.status)console.error(JSON.stringify({event:'request_failed',type:e.name||'Error'}));response=json({error:e.status?e.message:'Request could not be completed. Please retry.'},e.status||500);}
 for(const c of state.cookies)response.headers.append('Set-Cookie',c);
 return response;
}};
