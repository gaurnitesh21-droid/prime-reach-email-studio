type Actor={id:string;role:string};
type Row=Record<string,unknown>;
const json=(x:unknown,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const crmRole=(u:Actor)=>['admin','manager','sales'].includes(u.role);
const wide=(u:Actor)=>u.role==='admin'||u.role==='manager';
const commercialWide=(u:Actor)=>u.role!=='sales';
export async function workspace(r:Request,db:D1Database,u:Actor,p:Record<string,boolean>):Promise<Response|null>{
 const url=new URL(r.url),path=url.pathname;if(!['/api/workspace/overview','/api/workspace/search','/api/workspace/audit'].includes(path))return null;
 if(r.method!=='GET')return json({error:'Method not allowed'},405);
 if(path.endsWith('/search')){
  const q=(url.searchParams.get('q')||'').trim().toLowerCase();if(q.length<2||q.length>120)return json({error:'Search must contain 2–120 characters'},400);
  const queries:D1PreparedStatement[]=[];
  const scope=[wide(u)?1:0,u.id],commercial=[commercialWide(u)?1:0,u.id];
  // Fixed SQL identifiers, literal substring matching, no notes, bank data, tokens or PDF content.
  if(crmRole(u)){
   for(const [table,page,title,detail,search] of [
    ['leads','Leads','name','company',"name||' '||company||' '||email"],
    ['accounts','Accounts','name',"coalesce(country,'')","name||' '||coalesce(country,'')"],
    ['contacts','Contacts','name',"coalesce(email,'')","name||' '||coalesce(email,'')||' '||coalesce(phone,'')"],
    ['deals','Deals','title','currency','title'],
    ['activities','Activities','title','kind','title']
   ])queries.push(db.prepare("SELECT id,? AS page,"+title+" AS title,"+detail+" AS detail FROM "+table+" WHERE archived_at IS NULL AND (?=1 OR owner_id=?) AND instr(lower("+search+"),?)>0 ORDER BY created_at DESC,id LIMIT 6").bind(page,...scope,q));
  }
  if(p['pi.read']){
   queries.push(db.prepare("SELECT id,'PI History' AS page,number AS title,json_extract(snapshot,'$.customer.name') AS detail FROM pi_documents WHERE (?=1 OR owner_id=?) AND instr(lower(number||' '||coalesce(json_extract(snapshot,'$.customer.name'),'')),?)>0 ORDER BY created_at DESC,id LIMIT 6").bind(...commercial,q));
   for(const [kind,page] of [['customers','Customer master'],['products','Products'],['sellers','Seller companies']])queries.push(db.prepare("SELECT id,? AS page,name AS title,'' AS detail FROM pi_masters WHERE kind=? AND archived_at IS NULL AND (kind<>'customers' OR ?=1 OR owner_id=?) AND instr(lower(name),?)>0 ORDER BY name,id LIMIT 6").bind(page,kind,...commercial,q));
  }
  if(p['order.read'])queries.push(db.prepare("SELECT id,'Orders & dispatch' AS page,number AS title,buyer_name AS detail FROM sales_orders WHERE (?=1 OR owner_id=?) AND instr(lower(number||' '||buyer_name),?)>0 ORDER BY created_at DESC,id LIMIT 6").bind(...commercial,q));
  const result=queries.length?await db.batch<Row>(queries):[];return json({items:result.flatMap(x=>x.results),limit_per_module:6});
 }
 if(path.endsWith('/audit')){
  if(u.role!=='admin')return json({error:'Administrator required'},403);
  const offset=Number(url.searchParams.get('offset')||0),q=(url.searchParams.get('q')||'').trim().toLowerCase();if(!Number.isSafeInteger(offset)||offset<0||offset>100000||q.length>120)return json({error:'Invalid filter'},400);
  const rows=(await db.prepare("SELECT a.id,a.action,a.entity_type,a.entity_id,a.created_at,u.email AS actor FROM audit_log a JOIN users u ON u.id=a.actor_id WHERE (?='' OR instr(lower(a.action||' '||a.entity_type||' '||a.entity_id||' '||u.email),?)>0) ORDER BY a.created_at DESC,a.id DESC LIMIT 51 OFFSET ?").bind(q,q,offset).all<Row>()).results;
  return json({items:rows.slice(0,50),next:rows.length>50?offset+50:null});
 }
 const out:Row={scope:wide(u)?'team':u.role==='accounts'?'commercial':'personal',generated_at:new Date().toISOString()};
 const scope=[wide(u)?1:0,u.id],commercial=[commercialWide(u)?1:0,u.id];
 if(crmRole(u)){
  const [leads,deals,activities,recent,stages]=await db.batch<Row>([
   db.prepare('SELECT status,count(*) AS count FROM leads WHERE archived_at IS NULL AND (?=1 OR owner_id=?) GROUP BY status').bind(...scope),
   db.prepare("SELECT count(*) AS count FROM deals d JOIN stages s ON s.id=d.stage_id WHERE d.archived_at IS NULL AND s.outcome='open' AND (?=1 OR d.owner_id=?)").bind(...scope),
   db.prepare("SELECT count(*) AS count FROM activities WHERE archived_at IS NULL AND completed_at IS NULL AND julianday(due_at)<julianday('now') AND (?=1 OR owner_id=?)").bind(...scope),
   db.prepare('SELECT id,name,company,status,created_at FROM leads WHERE archived_at IS NULL AND (?=1 OR owner_id=?) ORDER BY created_at DESC,id LIMIT 6').bind(...scope),
   db.prepare("SELECT s.outcome,count(*) AS count FROM deals d JOIN stages s ON s.id=d.stage_id WHERE d.archived_at IS NULL AND (?=1 OR d.owner_id=?) GROUP BY s.outcome").bind(...scope)
  ]);out.crm={leads:leads.results,open_deals:deals.results[0]?.count??0,overdue:activities.results[0]?.count??0,recent:recent.results,stages:stages.results};
 }
 if(p['pi.read'])out.invoices=(await db.prepare("SELECT status,count(*) AS count FROM pi_documents WHERE (?=1 OR owner_id=?) GROUP BY status").bind(...commercial).all<Row>()).results;
 if(p['order.read'])out.orders=(await db.prepare("SELECT count(*) AS count FROM sales_orders WHERE status='confirmed' AND (?=1 OR owner_id=?)").bind(...commercial).first<Row>())?.count??0;
 if(p['order.report']&&p['order.read'])out.balances=(await db.prepare("SELECT currency,CAST(sum(total_minor-paid_minor) AS TEXT) AS outstanding_minor FROM order_balances WHERE status='confirmed' AND (?=1 OR owner_id=?) GROUP BY currency ORDER BY currency").bind(...commercial).all<Row>()).results;
 return json(out);
}
