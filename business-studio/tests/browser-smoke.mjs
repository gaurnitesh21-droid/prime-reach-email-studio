// Synthetic browser smoke tests; no live Google or business data.
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
const port=4173,origin='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{stdio:'inherit'});
let browser;
try{
 for(let i=0;i<60;i++){try{if((await fetch(origin)).ok)break}catch{}await new Promise(r=>setTimeout(r,500))}
 browser=await chromium.launch({headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',colorScheme:'light'});
 const page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const user={id:'s',email:'synthetic@example.test',display_name:'Test Seller',role:'sales',permissions:{'lead.write':true,'integration.reminders':true,'pi.read':true,'pi.issue':true,'order.read':true,'mail.compose':true,'report.view':true}};
 await page.route('**/api/**',async route=>{
  const u=new URL(route.request().url()),p=u.pathname;
  let body={items:[],next:null};
  if(p==='/api/me')body=user;
  else if(p==='/api/workspace/overview')body={scope:'personal',generated_at:'2026-12-20T00:00:00Z',crm:{leads:[{status:'new',count:3}],open_deals:2,overdue:1,recent:[{id:'l1',name:'Sample buyer',company:'Sample company',status:'new'}],stages:[{outcome:'open',count:2}]},invoices:[{status:'issued',count:4}],orders:2};
  else if(p==='/api/workspace/search')body={items:[{id:'l1',page:'Leads',title:'Sample buyer',detail:'Sample company'}]};
  else if(p==='/api/leads')body={items:[{id:'l1',name:'Sample buyer',company:'Sample company',email:'buyer@example.test',country:'India',status:'new',owner_id:'s',version:1}],next:null};
  else if(p==='/api/integrations/reminders')body={items:[{id:'a1',title:'Sample follow-up',kind:'task',due_at:'2026-12-20T00:00:00Z'}]};
  await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
 });
 await page.goto(origin);await page.getByRole('heading',{name:'Welcome, Test'}).waitFor();await page.getByText('Active lead records',{exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'Audit log',exact:true}).count(),0);
 await page.keyboard.press('Control+k');await page.getByRole('dialog',{name:'Global search'}).waitFor();await page.getByRole('textbox',{name:'Search modules and records'}).fill('Sample');
 await page.getByRole('button',{name:/Sample buyer.*Leads/}).click();await page.getByRole('heading',{name:'Leads',exact:true}).waitFor();await page.getByText('Sample buyer',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Notifications',exact:true}).click();await page.getByRole('dialog',{name:'Activity notifications'}).waitFor();await page.getByText('Sample follow-up',{exact:true}).waitFor();await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Settings',exact:true}).click();await page.getByRole('heading',{name:'Settings',exact:true}).waitFor();await page.getByLabel('Color theme').selectOption('dark');await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');await page.getByLabel('Table density').selectOption('compact');await page.waitForFunction(()=>document.documentElement.dataset.density==='compact');
 await page.getByRole('button',{name:'Collapse navigation',exact:true}).click();assert.equal(await page.locator('.studio-collapsed').count(),1);
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Toggle navigation'}).click();await page.getByRole('button',{name:'Overview',exact:true}).click();await page.getByRole('heading',{name:'Welcome, Test'}).waitFor();await page.getByText('Active lead records',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,'mobile page must not overflow horizontally');
 await page.screenshot({path:'studio-mobile-smoke.png',fullPage:true});await page.setViewportSize({width:1440,height:900});await page.screenshot({path:'studio-desktop-smoke.png',fullPage:true});
 assert.deepEqual(errors,[]);console.log('Browser smoke passed: dashboard, permissions, global search, reminders, preferences, collapsed navigation and mobile overflow.');
 await context.close();
}finally{await browser?.close();server.kill()}
