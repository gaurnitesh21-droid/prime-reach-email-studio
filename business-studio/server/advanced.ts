import {integrationPermissions,integrationDefaults} from './integrations.ts';
import {orderPermissions,orderDefaults} from './orders.ts';
import {piPermissions,piDefaults} from './pi-core.ts';
import {mailPermissions,mailDefaults} from './mail-core.ts';
type Actor={id:string;role:string};
type Row=Record<string,unknown>;
const uid=()=>crypto.randomUUID();
const elevated=(u:Actor)=>['admin','manager'].includes(u.role);
const crmRole=(u:Actor)=>['admin','manager','sales'].includes(u.role);
export const permissions=['lead.write','lead.archive','lead.convert','lead.assign','account.write','contact.write','deal.write','activity.write','record.restore','pipeline.configure','data.import','data.export','report.view','target.manage','workflow.manage','field.manage',...mailPermissions,...piPermissions,...orderPermissions,...integrationPermissions] as const;
type Permission=typeof permissions[number];
const managerOnly=new Set<Permission>(['lead.assign','pipeline.configure','target.manage','workflow.manage','field.manage']);
export function defaults(role:string):Record<Permission,boolean>{return Object.fromEntries(permissions.map(p=>[p,p.startsWith('integration.')?integrationDefaults(role)[p]:p.startsWith('order.')?orderDefaults(role)[p]:p.startsWith('pi.')?piDefaults(role)[p]:p.startsWith('mail.')?mailDefaults(role)[p]:role==='admin'||role==='manager'||(role==='sales'&&!managerOnly.has(p))])) as Record<Permission,boolean>}
export async function policy(db:D1Database,u:Actor){const result=defaults(u.role);if(u.role==='manager'||u.role==='sales'){const rows=await db.prepare('SELECT permission,allowed FROM role_permissions WHERE role=?').bind(u.role).all<{permission:Permission;allowed:number}>();for(const r of rows.results)if(permissions.includes(r.permission))result[r.permission]=result[r.permission]&&r.allowed===1}return result}
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
class Problem extends Error{constructor(message:string,public status=400){super(message)}}
function fail(message:string,status=400):never{throw new Problem(message,status)}
function object(x:unknown):Row{if(!x||typeof x!=='object'||Array.isArray(x))return fail('Invalid request');return x as Row}
function str(x:unknown,max=250,required=false):string{if(typeof x!=='string'||x.length>max||(required&&!x.trim()))return fail('Invalid text');return x.trim()}
function ver(x:unknown){if(typeof x!=='number'||!Number.isSafeInteger(x)||x<1)return fail('Version required');return x}
function integer(x:unknown,min:number,max:number){if(typeof x!=='number'||!Number.isSafeInteger(x)||x<min||x>max)return fail('Invalid number');return x}
function ref(x:unknown){const s=str(x,80,true);if(!/^[a-zA-Z0-9-]+$/.test(s))return fail('Invalid ID');return s}
function bool(x:unknown){if(typeof x!=='boolean')return fail('Invalid flag');return x?1:0}
function need(p:Record<Permission,boolean>,key:Permission){if(!p[key])fail('Permission denied: '+key,403)}
const audit=(db:D1Database,u:Actor,action:string,entity:string,id:string,detail='',conditional=false)=>db.prepare('INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id,detail) SELECT ?,?,?,?,?,?'+(conditional?' WHERE changes()=1':'')).bind(uid(),u.id,action,entity,id,detail);
const roleList=['admin','manager','sales','accounts'];
const leadKeys=['name','company','email','country','source','status','notes'] as const;
const statuses=['new','contacted','qualified','unqualified'];
function leadData(b:Row,partial=false){const out:Row={};for(const k of leadKeys){if(partial&&!(k in b))continue;out[k]=str(b[k]??(k==='status'?'new':''),k==='notes'?4000:250,k==='name')}if('status' in out&&!statuses.includes(String(out.status)))fail('Invalid lead status');if(out.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(out.email)))fail('Invalid email');return out}
async function scoped(db:D1Database,u:Actor,table:string,id:string){const row=await db.prepare('SELECT * FROM '+table+' WHERE id=? AND (?=1 OR owner_id=?)').bind(id,elevated(u)?1:0,u.id).first<Row>();if(!row)return fail('Record not found',404);return row}
async function owner(db:D1Database,id:string){if(!await db.prepare("SELECT id FROM users WHERE id=? AND active=1 AND role IN('admin','manager','sales')").bind(id).first())fail('Choose an active CRM user')}
async function custom(db:D1Database,raw:unknown){if(raw===undefined)return [];const values=object(raw),defs=await db.prepare('SELECT * FROM lead_fields WHERE active=1').all<Row>();if(Object.keys(values).length>30)fail('Too many custom fields');return Object.entries(values).map(([key,x])=>{const d=defs.results.find(f=>f.id===key);if(!d)return fail('Unknown or inactive custom field');const value=str(x,1000);if(value&&d.kind==='number'&&(!/^-?\d+(?:\.\d+)?$/.test(value)||!Number.isFinite(Number(value))))fail('Invalid custom number');if(value&&d.kind==='date'&&(!/^\d{4}-\d\d-\d\d$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value))fail('Invalid custom date');if(value&&d.kind==='checkbox'&&!['true','false'].includes(value))fail('Invalid custom checkbox');return [key,value]})}
function insertLead(db:D1Database,u:Actor,b:Row,id:string,ownerId:string){const v=leadData(b);return [db.prepare('INSERT INTO leads(id,name,company,email,country,source,status,owner_id,notes) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,v.name,v.company,v.email,v.country,v.source,v.status,ownerId,v.notes),audit(db,u,'create','lead',id)]}
async function leads(r:Request,db:D1Database,u:Actor,p:Record<Permission,boolean>,tail:string){
 const url=new URL(r.url),m=r.method;
 if(!tail&&m==='GET'){
  const q=str(url.searchParams.get('q')||'',250),status=url.searchParams.get('status')||'all',archived=url.searchParams.get('archived')==='1',off=integer(Number(url.searchParams.get('offset')||0),0,1000000),ownerId=url.searchParams.get('owner')||'',country=url.searchParams.get('country')||'';
  if(status!=='all'&&![...statuses,'converted'].includes(status))fail('Invalid status');
  const where=['(?=1 OR l.owner_id=?)',archived?'l.archived_at IS NOT NULL':'l.archived_at IS NULL'],args:unknown[]=[elevated(u)?1:0,u.id];
  if(status!=='all'){where.push('l.status=?');args.push(status)}if(ownerId){where.push('l.owner_id=?');args.push(ref(ownerId))}if(country){where.push('lower(l.country)=lower(?)');args.push(str(country))}
  if(q){where.push("(instr(lower(l.name||' '||l.company||' '||l.email||' '||l.country||' '||l.source||' '||l.notes),lower(?))>0 OR EXISTS(SELECT 1 FROM lead_field_values f JOIN lead_fields d ON d.id=f.field_id WHERE f.lead_id=l.id AND d.active=1 AND instr(lower(f.value),lower(?))>0))");args.push(q,q)}
  const rows=await db.prepare('SELECT l.*,u.display_name AS owner_name FROM leads l JOIN users u ON u.id=l.owner_id WHERE '+where.join(' AND ')+' ORDER BY l.updated_at DESC,l.id LIMIT 201 OFFSET ?').bind(...args,off).all<Row>();
  return json({items:rows.results.slice(0,200),next:rows.results.length>200?off+200:null});
 }
 if(tail==='export'&&m==='GET'){need(p,'data.export');const rows=await db.prepare('SELECT name,company,email,country,source,status,notes FROM leads WHERE archived_at IS NULL AND (?=1 OR owner_id=?) ORDER BY id LIMIT 5001').bind(elevated(u)?1:0,u.id).all();if(rows.results.length>5000)fail('Export limit 5,000 records; contact administrator for larger export',409);return json({items:rows.results})}
 if(tail==='import'&&m==='POST'){need(p,'data.import');need(p,'lead.write');const b=object(await r.json());if(!Array.isArray(b.rows)||b.rows.length<1||b.rows.length>50)fail('Import 1–50 rows per batch');const statements=b.rows.flatMap(x=>insertLead(db,u,object(x),uid(),u.id));await db.batch(statements);return json({imported:b.rows.length},201)}
 if(!tail&&m==='POST'){need(p,'lead.write');const b=object(await r.json()),id=uid(),ownerId=b.owner_id?ref(b.owner_id):u.id;if(ownerId!==u.id){need(p,'lead.assign');await owner(db,ownerId)}const values=await custom(db,b.custom);await db.batch([...insertLead(db,u,b,id,ownerId),...values.map(([k,v])=>db.prepare('INSERT INTO lead_field_values VALUES(?,?,?)').bind(id,k,v))]);return json({id},201)}
 if(!/^[a-zA-Z0-9-]{1,80}$/.test(tail))return null;
 if(m==='GET'){const l=await scoped(db,u,'leads',tail),values=await db.prepare('SELECT field_id,value FROM lead_field_values WHERE lead_id=?').bind(tail).all<{field_id:string;value:string}>();return json({...l,custom:Object.fromEntries(values.results.map(v=>[v.field_id,v.value]))})}
 if(m==='PATCH'){
  const b=object(await r.json()),v=ver(b.version),l=await scoped(db,u,'leads',tail);if(l.version!==v)fail('Record changed. Refresh and retry.',409);if(l.status==='converted')fail('Converted lead is immutable',409);
  const action=b.restore===true?'restore':b.archive===true?'archive':b.owner_id!==undefined?'assign':'update';
  const fields=leadData(b,true),keys=Object.keys(fields),values=await custom(db,b.custom);
  if(action!=='update'&&(keys.length||values.length||b.custom!==undefined))fail('Use separate record actions');
  if(action==='restore'){need(p,'record.restore');if(!l.archived_at)fail('Record is not archived',409)}
  else if(l.archived_at)fail('Record is archived',409);
  if(action==='archive')need(p,'lead.archive');
  if(action==='assign'){need(p,'lead.assign');await owner(db,ref(b.owner_id))}
  if(action==='update'){need(p,'lead.write');if(!keys.length&&!values.length)fail('No changes')}
  const token=uid(),set=keys.map(k=>k+'=?'),args:unknown[]=keys.map(k=>fields[k]);
  if(action==='restore')set.push('archived_at=NULL');if(action==='archive')set.push('archived_at=CURRENT_TIMESTAMP');if(action==='assign'){set.push('owner_id=?');args.push(b.owner_id)}
  const guard='EXISTS(SELECT 1 FROM leads WHERE id=? AND mutation_token=?)';
  const statements=[db.prepare('UPDATE leads SET '+[...set,'mutation_token=?','version=version+1','updated_at=CURRENT_TIMESTAMP'].join(',')+" WHERE id=? AND version=? AND status<>'converted' AND (?=1 OR owner_id=?)").bind(...args,token,tail,v,elevated(u)?1:0,u.id),audit(db,u,action,'lead',tail,action==='assign'?'Owner changed':'',true)];
  for(const [k,val] of values)statements.push(db.prepare('INSERT INTO lead_field_values(lead_id,field_id,value) SELECT ?,?,? WHERE '+guard+' ON CONFLICT(lead_id,field_id) DO UPDATE SET value=excluded.value').bind(tail,k,val,tail,token));
  const res=await db.batch(statements);if(res[0].meta.changes!==1)fail('Record changed. Refresh and retry.',409);return json({id:tail});
 }
 return null;
}
const kinds=['accounts','contacts','deals','activities'];
async function restore(r:Request,db:D1Database,u:Actor,kind:string,id:string){const b=object(await r.json()),v=ver(b.version),row=await scoped(db,u,kind,id);if(row.version!==v||!row.archived_at)fail('Record changed or not archived',409);for(const [field,table] of [['account_id','accounts'],['contact_id','contacts'],['deal_id','deals'],['lead_id','leads']])if(row[field]){const parent=await scoped(db,u,table,String(row[field]));if(parent.archived_at||parent.owner_id!==row.owner_id)fail('Restore related record first',409)}const result=await db.batch([db.prepare('UPDATE '+kind+' SET archived_at=NULL,version=version+1 WHERE id=? AND version=? AND archived_at IS NOT NULL AND (?=1 OR owner_id=?)').bind(id,v,elevated(u)?1:0,u.id),audit(db,u,'restore',kind.slice(0,-1).replace('activitie','activity'),id,'',true)]);if(result[0].meta.changes!==1)fail('Record changed',409);return json({id})}
async function team(r:Request,db:D1Database,u:Actor,tail:string){if(u.role!=='admin')fail('Administrator required',403);
 if(!tail&&r.method==='GET'){const rows=await db.prepare('SELECT id,email,display_name,role,active,version,created_at,google_sub IS NOT NULL AS connected FROM users ORDER BY email').all();return json({items:rows.results})}
 if(!tail&&r.method==='POST'){const b=object(await r.json()),email=str(b.email,250,true).toLowerCase(),role=str(b.role,20,true),id=uid();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!roleList.includes(role))fail('Invalid email or role');await db.batch([db.prepare('INSERT INTO users(id,email,role) VALUES(?,?,?)').bind(id,email,role),audit(db,u,'invite','user',id)]);return json({id},201)}
 if(tail&&r.method==='PATCH'){const id=ref(tail),b=object(await r.json()),v=ver(b.version),role=str(b.role,20,true),active=bool(b.active);if(id===u.id)fail('You cannot change your own access',409);if(!roleList.includes(role))fail('Invalid role');const result=await db.batch([db.prepare('UPDATE users SET role=?,active=?,version=version+1 WHERE id=? AND version=?').bind(role,active,id,v),audit(db,u,'access_change','user',id,role+(active?' active':' disabled'),true),db.prepare('DELETE FROM sessions WHERE user_id=? AND changes()=1').bind(id)]);if(result[0].meta.changes!==1)fail('User changed. Refresh.',409);return json({id})}
 return null;
}
const currencyCodes=['INR','USD','EUR','GBP','AED','SAR','QAR','OMR','KWD','BHD','JPY','CNY','CAD','AUD','SGD','ZAR','BDT','NPR','LKR','KES','GHS','NGN'];
function month(x:unknown){const s=str(x,7,true);if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(s))fail('Invalid month');return s}
async function reports(r:Request,db:D1Database,u:Actor){const period=month(new URL(r.url).searchParams.get('month')||new Date().toISOString().slice(0,7)),scope=[elevated(u)?1:0,u.id];
 const [leads,stages,forecast,targets,unknown,overdue]=await db.batch<Row>([
 db.prepare("SELECT status,count(*) AS count FROM leads WHERE archived_at IS NULL AND substr(created_at,1,7)=? AND (?=1 OR owner_id=?) GROUP BY status").bind(period,...scope),
 db.prepare("SELECT p.name AS pipeline,s.name AS stage,s.outcome,d.currency,count(*) AS count,sum(d.value_minor) AS value_minor FROM deals d JOIN stages s ON s.id=d.stage_id JOIN pipelines p ON p.id=s.pipeline_id WHERE d.archived_at IS NULL AND (?=1 OR d.owner_id=?) GROUP BY p.id,s.id,d.currency ORDER BY p.name,s.position").bind(...scope),
 db.prepare("SELECT d.currency,sum(CASE WHEN s.outcome='open' AND substr(d.expected_close,1,7)=? THEN d.value_minor ELSE 0 END) AS open_minor,sum(CASE WHEN s.outcome='open' AND substr(d.expected_close,1,7)=? THEN d.value_minor*s.probability/100.0 ELSE 0 END) AS weighted_minor,sum(CASE WHEN s.outcome='won' AND substr(d.closed_at,1,7)=? THEN d.value_minor ELSE 0 END) AS won_minor FROM deals d JOIN stages s ON s.id=d.stage_id WHERE d.archived_at IS NULL AND (?=1 OR d.owner_id=?) GROUP BY d.currency").bind(period,period,period,...scope),
 db.prepare("SELECT t.*,u.display_name,u.email,coalesce((SELECT sum(d.value_minor) FROM deals d JOIN stages s ON s.id=d.stage_id WHERE d.owner_id=t.owner_id AND d.currency=t.currency AND d.archived_at IS NULL AND s.outcome='won' AND substr(d.closed_at,1,7)=t.month),0) AS won_minor FROM sales_targets t JOIN users u ON u.id=t.owner_id WHERE t.month=? AND (?=1 OR t.owner_id=?) ORDER BY u.email,t.currency").bind(period,...scope),
 db.prepare("SELECT count(*) AS count FROM deals d JOIN stages s ON s.id=d.stage_id WHERE d.archived_at IS NULL AND s.outcome='won' AND d.closed_at IS NULL AND (?=1 OR d.owner_id=?)").bind(...scope),
 db.prepare("SELECT count(*) AS count FROM activities WHERE archived_at IS NULL AND completed_at IS NULL AND julianday(due_at)<julianday('now') AND (?=1 OR owner_id=?)").bind(...scope)]);
 return json({month:period,leads:leads.results,stages:stages.results,forecast:forecast.results,targets:targets.results,unknown_close:unknown.results[0]?.count||0,overdue:overdue.results[0]?.count||0});
}
export async function advanced(r:Request,db:D1Database,u:Actor,p:Record<Permission,boolean>):Promise<Response|null>{
 const path=new URL(r.url).pathname,m=r.method;
 try{
  if(path==='/api/team'||path.startsWith('/api/team/'))return await team(r,db,u,path.slice('/api/team'.length).replace(/^\//,''));
  if(path==='/api/role-permissions'){
   if(u.role!=='admin')fail('Administrator required',403);
   if(m==='GET')return json({manager:await policy(db,{id:u.id,role:'manager'}),sales:await policy(db,{id:u.id,role:'sales'}),defaults:{manager:defaults('manager'),sales:defaults('sales')}});
   if(m==='PUT'){const b=object(await r.json()),role=str(b.role,20,true),values=object(b.permissions);if(!['manager','sales'].includes(role))fail('Invalid role');const cap=defaults(role);const statements=Object.entries(values).map(([key,value])=>{if(!permissions.includes(key as Permission)||(!cap[key as Permission]&&value===true))return fail('Invalid permission');return db.prepare('INSERT INTO role_permissions VALUES(?,?,?) ON CONFLICT(role,permission) DO UPDATE SET allowed=excluded.allowed').bind(role,key,bool(value))});await db.batch([...statements,audit(db,u,'permissions','role',role)]);return json({ok:true})}
  }
  if(!crmRole(u))return null;
  if(path==='/api/assignable-users'&&m==='GET'){if(!elevated(u))return json({items:[]});return json({items:(await db.prepare("SELECT id,email,display_name,role FROM users WHERE active=1 AND role IN('admin','manager','sales') ORDER BY email").all()).results})}
  if(path==='/api/lead-fields'){
   if(m==='GET')return json({items:(await db.prepare('SELECT * FROM lead_fields WHERE active=1 ORDER BY label').all()).results});
   if(m==='POST'){need(p,'field.manage');const b=object(await r.json()),label=str(b.label,80,true),kind=str(b.kind,20,true),id=uid();if(!['text','number','date','checkbox'].includes(kind))fail('Invalid field type');const res=await db.batch([db.prepare('INSERT INTO lead_fields(id,label,kind) SELECT ?,?,? WHERE (SELECT count(*) FROM lead_fields WHERE active=1)<30').bind(id,label,kind),audit(db,u,'create','lead_field',id,'',true)]);if(res[0].meta.changes!==1)fail('Maximum 30 active fields');return json({id},201)}
  }
  const field=path.match(/^\/api\/lead-fields\/([a-zA-Z0-9-]+)$/);if(field&&m==='PATCH'){need(p,'field.manage');const b=object(await r.json()),active=bool(b.active);if(active!==0)fail('Only field retirement is supported');await db.batch([db.prepare('UPDATE lead_fields SET active=0 WHERE id=? AND active=1').bind(field[1]),audit(db,u,'retire','lead_field',field[1],'',true)]);return json({ok:true})}
  if(path==='/api/leads'||/^\/api\/leads\/[a-zA-Z0-9-]+$/.test(path))return await leads(r,db,u,p,path.slice('/api/leads'.length).replace(/^\//,''));
  const restorePath=path.match(/^\/api\/(accounts|contacts|deals|activities)\/([a-zA-Z0-9-]+)\/restore$/);if(restorePath&&m==='POST'){need(p,'record.restore');return await restore(r,db,u,restorePath[1],restorePath[2])}
  if(path==='/api/archive'&&m==='GET'){const k=new URL(r.url).searchParams.get('kind')||'';if(!kinds.includes(k))fail('Invalid directory');return json({items:(await db.prepare('SELECT * FROM '+k+' WHERE archived_at IS NOT NULL AND (?=1 OR owner_id=?) ORDER BY archived_at DESC LIMIT 200').bind(elevated(u)?1:0,u.id).all()).results})}
  if(path==='/api/reports'&&m==='GET'){need(p,'report.view');return await reports(r,db,u)}
  if(path==='/api/targets'&&m==='PUT'){need(p,'target.manage');const b=object(await r.json()),id=ref(b.owner_id),period=month(b.month),c=str(b.currency,3,true),amount=integer(b.amount_minor,0,1e12);if(!currencyCodes.includes(c))fail('Unsupported currency');await owner(db,id);const v=integer(b.version??0,0,1e9);const stmt=v===0?db.prepare('INSERT INTO sales_targets(owner_id,month,currency,amount_minor) VALUES(?,?,?,?) ON CONFLICT DO NOTHING').bind(id,period,c,amount):db.prepare('UPDATE sales_targets SET amount_minor=?,version=version+1 WHERE owner_id=? AND month=? AND currency=? AND version=?').bind(amount,id,period,c,v);const result=await db.batch([stmt,audit(db,u,'target','user',id,period+' '+c,true)]);if(result[0].meta.changes!==1)fail('Target changed. Refresh.',409);return json({ok:true})}
  if(path==='/api/workflows'&&m==='GET'){need(p,'workflow.manage');return json({items:(await db.prepare('SELECT w.*, (SELECT count(*) FROM workflow_runs r WHERE r.rule_id=w.id) AS runs FROM workflow_rules w ORDER BY name').all()).results})}
  if(path==='/api/workflows'&&m==='POST'){need(p,'workflow.manage');const b=object(await r.json()),name=str(b.name,100,true),event=str(b.event,30,true),title=str(b.task_title,250,true),delay=integer(b.delay_days,0,90),id=uid();if(!['lead_created','lead_qualified'].includes(event))fail('Invalid trigger');const res=await db.batch([db.prepare('INSERT INTO workflow_rules(id,name,event,task_title,delay_days) SELECT ?,?,?,?,? WHERE (SELECT count(*) FROM workflow_rules)<30').bind(id,name,event,title,delay),audit(db,u,'create','workflow',id,'',true)]);if(res[0].meta.changes!==1)fail('Maximum 30 workflow rules');return json({id},201)}
  const workflow=path.match(/^\/api\/workflows\/([a-zA-Z0-9-]+)$/);if(workflow&&m==='PATCH'){need(p,'workflow.manage');const b=object(await r.json()),v=ver(b.version),active=bool(b.active);const res=await db.batch([db.prepare('UPDATE workflow_rules SET active=?,version=version+1 WHERE id=? AND version=?').bind(active,workflow[1],v),audit(db,u,'toggle','workflow',workflow[1],'',true)]);if(res[0].meta.changes!==1)fail('Rule changed',409);return json({ok:true})}
  if(m!=='GET'){
   if(/^\/api\/leads\/[^/]+\/convert$/.test(path)){need(p,'lead.convert');need(p,'account.write');need(p,'contact.write');need(p,'deal.write')}
   const kind=path.split('/')[2];const map:Record<string,Permission>={accounts:'account.write',contacts:'contact.write',deals:'deal.write',activities:'activity.write',pipelines:'pipeline.configure'};if(map[kind])need(p,map[kind]);
  }
  return null;
 }catch(e){if(e instanceof Problem)return json({error:e.message},e.status);if(/duplicate_lead/.test(String(e)))return json({error:'Duplicate active lead for this owner. Review email or name and company.'},409);if(/constraint|last_admin|invalid_owner|restore_parent/i.test(String(e)))return json({error:'Record conflicts with existing data or access rules'},409);throw e}
}
