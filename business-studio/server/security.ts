const enc=new TextEncoder();
export const IDLE_SECONDS=1800,ABSOLUTE_SECONDS=28800;
export const epoch=()=>Math.floor(Date.now()/1000);
export const hash=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
export const cookie=(r:Request,key:string)=>r.headers.get('Cookie')?.split(';').map(s=>s.trim()).find(s=>s.startsWith(key+'='))?.slice(key.length+1)||'';
export const setCookie=(key:string,value:string,age:number)=>key+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age;
export const securityHeaders={'Cache-Control':'private, no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=()','Strict-Transport-Security':'max-age=31536000','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'"};
export function problem(error:string,status:number,extra:Record<string,string>={}){return new Response(JSON.stringify({error}),{status,headers:{...securityHeaders,'Content-Type':'application/json; charset=utf-8',...extra}})}
export function secureResponse(r:Response,editor=false){const h=new Headers(r.headers);for(const [k,v] of Object.entries(securityHeaders)){if(editor&&k==='Content-Security-Policy'&&h.has(k))continue;h.set(k,editor&&k==='X-Frame-Options'?'SAMEORIGIN':v)}return new Response(r.body,{status:r.status,statusText:r.statusText,headers:h})}
export function requestGate(r:Request,origin:string){
 const url=new URL(r.url);if(!origin||!origin.startsWith('https://')||url.origin!==origin)return problem('Unconfigured origin',503);
 const callback=['/api/auth/login','/api/auth/callback','/api/mail/oauth/callback','/api/integrations/oauth/callback'].includes(url.pathname)&&r.method==='GET';
 const intake=url.pathname==='/api/inbound/leads'; // actual intake is separately HMAC-verified by inbound()
 if(!callback&&!intake&&['cross-site','same-site'].includes(r.headers.get('Sec-Fetch-Site')||''))return problem('Cross-origin request rejected',403);
 return null;
}
export async function boundedJson(r:Request,max=8*1024*1024):Promise<Request|Response>{
 if(!r.body)return r;
 if(!/^application\/json(?:\s*;|$)/i.test(r.headers.get('Content-Type')||''))return problem('JSON body required',415);
 const length=r.headers.get('Content-Length');if(length!==null&&(!/^\d+$/.test(length)||Number(length)>max))return problem('Payload too large',413);
 const reader=r.body.getReader(),chunks:Uint8Array[]=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>max){await reader.cancel();return problem('Payload too large',413)}chunks.push(value)}}finally{reader.releaseLock()}
 const bytes=new Uint8Array(n);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}
 try{JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}catch{return problem('Malformed JSON',400)}
 return new Request(r,{body:bytes});
}
type Actor={id:string;email:string;display_name:string;role:'admin'|'manager'|'sales'|'accounts';google_sub:string|null};
export async function session(r:Request,db:D1Database,t=epoch()):Promise<Actor|null>{
 const token=cookie(r,'__Host-pre-session');if(!/^[a-f0-9]{64}$/.test(token))return null;
 const digest=await hash(token),row=await db.prepare('SELECT u.id,u.email,u.display_name,u.role,u.google_sub,s.last_seen FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND s.last_seen>? AND u.active=1').bind(digest,t,t-IDLE_SECONDS).first<Actor&{last_seen:number}>();
 if(!row)return null;
 // Avoid writing on every read, but never revive an expired or revoked session.
 if(row.last_seen<=t-60){const touched=await db.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=? AND expires_at>? AND last_seen>? AND EXISTS(SELECT 1 FROM users WHERE id=sessions.user_id AND active=1) RETURNING token_hash').bind(t,digest,t,t-IDLE_SECONDS).first();if(!touched)return null}
 const {last_seen,...actor}=row;return actor;
}
export async function rate(db:D1Database,scope:string,identity:string,limit:number,seconds:number,t=epoch()){
 const window=Math.floor(t/seconds),end=(window+1)*seconds,bucket=await hash(scope+':'+identity+':'+window);
 // Atomic capped counter; concurrent callers cannot exceed the limit.
 const row=await db.prepare('INSERT INTO request_buckets(bucket,hits,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1 WHERE hits<? RETURNING hits').bind(bucket,end,limit).first<{hits:number}>();
 if(row?.hits===1)await db.prepare('DELETE FROM request_buckets WHERE expires_at<=?').bind(t).run();
 return row?null:problem('Too many requests. Try again shortly.',429,{'Retry-After':String(end-t)});
}
export async function loginRate(r:Request,db:D1Database,secret:string,scope:string,limit:number,t=epoch()){
 // CF-Connecting-IP is supplied by Cloudflare. Never persist raw addresses.
 const ip=r.headers.get('CF-Connecting-IP')||'unknown';
 const key=await crypto.subtle.importKey('raw',enc.encode(secret||'unconfigured'),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const pseudonym=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,enc.encode(ip))),x=>x.toString(16).padStart(2,'0')).join('');
 return rate(db,scope,pseudonym,limit,600,t);
}
