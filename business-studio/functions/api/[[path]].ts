import {crm} from '../../server/crm';
interface Env { DB:D1Database; APP_ORIGIN:string; GOOGLE_CLIENT_ID:string; GOOGLE_CLIENT_SECRET:string }
type User={id:string;email:string;display_name:string;role:'admin'|'manager'|'sales'|'accounts';google_sub:string|null};
type Lead={id:string;name:string;company:string;email:string;country:string;source:string;status:string;owner_id:string;notes:string;version:number;archived_at:string|null;created_at:string;updated_at:string};
const enc=new TextEncoder();
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const challenge=async(s:string)=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const now=()=>Math.floor(Date.now()/1000);
const cookie=(r:Request,key:string)=>r.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(key+'='))?.slice(key.length+1)||'';
const setCookie=(key:string,value:string,age:number)=>key+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}})}
function redirect(url:string,cookies:string[]=[]){const h=new Headers({...headers,Location:url});for(const c of cookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h})}
async function current(r:Request,e:Env){const token=cookie(r,'__Host-pre-session');if(!/^[a-f0-9]{64}$/.test(token))return null;return e.DB.prepare('SELECT u.id,u.email,u.display_name,u.role,u.google_sub FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1').bind(await hash(token),now()).first<User>()}
const statuses=['new','contacted','qualified','unqualified'];
const fields=['name','company','email','country','source','notes','status'] as const;
function validate(x:unknown,partial=false){if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('Invalid input');const o=x as Record<string,unknown>;const result:Record<string,string>={};for(const f of fields){if(partial&&!(f in o))continue;const v=o[f]??(f==='status'?'new':'');if(typeof v!=='string'||v.length>(f==='notes'?4000:250))throw new Error('Invalid '+f);result[f]=v.trim()}if((!partial||'name' in result)&&!result.name)throw new Error('Name is required');if('status' in result&&!statuses.includes(result.status))throw new Error('Invalid status');if(result.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.email))throw new Error('Invalid email');return result}
const elevated=(u:User)=>u.role==='admin'||u.role==='manager';
const publicUser=(u:User)=>({id:u.id,email:u.email,display_name:u.display_name,role:u.role});
async function handler(r:Request,e:Env):Promise<Response>{
 const url=new URL(r.url),p=url.pathname,m=r.method;
 if(!e.APP_ORIGIN||url.origin!==e.APP_ORIGIN)return json({error:'Unconfigured origin'},503);
 if(!['GET','HEAD'].includes(m)&&r.headers.get('Origin')!==e.APP_ORIGIN)return json({error:'Origin rejected'},403);
 if(p==='/api/auth/login'&&m==='GET'){
  if(!e.GOOGLE_CLIENT_ID||!e.GOOGLE_CLIENT_SECRET)return json({error:'Google login is not configured'},503);
  const state=random(),verifier=random()+random();
  await e.DB.batch([e.DB.prepare('DELETE FROM oauth_flows WHERE expires_at<=?').bind(now()),e.DB.prepare('INSERT INTO oauth_flows VALUES (?,?,?)').bind(await hash(state),verifier,now()+600)]);
  const q=new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,redirect_uri:e.APP_ORIGIN+'/api/auth/callback',response_type:'code',scope:'openid email profile',state,code_challenge:await challenge(verifier),code_challenge_method:'S256',prompt:'select_account'});
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+q,[setCookie('__Host-pre-oauth',state,600)]);
 }
 if(p==='/api/auth/callback'&&m==='GET'){
  const state=url.searchParams.get('state')||'',code=url.searchParams.get('code')||'';
  const fail=()=>redirect(e.APP_ORIGIN+'/?login=denied',[setCookie('__Host-pre-oauth','',0)]);
  if(!code||!state||state!==cookie(r,'__Host-pre-oauth')||!/^[a-f0-9]{64}$/.test(state))return fail();
  const flow=await e.DB.prepare('DELETE FROM oauth_flows WHERE state_hash=? AND expires_at>? RETURNING verifier').bind(await hash(state),now()).first<{verifier:string}>();
  if(!flow)return fail();
  const tr=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,redirect_uri:e.APP_ORIGIN+'/api/auth/callback',grant_type:'authorization_code',code_verifier:flow.verifier})});
  if(!tr.ok)return fail();
  const t=await tr.json() as {access_token?:string};if(!t.access_token)return fail();
  const ur=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});if(!ur.ok)return fail();
  const g=await ur.json() as {sub?:string;email?:string;email_verified?:boolean;name?:string;hd?:string};
  if(!g.sub||!g.email||g.email_verified!==true)return fail();
  // For non-Gmail identities require a Google Workspace hosted domain; external email ownership alone is not authoritative.
  if(!g.email.toLowerCase().endsWith('@gmail.com')&&!g.hd)return fail();
  const u=await e.DB.prepare('SELECT id,email,display_name,role,google_sub FROM users WHERE email=? COLLATE NOCASE AND active=1').bind(g.email).first<User>();
  if(!u||(u.google_sub&&u.google_sub!==g.sub))return fail();
  const linked=await e.DB.prepare('UPDATE users SET google_sub=?,display_name=? WHERE id=? AND active=1 AND (google_sub IS NULL OR google_sub=?) RETURNING id').bind(g.sub,g.name||u.email,u.id,g.sub).first();
  if(!linked)return fail();
  const token=random(),old=cookie(r,'__Host-pre-session');
  await e.DB.batch([e.DB.prepare('DELETE FROM sessions WHERE expires_at<=? OR token_hash=?').bind(now(),await hash(old)),e.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(await hash(token),u.id,now()+28800)]);
  return redirect(e.APP_ORIGIN+'/',[setCookie('__Host-pre-oauth','',0),setCookie('__Host-pre-session',token,28800)]);
 }
 const u=await current(r,e);
 if(!u)return json({error:'Sign in required'},401);
 if(p==='/api/me'&&m==='GET')return json(publicUser(u));
 if(p==='/api/auth/logout'&&m==='POST'){await e.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(cookie(r,'__Host-pre-session'))).run();return new Response(null,{status:204,headers:{...headers,'Set-Cookie':setCookie('__Host-pre-session','',0)}})}
 if(!['admin','manager','sales'].includes(u.role))return json({error:'Permission denied'},403);
 const crmResponse=await crm(r,e.DB,u);if(crmResponse)return crmResponse;
 if(p==='/api/leads'&&m==='GET'){
  const rows=await e.DB.prepare('SELECT * FROM leads WHERE archived_at IS NULL AND (?=1 OR owner_id=?) ORDER BY updated_at DESC,id LIMIT 200').bind(elevated(u)?1:0,u.id).all<Lead>();return json({items:rows.results,limit:200});
 }
 if(p==='/api/leads'&&m==='POST'){
  let v:Record<string,string>;try{v=validate(await r.json())}catch(err){return json({error:err instanceof Error?err.message:'Invalid input'},400)}
  const id=crypto.randomUUID();
  await e.DB.batch([e.DB.prepare('INSERT INTO leads(id,name,company,email,country,source,status,owner_id,notes) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,v.name,v.company,v.email,v.country,v.source,v.status,u.id,v.notes),e.DB.prepare('INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),u.id,'create','lead',id)]);
  return json({id},201);
 }
 const match=p.match(/^\/api\/leads\/([a-f0-9-]{36})$/);
 if(match&&m==='PATCH'){
  const id=match[1];let body:Record<string,unknown>,v:Record<string,string>;
  try{body=await r.json() as Record<string,unknown>;v=validate(body,true);if(!Number.isInteger(body.version)||Number(body.version)<1)throw new Error('Version required');if('archive' in body&&typeof body.archive!=='boolean')throw new Error('Invalid archive flag');}catch(err){return json({error:err instanceof Error?err.message:'Invalid input'},400)}
  const existing=await e.DB.prepare('SELECT * FROM leads WHERE id=? AND (?=1 OR owner_id=?)').bind(id,elevated(u)?1:0,u.id).first<Lead>();
  if(!existing)return json({error:'Not found'},404);
  if(existing.version!==body.version)return json({error:'Record changed. Refresh and retry.'},409);
  if(existing.archived_at)return json({error:'Record is archived'},409);
  if(existing.status==='converted')return json({error:'Converted leads are retained as history'},409);
  const keys=Object.keys(v);if(!keys.length&&body.archive!==true)return json({error:'No changes'},400);
  const assignments=keys.map(k=>k+'=?');const values:unknown[]=keys.map(k=>v[k]);if(body.archive===true)assignments.push('archived_at=CURRENT_TIMESTAMP');
  const results=await e.DB.batch([e.DB.prepare('UPDATE leads SET '+assignments.join(',')+',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND archived_at IS NULL AND status<>\'converted\' AND (?=1 OR owner_id=?)').bind(...values,id,body.version,elevated(u)?1:0,u.id),e.DB.prepare('INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id) SELECT ?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),u.id,body.archive===true?'archive':'update','lead',id)]);
  if(results[0].meta.changes!==1)return json({error:'Record changed. Refresh and retry.'},409);
  return json({id});
 }
 return json({error:'Not found'},404);
}
export const onRequest:PagesFunction<Env>=async({request,env})=>{try{return await handler(request,env)}catch{return json({error:'Service unavailable'},503)}};
