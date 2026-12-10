import baseline from './knowledge.json' with {type:'json'};
import baselineSources from './sources.json' with {type:'json'};
export const BASELINE='baseline-2026-11-23';
export const baselinePack={id:BASELINE,entries:baseline,sources:baselineSources};
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
const reject=(status,message)=>{throw Object.assign(new Error(message),{status});};
export async function digest(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)))),b=>b.toString(16).padStart(2,'0')).join('');}
export function validatePack(entries,sources){
 if(!Array.isArray(entries)||!entries.length||entries.length>40||!Array.isArray(sources)||!sources.length||sources.length>30)return false;
 const ids=new Set(),sourceIds=new Set();
 for(const s of sources){
 if(!s||typeof s.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(s.id)||sourceIds.has(s.id)||typeof s.sha256!=='string'||!/^[a-f0-9]{64}$/.test(s.sha256)||!/^\d{4}-\d{2}-\d{2}$/.test(s.reviewed_on)||typeof s.basis!=='string'||!s.basis.trim()||s.basis.length>500)return false;
 try{const u=new URL(s.url);if(u.protocol!=='https:'||u.username||u.password)return false;}catch{return false;}
 sourceIds.add(s.id);
 }
 for(const k of entries){if(!k||typeof k.id!=='string'||!/^[a-z0-9-]{1,80}$/.test(k.id)||ids.has(k.id)||!sourceIds.has(k.source)||!['title','section','text'].every(p=>typeof k[p]==='string'&&k[p].trim()&&k[p].length<7000))return false;ids.add(k.id);}
 return JSON.stringify({entries,sources}).length<=18000;
}
export async function publishedKnowledge(db){
 const row=await sql(db,'SELECT v.* FROM knowledge_control c JOIN knowledge_versions v ON v.id=c.active_id WHERE c.id=1').first();
 if(!row||row.state!=='published')reject(503,'Published support knowledge is unavailable');
 return {id:row.id,hash:row.content_hash,entries:JSON.parse(row.entries),sources:JSON.parse(row.sources)};
}
export function references(ids,pack){return [...new Set(ids)].map(id=>pack.entries.find(k=>k.id===id)).filter(Boolean).map(k=>({title:k.title,section:k.section,source:k.source,...pack.sources.find(s=>s.id===k.source),id:k.id,version:pack.id}));}
export async function knowledgeRoute(req,db,user,path,body){
 if(!user.staff)reject(403,'Support access required');
 if(path==='/api/knowledge'&&req.method==='GET'){
 const [control,versions,events]=await db.batch([sql(db,'SELECT * FROM knowledge_control WHERE id=1'),sql(db,'SELECT * FROM knowledge_versions ORDER BY created_at DESC,id'),sql(db,'SELECT * FROM knowledge_events ORDER BY created_at DESC,rowid DESC LIMIT 100')]);
 return {control:control.results[0],versions:versions.results,events:events.results};
 }
 if(path==='/api/knowledge'&&req.method==='POST'){
 const b=await body(req);
 if(b.origin!=='human_verified_reference'||!validatePack(b.entries,b.sources)||typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1000)reject(422,'Supply verified reference entries, provenance, origin and a change reason');
 const id=crypto.randomUUID(),stamp=new Date().toISOString(),hash=await digest({entries:b.entries,sources:b.sources});
 await db.batch([sql(db,"INSERT INTO knowledge_versions(id,state,entries,sources,content_hash,author,reason,created_at) VALUES(?,'draft',?,?,?,?,?,?)",id,JSON.stringify(b.entries),JSON.stringify(b.sources),hash,user.id,b.reason,stamp),sql(db,"INSERT INTO knowledge_events(id,version_id,actor,action,reason,created_at) VALUES(?,?,?,'draft',?,?)",crypto.randomUUID(),id,user.id,b.reason,stamp)]);
 return {id,state:'draft'};
 }
 const m=path.match(/^\/api\/knowledge\/([a-z0-9-]+)\/(submit|review|publish|rollback)$/);
 if(!m||req.method!=='POST')reject(404,'Not found');
 const b=await body(req),v=await sql(db,'SELECT * FROM knowledge_versions WHERE id=?',m[1]).first();
 if(!v)reject(404,'Knowledge version not found');
 if(typeof b.reason!=='string'||!b.reason.trim()||b.reason.length>1000)reject(422,'A review or change reason is required');
 const action=m[2],stamp=new Date().toISOString(),token=crypto.randomUUID();
 if(action==='submit'||action==='review'){
 if(b.revision!==v.revision)reject(409,'Knowledge changed; reload before continuing');
 const required=action==='submit'?'draft':'review',next=action==='submit'?'review':'approved';
 if(v.state!==required)reject(409,'Invalid knowledge transition');
 if(action==='review'&&(v.author===user.id||b.verified_references!==true))reject(422,'An independent staff reviewer must verify the source references');
 const batch=await db.batch([sql(db,`UPDATE knowledge_versions SET state=?,reviewer=?,revision=revision+1,last_action=? WHERE id=? AND revision=? AND state=?`,next,action==='review'?user.id:null,token,v.id,v.revision,required),sql(db,'INSERT INTO knowledge_events(id,version_id,actor,action,reason,created_at) SELECT ?,?,?,?,?,? WHERE (SELECT last_action FROM knowledge_versions WHERE id=?)=?',crypto.randomUUID(),v.id,user.id,action,b.reason,stamp,v.id,token)]);
 if(!batch[0].meta.changes)reject(409,'Knowledge changed; reload before continuing');
 return {id:v.id,state:next};
 }
 const c=await sql(db,'SELECT * FROM knowledge_control WHERE id=1').first();
 if(b.control_version!==c.version)reject(409,'Published knowledge changed; reload before continuing');
 if(action==='publish'&&v.state!=='approved')reject(409,'Only independently approved knowledge can be published');
 if(action==='rollback'&&(!v.published_at||v.id===c.active_id))reject(409,'Rollback requires a previously published version');
 const batch=await db.batch([
 sql(db,'UPDATE knowledge_control SET active_id=?,version=version+1,last_action=? WHERE id=1 AND version=?',v.id,token,c.version),
 sql(db,"UPDATE knowledge_versions SET state=?,revision=revision+1 WHERE id=? AND (SELECT last_action FROM knowledge_control WHERE id=1)=?",action==='rollback'?'rolled_back':'superseded',c.active_id,token),
 sql(db,"UPDATE knowledge_versions SET state='published',published_at=COALESCE(published_at,?),revision=revision+1 WHERE id=? AND (SELECT last_action FROM knowledge_control WHERE id=1)=?",stamp,v.id,token),
 sql(db,'INSERT INTO knowledge_events(id,version_id,actor,action,reason,created_at) SELECT ?,?,?,?,?,? WHERE (SELECT last_action FROM knowledge_control WHERE id=1)=?',crypto.randomUUID(),v.id,user.id,action,b.reason,stamp,token)]);
 if(!batch[0].meta.changes)reject(409,'Published knowledge changed; reload before continuing');
 return {id:v.id,state:'published',control_version:c.version+1};
}
