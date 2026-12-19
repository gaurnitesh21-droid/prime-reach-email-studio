import {session,requestGate,boundedJson,secureResponse,rate,loginRate,hash,cookie,setCookie,epoch as now,ABSOLUTE_SECONDS,IDLE_SECONDS} from '../../server/security.ts';
import {workspace} from '../../server/workspace.ts';
import {inbound,integrations} from '../../server/integrations.ts';
import {orders} from '../../server/orders.ts';
import {pi} from '../../server/pi.ts';
import {mail} from '../../server/mail.ts';
import {advanced,policy} from '../../server/advanced.ts';
import {crm} from '../../server/crm.ts';
interface Env { DB:D1Database; APP_ORIGIN:string; GOOGLE_CLIENT_ID:string; GOOGLE_CLIENT_SECRET:string; MAIL_TOKEN_KEY?:string; PI_GOOGLE_REFRESH_TOKEN?:string; PI_TEMPLATE_ID?:string; PI_FOLDER_ID?:string; INTEGRATION_TOKEN_KEY?:string; LEAD_WEBHOOK_SECRET?:string; LEAD_WEBHOOK_OWNER_ID?:string }
type User={id:string;email:string;display_name:string;role:'admin'|'manager'|'sales'|'accounts';google_sub:string|null};
type Lead={id:string;name:string;company:string;email:string;country:string;source:string;status:string;owner_id:string;notes:string;version:number;archived_at:string|null;created_at:string;updated_at:string};
const enc=new TextEncoder();
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
const challenge=async(s:string)=>btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{...headers,'Content-Type':'application/json; charset=utf-8'}})}
function redirect(url:string,cookies:string[]=[]){const h=new Headers({...headers,Location:url});for(const c of cookies)h.append('Set-Cookie',c);return new Response(null,{status:303,headers:h})}
const publicUser=(u:User)=>({id:u.id,email:u.email,display_name:u.display_name,role:u.role});
async function handler(r:Request,e:Env):Promise<Response>{
 const url=new URL(r.url),p=url.pathname,m=r.method;
 const gate=requestGate(r,e.APP_ORIGIN);if(gate)return gate;
 const intake=await inbound(r,e);if(intake)return intake;
 if(!['GET','HEAD'].includes(m)&&r.headers.get('Origin')!==e.APP_ORIGIN)return json({error:'Origin rejected'},403);
 if(p==='/api/auth/login'&&m==='GET'){
  if(!e.GOOGLE_CLIENT_ID||!e.GOOGLE_CLIENT_SECRET)return json({error:'Google login is not configured'},503);
  const limited=await loginRate(r,e.DB,e.GOOGLE_CLIENT_SECRET,'login',20);if(limited)return limited;
  const state=random(),verifier=random()+random();
  await e.DB.batch([e.DB.prepare('DELETE FROM oauth_flows WHERE expires_at<=?').bind(now()),e.DB.prepare('INSERT INTO oauth_flows VALUES (?,?,?)').bind(await hash(state),verifier,now()+600)]);
  const q=new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,redirect_uri:e.APP_ORIGIN+'/api/auth/callback',response_type:'code',scope:'openid email profile',state,code_challenge:await challenge(verifier),code_challenge_method:'S256',prompt:'select_account'});
  return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+q,[setCookie('__Host-pre-oauth',state,600)]);
 }
 if(p==='/api/auth/callback'&&m==='GET'){
  if(!e.GOOGLE_CLIENT_ID||!e.GOOGLE_CLIENT_SECRET)return json({error:'Google login is not configured'},503);
  const limited=await loginRate(r,e.DB,e.GOOGLE_CLIENT_SECRET,'callback',40);if(limited)return limited;
  const state=url.searchParams.get('state')||'',code=url.searchParams.get('code')||'';
  const fail=()=>redirect(e.APP_ORIGIN+'/?login=denied',[setCookie('__Host-pre-oauth','',0)]);
  if(!code||code.length>4096||!state||state!==cookie(r,'__Host-pre-oauth')||!/^[a-f0-9]{64}$/.test(state))return fail();
  const flow=await e.DB.prepare('DELETE FROM oauth_flows WHERE state_hash=? AND expires_at>? RETURNING verifier').bind(await hash(state),now()).first<{verifier:string}>();
  if(!flow)return fail();
  const tr=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,redirect_uri:e.APP_ORIGIN+'/api/auth/callback',grant_type:'authorization_code',code_verifier:flow.verifier})});
  if(!tr.ok)return fail();
  const t=await tr.json() as {access_token?:string};if(!t.access_token)return fail();
  const ur=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+t.access_token}});if(!ur.ok)return fail();
  const g=await ur.json() as {sub?:string;email?:string;email_verified?:boolean;name?:string;hd?:string};
  if(typeof g.sub!=='string'||g.sub.length>255||!g.sub||typeof g.email!=='string'||g.email.length>320||!g.email||g.email_verified!==true)return fail();
  // For non-Gmail identities require a Google Workspace hosted domain; external email ownership alone is not authoritative.
  if(!g.email.toLowerCase().endsWith('@gmail.com')&&!g.hd)return fail();
  const u=await e.DB.prepare('SELECT id,email,display_name,role,google_sub FROM users WHERE email=? COLLATE NOCASE AND active=1').bind(g.email).first<User>();
  if(!u||(u.google_sub&&u.google_sub!==g.sub))return fail();
  const linked=await e.DB.prepare('UPDATE users SET google_sub=?,display_name=? WHERE id=? AND active=1 AND (google_sub IS NULL OR google_sub=?) RETURNING id').bind(g.sub,typeof g.name==='string'?g.name.slice(0,200):u.email,u.id,g.sub).first();
  if(!linked)return fail();
  const token=random(),old=cookie(r,'__Host-pre-session');
  await e.DB.batch([e.DB.prepare('DELETE FROM sessions WHERE expires_at<=? OR last_seen<=? OR token_hash=?').bind(now(),now()-IDLE_SECONDS,await hash(old)),e.DB.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,last_seen) VALUES (?,?,?,?)').bind(await hash(token),u.id,now()+ABSOLUTE_SECONDS,now())]);
  return redirect(e.APP_ORIGIN+'/',[setCookie('__Host-pre-oauth','',0),setCookie('__Host-pre-session',token,ABSOLUTE_SECONDS)]);
 }
 const u=await session(r,e.DB);
 if(!u)return json({error:'Sign in required'},401);
 if(!['GET','HEAD'].includes(m)&&p!=='/api/auth/logout'&&p!=='/api/auth/logout-all'){
  const limited=await rate(e.DB,'mutation',u.id,120,60);if(limited)return limited;
  if(p==='/api/mail/deliver'){const mailLimit=await rate(e.DB,'mail-deliver',u.id,20,60);if(mailLimit)return mailLimit}
  const bounded=await boundedJson(r);if(bounded instanceof Response)return bounded;r=bounded;
 }
 const permissions=await policy(e.DB,u);
 if(p==='/api/me'&&m==='GET')return json({...publicUser(u),permissions});
 if(p==='/api/auth/logout'&&m==='POST'){await e.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(cookie(r,'__Host-pre-session'))).run();return new Response(null,{status:204,headers:{...headers,'Set-Cookie':setCookie('__Host-pre-session','',0)}})}
 if(p==='/api/auth/logout-all'&&m==='POST'){await e.DB.batch([e.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(u.id),e.DB.prepare('DELETE FROM mail_oauth_flows WHERE actor_id=?').bind(u.id),e.DB.prepare('DELETE FROM integration_oauth_flows WHERE actor_id=?').bind(u.id),e.DB.prepare("INSERT INTO audit_log(id,actor_id,action,entity_type,entity_id) VALUES(?,?,'logout_all','user',?)").bind(crypto.randomUUID(),u.id,u.id)]);return new Response(null,{status:204,headers:{...headers,'Set-Cookie':setCookie('__Host-pre-session','',0)}})}
 const workspaceResponse=await workspace(r,e.DB,u,permissions);if(workspaceResponse)return workspaceResponse;
 const integrationResponse=await integrations(r,e,u,permissions);if(integrationResponse)return integrationResponse;
 const orderResponse=await orders(r,e.DB,u,permissions);if(orderResponse)return orderResponse;
 const piResponse=await pi(r,e,u,permissions);if(piResponse)return piResponse;
 const mailResponse=await mail(r,e,u,permissions);if(mailResponse)return mailResponse;
 const advancedResponse=await advanced(r,e.DB,u,permissions);if(advancedResponse)return advancedResponse;
 if(!['admin','manager','sales'].includes(u.role))return json({error:'Permission denied'},403);
 const crmResponse=await crm(r,e.DB,u);if(crmResponse)return crmResponse;
 return json({error:'Not found'},404);
}
export const onRequest:PagesFunction<Env>=async({request,env})=>{try{const response=await handler(request,env);return secureResponse(response,new URL(request.url).pathname==='/api/mail/editor'&&response.ok&&response.headers.get('Content-Type')?.startsWith('text/html')===true)}catch{return secureResponse(json({error:'Service unavailable'},503))}};
