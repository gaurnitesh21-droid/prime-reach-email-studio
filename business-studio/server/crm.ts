// All calls enter through the authenticated, origin-checked API handler.
type Actor={id:string;role:string};
type Row=Record<string,unknown>;
type Kind='accounts'|'contacts'|'deals'|'activities';
const specs={
 accounts:{fields:['name','country','website','industry'],required:'name'},
 contacts:{fields:['name','account_id','email','phone','title'],required:'name'},
 deals:{fields:['title','account_id','contact_id','stage_id','currency','value_minor','expected_close','notes'],required:'title'},
 activities:{fields:['title','kind','account_id','contact_id','deal_id','lead_id','due_at','notes','completed_at'],required:'title'}
} as const;
const elevated=(u:Actor)=>u.role==='admin'||u.role==='manager';
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}});
class Problem extends Error{constructor(message:string,public status=400){super(message)}}
const fail=(m:string,s=400):never=>{throw new Problem(m,s)};
const id=()=>crypto.randomUUID();
const currencies:Record<string,number>={INR:2,USD:2,EUR:2,GBP:2,AED:2,SAR:2,QAR:2,OMR:3,KWD:3,BHD:3,JPY:0,CNY:2,CAD:2,AUD:2,SGD:2,ZAR:2,BDT:2,NPR:2,LKR:2,KES:2,GHS:2,NGN:2};
function obj(x:unknown):Row{if(!x||typeof x!=='object'||Array.isArray(x))return fail('Invalid request');return x as Row}
function str(x:unknown,max=250,required=false):string{if(typeof x!=='string'||x.length>max||(required&&!x.trim()))return fail('Invalid text field');return x.trim()}
function ref(x:unknown):string|null{if(x===null||x===undefined||x==='')return null;if(typeof x!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(x))return fail('Invalid reference');return x}
function version(x:unknown):number{if(typeof x!=='number'||!Number.isSafeInteger(x)||x<1)return fail('Version required');return x}
function date(x:unknown,datetime=false):string|null{if(x===null||x===undefined||x==='')return null;const s=str(x,40);if(datetime){if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)||!Number.isFinite(Date.parse(s)))return fail('Invalid UTC date/time');return new Date(s).toISOString()}if(!/^\d{4}-\d\d-\d\d$/.test(s)||!Number.isFinite(Date.parse(s))||new Date(s).toISOString().slice(0,10)!==s)return fail('Invalid date');return s}
function money(currency:unknown,value:unknown){const c=str(currency,3,true).toUpperCase();if(!Object.hasOwn(currencies,c))return fail('Unsupported currency');if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>1e12)return fail('Invalid amount in minor units');return {currency:c,value_minor:value}}
function clean(kind:Kind,b:Row,partial=false):Row{
 const spec=specs[kind],v:Row={};
 for(const k of spec.fields){
  if(partial&&!(k in b))continue;
  const x=b[k];
  if(k.endsWith('_id'))v[k]=ref(x);
  else if(k==='due_at'||k==='completed_at')v[k]=date(x,true);
  else if(k==='expected_close')v[k]=date(x);
  else if(k==='value_minor')v[k]=x??0;
  else if(k==='currency')v[k]=str(x??'INR',3,true).toUpperCase();
  else v[k]=str(x??'',k==='notes'?4000:250,k===spec.required||k==='kind');
 }
 if(kind==='contacts'&&v.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v.email)))fail('Invalid email');
 if(kind==='accounts'&&v.website&&!/^https?:\/\/[^\s]+$/i.test(String(v.website)))fail('Website must start with http:// or https://');
 return v;
}
async function scoped(db:D1Database,u:Actor,table:Kind|'leads',rid:unknown,active=true){const r=ref(rid);if(!r)return null;const row=await db.prepare('SELECT * FROM '+table+' WHERE id=? AND (?=1 OR owner_id=?)'+(active?' AND archived_at IS NULL':'')).bind(r,elevated(u)?1:0,u.id).first<Row>();if(!row)return fail('Record not found or unavailable',404);return row}
async function relations(db:D1Database,u:Actor,kind:Kind,v:Row,existing?:Row){
 const links:Row[]=[];
 for(const [field,table] of [['account_id','accounts'],['contact_id','contacts'],['deal_id','deals'],['lead_id','leads']] as const){
  if(!v[field])continue;
  const link=await scoped(db,u,table,v[field],!existing||existing[field]!==v[field]);if(link)links.push(link);
 }
 const owner=String(existing?.owner_id??links[0]?.owner_id??u.id);
 if(links.some(l=>l.owner_id!==owner))fail('Linked records must have the same owner');
 if(kind==='deals'){
  Object.assign(v,money(v.currency,v.value_minor));
  if(!v.stage_id||!await db.prepare('SELECT s.id FROM stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE s.id=? AND p.archived_at IS NULL').bind(v.stage_id).first())fail('Select a valid stage');
  if(v.contact_id){const c=links.find(l=>l.id===v.contact_id);if(!c||c.account_id!==v.account_id)fail('Contact must belong to the selected company');}
 }
 if(kind==='activities'){
  if(!['call','meeting','task','email','note'].includes(String(v.kind)))fail('Invalid activity type');
  if(['account_id','contact_id','deal_id','lead_id'].filter(k=>v[k]).length>1)fail('Select one activity relationship');
 }
 return owner;
}
const audit=(db:D1Database,u:Actor,action:string,entity:string,rid:string,conditional=false,detail='')=>db.prepare('INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id,detail) SELECT ?,?,?,?,?,?'+(conditional?' WHERE changes()=1':'')).bind(id(),u.id,action,entity,rid,detail);
const entity=(k:Kind)=>({accounts:'account',contacts:'contact',deals:'deal',activities:'activity'}[k]);
function offset(url:URL){const n=Number(url.searchParams.get('offset')||0);return Number.isSafeInteger(n)&&n>=0&&n<=100000?n:0}
async function records(r:Request,db:D1Database,u:Actor,kind:Kind,rid?:string){
 const m=r.method,url=new URL(r.url);
 if(!rid&&m==='GET'){
  const off=offset(url),q=str(url.searchParams.get('q')||'',250),searchFields={accounts:['name','country','website','industry'],contacts:['name','email','phone','title'],deals:['title','notes','currency'],activities:['title','notes','kind']}[kind];
  const expression=searchFields.map(f=>"coalesce("+f+",'')").join("||' '||");
  const rows=await db.prepare('SELECT * FROM '+kind+' WHERE archived_at IS NULL AND (?=1 OR owner_id=?) AND instr(lower('+expression+'),lower(?))>0 ORDER BY created_at DESC,id LIMIT 201 OFFSET ?').bind(elevated(u)?1:0,u.id,q,off).all<Row>();
  return json({items:rows.results.slice(0,200),next:rows.results.length>200?off+200:null});
 }
 if(!rid&&m==='POST'){
  const b=obj(await r.json()),v=clean(kind,b),owner=await relations(db,u,kind,v),rid=id(),keys=Object.keys(v);
  await db.batch([db.prepare('INSERT INTO '+kind+'(id,owner_id,'+keys.join(',')+') VALUES ('+Array(keys.length+2).fill('?').join(',')+')').bind(rid,owner,...keys.map(k=>v[k])),audit(db,u,'create',entity(kind),rid)]);
  return json({id:rid},201);
 }
 if(rid&&m==='PATCH'){
  const b=obj(await r.json()),ver=version(b.version),old=await scoped(db,u,kind,rid);
  if(!old||old.version!==ver)return fail('Record changed. Refresh and retry.',409);
  if('archive' in b&&typeof b.archive!=='boolean')fail('Invalid archive flag');
  const v=clean(kind,b,true),keys=Object.keys(v);
  if(b.archive===true&&keys.length)fail('Archive must be a separate action');
  if(!keys.length&&b.archive!==true)fail('No changes');
  if(keys.length)await relations(db,u,kind,{...old,...v},old);
  const assignments=keys.map(k=>k+'=?');if(b.archive===true)assignments.push('archived_at=CURRENT_TIMESTAMP');
  const action=b.archive===true?'archive':kind==='deals'&&'stage_id' in v&&v.stage_id!==old.stage_id?'stage_change':kind==='activities'&&'completed_at' in v&&v.completed_at!==old.completed_at?(v.completed_at?'complete':'reopen'):'update';
  let detail='';if(action==='stage_change'){const [from,to]=await Promise.all([db.prepare('SELECT name FROM stages WHERE id=?').bind(old.stage_id).first<{name:string}>(),db.prepare('SELECT name FROM stages WHERE id=?').bind(v.stage_id).first<{name:string}>()]);detail=(from?.name||'Previous stage')+' → '+(to?.name||'New stage')}
  const results=await db.batch([db.prepare('UPDATE '+kind+' SET '+assignments.join(',')+',version=version+1 WHERE id=? AND version=? AND archived_at IS NULL AND (?=1 OR owner_id=?)').bind(...keys.map(k=>v[k]),rid,ver,elevated(u)?1:0,u.id),audit(db,u,action,entity(kind),rid,true,detail)]);
  if(results[0].meta.changes!==1)fail('Record changed. Refresh and retry.',409);
  return json({id:rid});
 }
 return json({error:'Not found'},404);
}
type Stage={id:string;name:string;probability:number;outcome:string};
function stagesInput(raw:unknown):Stage[]{
 if(!Array.isArray(raw)||raw.length<2||raw.length>30)return fail('Use 2–30 stages');
 const stages=raw.map(x=>{const b=obj(x),p=b.probability,outcome=str(b.outcome,8,true);if(typeof p!=='number'||!Number.isInteger(p)||p<0||p>100||!['open','won','lost'].includes(outcome))return fail('Invalid stage probability or outcome');if((outcome==='won'&&p!==100)||(outcome==='lost'&&p!==0))return fail('Won must be 100%; lost must be 0%');return {id:ref(b.id)||id(),name:str(b.name,80,true),probability:p,outcome}});
 if(new Set(stages.map(s=>s.id)).size!==stages.length||new Set(stages.map(s=>s.name.toLowerCase())).size!==stages.length)fail('Duplicate stage');
 if(!stages.some(s=>s.outcome==='open')||!stages.some(s=>s.outcome==='won')||!stages.some(s=>s.outcome==='lost'))fail('Include open, won and lost stages');
 return stages;
}
async function pipelines(r:Request,db:D1Database,u:Actor,rid?:string){
 if(r.method==='GET'&&!rid){const [p,s]=await db.batch<Row>([db.prepare('SELECT id,name,version FROM pipelines WHERE archived_at IS NULL ORDER BY name'),db.prepare('SELECT s.* FROM stages s JOIN pipelines p ON p.id=s.pipeline_id WHERE p.archived_at IS NULL ORDER BY s.position')]);return json({items:p.results.map(x=>({...x,stages:s.results.filter(y=>y.pipeline_id===x.id)}))})}
 if(!elevated(u))fail('Only managers and admins can configure pipelines',403);
 if(r.method==='POST'&&!rid){
  const b=obj(await r.json()),name=str(b.name,100,true),ss=stagesInput(b.stages).map(s=>({...s,id:id()})),pid=id();
  await db.batch([db.prepare('INSERT INTO pipelines(id,name) VALUES (?,?)').bind(pid,name),...ss.map((s,i)=>db.prepare('INSERT INTO stages(id,pipeline_id,name,position,probability,outcome) VALUES(?,?,?,?,?,?)').bind(s.id,pid,s.name,i+1,s.probability,s.outcome)),audit(db,u,'create','pipeline',pid)]);
  return json({id:pid},201);
 }
 if(r.method==='PUT'&&rid){
  const b=obj(await r.json()),ver=version(b.version),name=str(b.name,100,true),ss=stagesInput(b.stages);
  const existing=await db.prepare('SELECT id FROM stages WHERE pipeline_id=?').bind(rid).all<{id:string}>();
  const oldIds=new Set(existing.results.map(s=>s.id));
  if([...oldIds].some(x=>!ss.some(s=>s.id===x)))fail('Existing stages cannot be deleted; rename or reorder them');
  const token=id(),guard='EXISTS(SELECT 1 FROM pipelines WHERE id=? AND mutation_token=?)';
  const statements=[db.prepare('UPDATE pipelines SET name=?,version=version+1,mutation_token=? WHERE id=? AND version=? AND archived_at IS NULL').bind(name,token,rid,ver),db.prepare('UPDATE stages SET position=position+1000 WHERE pipeline_id=? AND '+guard).bind(rid,rid,token)];
  for(const [i,s] of ss.entries()){
   if(oldIds.has(s.id))statements.push(db.prepare('UPDATE stages SET name=?,position=?,probability=?,outcome=? WHERE id=? AND pipeline_id=? AND '+guard).bind(s.name,i+1,s.probability,s.outcome,s.id,rid,rid,token));
   else statements.push(db.prepare('INSERT INTO stages(id,pipeline_id,name,position,probability,outcome) SELECT ?,?,?,?,?,? WHERE '+guard).bind(id(),rid,s.name,i+1,s.probability,s.outcome,rid,token));
  }
  statements.push(db.prepare('INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id) SELECT ?,?,?,?,? WHERE '+guard).bind(id(),u.id,'configure','pipeline',rid,rid,token));
  const result=await db.batch(statements);if(result[0].meta.changes!==1)fail('Pipeline changed. Refresh and retry.',409);return json({id:rid});
 }
 return json({error:'Not found'},404);
}
async function convert(r:Request,db:D1Database,u:Actor,rid:string){
 const b=obj(await r.json()),l=await scoped(db,u,'leads',rid,false);
 if(!l||l.archived_at)return fail('Lead unavailable',404);
 const prior=await db.prepare('SELECT account_id,contact_id,deal_id FROM lead_conversions WHERE lead_id=?').bind(rid).first();
 if(prior)return json(prior);
 const ver=version(b.version);if(l.version!==ver||l.status!=='qualified')fail('Only current qualified leads can be converted',409);
 const account=ref(b.account_id),name=account?'':str(b.account_name??(l.company||l.name),250,true),aid=account||id(),cid=id();
 if(account){const a=await scoped(db,u,'accounts',account);if(a?.owner_id!==l.owner_id)fail('Account must have the same owner')}
 if(typeof b.create_deal!=='boolean')fail('Choose whether to create a deal');
 const did=b.create_deal?id():null,stage=did?ref(b.stage_id):null,title=did?str(b.deal_title,250,true):null;
 if(did&&!stage)fail('Choose a deal stage');
 const amount=did?money(b.currency,b.value_minor):null;
 try{await db.prepare('INSERT INTO lead_conversions(lead_id,account_id,contact_id,deal_id,actor_id,lead_version,new_account,account_name,deal_title,stage_id,currency,value_minor) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(rid,aid,cid,did,u.id,ver,account?0:1,name,title,stage,amount?.currency??null,amount?.value_minor??null).run()}
 catch(e){const retry=await db.prepare('SELECT account_id,contact_id,deal_id FROM lead_conversions WHERE lead_id=?').bind(rid).first();if(retry)return json(retry);throw e}
 return json({account_id:aid,contact_id:cid,deal_id:did},201);
}
async function timeline(db:D1Database,u:Actor,kind:'accounts'|'contacts'|'deals'|'leads',rid:string){
 const row=await scoped(db,u,kind,rid,false);if(!row)return fail('Not found',404);
 const owner=row.owner_id;
 const predicates={
 accounts:"(a.account_id=? OR a.contact_id IN (SELECT id FROM contacts WHERE account_id=?) OR a.deal_id IN (SELECT id FROM deals WHERE account_id=?) OR a.lead_id IN (SELECT lead_id FROM lead_conversions WHERE account_id=?))",
 contacts:"(a.contact_id=? OR a.deal_id IN (SELECT id FROM deals WHERE contact_id=?) OR a.lead_id IN (SELECT lead_id FROM lead_conversions WHERE contact_id=?))",
 deals:"(a.deal_id=? OR a.lead_id IN (SELECT lead_id FROM deals WHERE id=?))",
 leads:"a.lead_id=?"
 };
 const counts={accounts:4,contacts:3,deals:2,leads:1};
 const activities=await db.prepare('SELECT a.* FROM activities a WHERE a.owner_id=? AND a.archived_at IS NULL AND '+predicates[kind]+' ORDER BY a.created_at DESC,a.id LIMIT 200').bind(owner,...Array(counts[kind]).fill(rid)).all();
 const type=kind==='leads'?'lead':entity(kind);
 const related=kind==='accounts'?" OR (a.entity_type='contact' AND a.entity_id IN (SELECT id FROM contacts WHERE account_id=? AND owner_id=?)) OR (a.entity_type='deal' AND a.entity_id IN (SELECT id FROM deals WHERE account_id=? AND owner_id=?)) OR (a.entity_type='lead' AND a.entity_id IN (SELECT lead_id FROM lead_conversions WHERE account_id=?))":kind==='contacts'?" OR (a.entity_type='deal' AND a.entity_id IN (SELECT id FROM deals WHERE contact_id=? AND owner_id=?)) OR (a.entity_type='lead' AND a.entity_id IN (SELECT lead_id FROM lead_conversions WHERE contact_id=?))":'';
 const params=kind==='accounts'?[rid,owner,rid,owner,rid]:kind==='contacts'?[rid,owner,rid]:[];
 const logs=await db.prepare('SELECT a.action,a.detail,a.entity_type,a.created_at,u.display_name AS actor FROM audit_log a JOIN users u ON u.id=a.actor_id WHERE (a.entity_type=? AND a.entity_id=?)'+related+' ORDER BY a.created_at DESC LIMIT 100').bind(type,rid,...params).all();
 return json({record:row,activities:activities.results,events:logs.results,limit:200});
}
export async function crm(r:Request,db:D1Database,u:Actor):Promise<Response|null>{
 const p=new URL(r.url).pathname;
 try{
  const t=p.match(/^\/api\/(accounts|contacts|deals|leads)\/([a-zA-Z0-9-]{1,80})\/timeline$/);if(t&&r.method==='GET')return await timeline(db,u,t[1] as 'accounts'|'contacts'|'deals'|'leads',t[2]);
  const c=p.match(/^\/api\/leads\/([a-zA-Z0-9-]{1,80})\/convert$/);if(c&&r.method==='POST')return await convert(r,db,u,c[1]);
  const q=p.match(/^\/api\/(accounts|contacts|deals|activities|pipelines)(?:\/([a-zA-Z0-9-]{1,80}))?$/);
  if(!q)return null;
  if(q[1]==='pipelines')return await pipelines(r,db,u,q[2]);
  return await records(r,db,u,q[1] as Kind,q[2]);
 }catch(e){if(e instanceof Problem)return json({error:e.message},e.status);const msg=String(e);if(/active_dependents|linked_deals|stage_outcome_in_use/.test(msg))return json({error:'Resolve linked commercial records before changing this record.'},409);if(/conversion_conflict|invalid_account|invalid_contact|invalid_stage|invalid_activity_link|converted_lead_immutable/.test(msg))return json({error:'Related record changed or is unavailable. Refresh and retry.'},409);if(/constraint/i.test(msg))return json({error:'Record conflicts with existing data.'},409);throw e}
}
