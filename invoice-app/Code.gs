// Private Apps Script web app. Set Script Properties OWNER_EMAIL and TEMPLATE_ID.
// Deploy as yourself, access: Only myself. Never deploy anonymously.
const SCHEMAS_ = {
  customers:['name','billing','shipping','taxId','contact','phone','email','country','state','stateCode','consignee','notify','consigneeContact','payment','currency'],
  products:['name','category','hsn','make','grade','specification','packing','unit','origin','price','gst','remarks'],
  sellers:['name','address','gstin','pan','iec','phone','email','website','signatory','designation','logoId','prefix'],
  banks:['name','sellerId','beneficiary','account','branch','ifsc','swift','adCode','address','intermediary']
};
const TABS_={customers:'Customer Master',products:'Product Master',sellers:'Seller Master',banks:'Bank Master'};
const MAP_={
  domestic:{tab:'Domestic PI',start:17,cap:25,end:55,cols:9,control:'K'},
  compact:{tab:'Compact Style PI',start:24,cap:25,end:66,cols:10,control:'M'},
  export:{tab:'Proforma Invoice Template',start:26,cap:25,end:78,cols:10,control:'M'}
};
function owner_(){
  const expected=PropertiesService.getScriptProperties().getProperty('OWNER_EMAIL');
  const actual=Session.getActiveUser().getEmail();
  if(!expected||!actual||actual.toLowerCase()!==expected.toLowerCase())throw new Error('Access denied. Sign in as the configured owner.');
}
function config_(key){const v=PropertiesService.getScriptProperties().getProperty(key);if(!v)throw new Error('Missing script property: '+key);return v;}
function setup(){
  owner_();
  const p=PropertiesService.getScriptProperties(), lock=LockService.getScriptLock();
  lock.waitLock(30000);
  try{
    const source=SpreadsheetApp.openById(config_('TEMPLATE_ID'));
    Object.values(MAP_).forEach(m=>{if(!source.getSheetByName(m.tab))throw new Error('Missing template: '+m.tab);});
    let db=p.getProperty('DATABASE_ID');
    if(!db){db=SpreadsheetApp.create('Prime Reach - Private PI Database').getId();p.setProperty('DATABASE_ID',db);}
    const ss=SpreadsheetApp.openById(db);
    for(const kind in SCHEMAS_){
      const sh=ss.getSheetByName(TABS_[kind])||ss.insertSheet(TABS_[kind]);
      init_(sh,['id','status','updatedAt'].concat(SCHEMAS_[kind]));
    }
    init_(ss.getSheetByName('PI History')||ss.insertSheet('PI History'),['id','number','root','revision','createdAt','customer','currency','total','snapshot','pdfId']);
    if(!p.getProperty('OUTPUT_FOLDER_ID'))p.setProperty('OUTPUT_FOLDER_ID',DriveApp.createFolder('Prime Reach - Private Issued PIs').getId());
    const empty=ss.getSheetByName('Sheet1');if(empty&&empty.getLastRow()===0&&ss.getSheets().length>1)ss.deleteSheet(empty);
    return ss.getUrl();
  }finally{lock.releaseLock();}
}
function init_(sh,headers){
  if(sh.getLastRow()===0){sh.getRange(1,1,1,headers.length).setValues([headers]).setFontWeight('bold').setBackground('#eae3ff');sh.setFrozenRows(1);}
  else if(JSON.stringify(sh.getRange(1,1,1,headers.length).getDisplayValues()[0])!==JSON.stringify(headers))throw new Error('Unexpected headers in '+sh.getName());
}
function doGet(){owner_();return HtmlService.createHtmlOutputFromFile('Invoice').setTitle('Prime Reach Studio | Invoices');}
function db_(){return SpreadsheetApp.openById(config_('DATABASE_ID'));}
function table_(kind){if(!SCHEMAS_[kind])throw new Error('Invalid master');return db_().getSheetByName(TABS_[kind]);}
function records_(kind){
  const sh=table_(kind), keys=['id','status','updatedAt'].concat(SCHEMAS_[kind]);
  if(sh.getLastRow()<2)return [];
  return sh.getRange(2,1,sh.getLastRow()-1,keys.length).getDisplayValues().filter(r=>r[0]).map(r=>Object.fromEntries(keys.map((k,i)=>[k,r[i]])));
}
function getData(){owner_();return Object.fromEntries(Object.keys(SCHEMAS_).map(k=>[k,records_(k)]));}
function clean_(v,max=1200){const s=String(v==null?'':v).trim();if(s.length>max)throw new Error('Field exceeds '+max+' characters');return s;}
function literal_(v){return typeof v==='string'&&/^[=+\-@]/.test(v)?"'"+v:v;}
function write_(sh,a,v){sh.getRange(a).setValue(literal_(v));}
function saveMaster(kind,input){
  owner_();const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{
    const sh=table_(kind), all=records_(kind), old=input.id?all.find(x=>x.id===input.id):null;
    if(input.id&&!old)throw new Error('Record not found');
    if(old&&old.updatedAt!==input.updatedAt)throw new Error('Record changed. Refresh and retry.');
    const data=Object.fromEntries(SCHEMAS_[kind].map(k=>[k,clean_(input[k])]));
    if(!data.name)throw new Error('Name is required.');
    if(kind==='customers'&&(!data.billing||!data.country))throw new Error('Billing address and country required.');
    if(kind==='products'&&(!data.hsn||!data.unit))throw new Error('HSN and unit required.');
    if(kind==='sellers'&&(!data.address||!/^[A-Z0-9]{2,12}$/.test(data.prefix)))throw new Error('Address and uppercase alphanumeric invoice prefix required.');
    if(kind==='banks'&&(!data.account||!data.beneficiary||!records_('sellers').some(s=>s.id===data.sellerId&&s.status==='active')))throw new Error('Select an active seller, beneficiary and account.');
    const id=old?old.id:Utilities.getUuid(), stamp=new Date().toISOString();
    const row=[id,old?old.status:'active',stamp].concat(SCHEMAS_[kind].map(k=>data[k]));
    const pos=old?all.findIndex(x=>x.id===id)+2:sh.getLastRow()+1;
    // Locate by actual row in case the user has left blank rows.
    const actual=old?findRow_(sh,id):pos;
    sh.getRange(actual,1,1,row.length).setNumberFormat('@').setValues([row.map(literal_)]);
    return getData();
  }finally{lock.releaseLock();}
}
function findRow_(sh,id){const n=sh.getLastRow();if(n<2)throw new Error('Record missing');const a=sh.getRange(2,1,n-1,1).getDisplayValues();const i=a.findIndex(r=>r[0]===id);if(i<0)throw new Error('Record missing');return i+2;}
function setMasterStatus(kind,id,status,version){
  owner_();if(!['active','archived'].includes(status))throw new Error('Invalid status');
  const lock=LockService.getScriptLock();lock.waitLock(30000);
  try{const sh=table_(kind),r=findRow_(sh,id);if(sh.getRange(r,3).getDisplayValue()!==version)throw new Error('Refresh and retry.');
    sh.getRange(r,2,1,2).setNumberFormat('@').setValues([[status,new Date().toISOString()]]);return getData();
  }finally{lock.releaseLock();}
}
function history_(){const sh=db_().getSheetByName('PI History');if(sh.getLastRow()<2)return [];return sh.getRange(2,1,sh.getLastRow()-1,10).getValues().filter(r=>r[0]);}
function listHistory(){owner_();return history_().map(r=>({id:r[0],number:r[1],revision:r[3],createdAt:String(r[4]),customer:r[5],currency:r[6],total:r[7]})).reverse();}
function getInvoice(id){owner_();const r=history_().find(x=>x[0]===id);if(!r)throw new Error('Invoice not found');return JSON.parse(r[8]);}
function active_(kind,id){const r=records_(kind).find(x=>x.id===id&&x.status==='active');if(!r)throw new Error('Select an active '+kind+' record.');return r;}
function number_(v,label,min=0,max=1e12){if(v===''||v==null)throw new Error(label+' is required');const n=Number(v);if(!Number.isFinite(n)||n<min||n>max)throw new Error('Invalid '+label);return n;}
function round_(v,d){const f=10**d;if(!Number.isFinite(v)||Math.abs(v*f)>Number.MAX_SAFE_INTEGER)throw new Error('Amount exceeds supported precision.');return Math.round((v+Number.EPSILON)*f)/f;}
function issueInvoice(input){
  owner_();const lock=LockService.getScriptLock();lock.waitLock(30000);
  let pdf;
  try{
    const old=history_();
    const requestId=clean_(input.requestId,100);
    if(!requestId)throw new Error('Missing request ID');
    const existing=old.find(r=>r[0]===requestId);if(existing)return JSON.parse(existing[8]);
    if(!MAP_[input.template]||!['domestic','export'].includes(input.type)||!['original','enhanced'].includes(input.design))throw new Error('Invalid template or design');
    if((input.type==='domestic')!==(input.template==='domestic'))throw new Error('Use Domestic PI for domestic invoices; export templates for exports.');
    const currency=clean_(input.currency,3);
    if(!['INR','USD','EUR','GBP','AED','SAR','OMR','QAR','JPY','CAD','AUD','KWD','BHD'].includes(currency))throw new Error('Invalid currency');
    if(input.type==='domestic'&&currency!=='INR')throw new Error('Domestic PI uses INR.');
    const decimals=['OMR','KWD','BHD'].includes(currency)?3:currency==='JPY'?0:2;
    const customer=active_('customers',input.customerId),seller=active_('sellers',input.sellerId),bank=active_('banks',input.bankId);
    if(bank.sellerId!==seller.id)throw new Error('Bank account belongs to a different seller.');
    if(!Array.isArray(input.items)||input.items.length<1||input.items.length>25)throw new Error('Enter 1–25 products.');
    const items=input.items.map((item,i)=>{
      const p=active_('products',item.productId),qty=number_(item.qty,'quantity '+(i+1),0.000001),rate=number_(item.rate,'rate '+(i+1));
      const unit=clean_(item.unit,30);if(!unit)throw new Error('Unit required');
      return {...p,qty,rate,unit,amount:round_(qty*rate,decimals),remarks:clean_(item.remarks||p.remarks)};
    });
    const fields=['issueDate','validUntil','reference','buyerReference','payment','delivery','dispatch','vehicle','placeOfSupply','gstType','taxTreatment','incoterm','namedPlace','loading','discharge','origin','destination','shipment','notes'];
    const terms=Object.fromEntries(fields.map(k=>[k,clean_(input[k])]));
    if(!/^\d{4}-\d{2}-\d{2}$/.test(terms.issueDate)||!/^\d{4}-\d{2}-\d{2}$/.test(terms.validUntil)||terms.validUntil<terms.issueDate||!terms.payment||!terms.delivery)throw new Error('Valid dates, payment and delivery required.');
    if(input.type==='domestic'&&(!terms.placeOfSupply||!terms.gstType))throw new Error('Place of supply and GST type required.');
    if(input.type==='export'&&(!['EXW','FCA','FAS','FOB','CFR','CIF','CPT','CIP','DAP','DPU','DDP'].includes(terms.incoterm)||!terms.namedPlace||!terms.origin||!terms.destination||!terms.taxTreatment))throw new Error('Complete export terms, named place, origin, destination and tax treatment.');
    if(input.type==='export'&&['FOB','FAS','CFR','CIF'].includes(terms.incoterm)&&(!terms.loading||!terms.discharge))throw new Error('Enter both sea ports.');
    const discountRate=number_(input.discount,'discount',0,100),gstRate=number_(input.gst,'GST',0,100);
    if(input.type==='domestic'&&terms.gstType==='Exempt / nil rated'&&gstRate!==0)throw new Error('Exempt / nil rated requires zero GST.');
    if(input.type==='export'&&terms.taxTreatment==='LUT / without payment of IGST'&&gstRate!==0)throw new Error('LUT requires zero IGST on this PI.');
    const charges=Object.fromEntries(['freight','insurance','packing','handling','other'].map(k=>[k,round_(number_(input[k],k),decimals)]));
    const subtotal=round_(items.reduce((a,p)=>a+p.amount,0),decimals),discount=round_(subtotal*discountRate/100,decimals);
    const taxable=round_(subtotal-discount+Object.values(charges).reduce((a,b)=>a+b,0),decimals);
    const gst=round_(taxable*gstRate/100,decimals),total=round_(taxable+gst,decimals);
    let root,revision=0;
    if(input.reviseId){
      const prior=old.find(r=>r[0]===input.reviseId);if(!prior)throw new Error('Original invoice not found');
      const prev=JSON.parse(prior[8]);if(prev.seller.id!==seller.id||prev.type!==input.type)throw new Error('Revision must retain seller and invoice type.');
      root=prior[2];revision=Math.max(...old.filter(r=>r[2]===root).map(r=>Number(r[3])))+1;
    }else{
      const y=Number(terms.issueDate.slice(0,4)),m=Number(terms.issueDate.slice(5,7)),fy=m>=4?y:y-1;
      const prefix=seller.prefix+'/'+(input.type==='domestic'?'DOM':'EXP')+'/'+String(fy).slice(-2)+'-'+String(fy+1).slice(-2)+'/';
      const nums=old.filter(r=>String(r[2]).startsWith(prefix)).map(r=>Number(String(r[2]).slice(prefix.length))).filter(Number.isFinite);
      root=prefix+String(Math.max(0,...nums)+1).padStart(4,'0');
    }
    const number=root+(revision?'-R'+String(revision).padStart(2,'0'):'');
    const snapshot={id:requestId,number,root,revision,createdAt:new Date().toISOString(),type:input.type,template:input.template,design:input.design,currency,decimals,customer,seller,bank,items,terms,charges,discountRate,gstRate,subtotal,discount,taxable,gst,total};
    snapshot.amountWords=amountWords_(snapshot);
    const json=JSON.stringify(snapshot);if(json.length>45000)throw new Error('Invoice data too long; shorten specifications.');
    const blob=input.design==='original'?originalPdf_(snapshot):enhancedPdf_(snapshot);
    pdf=DriveApp.getFolderById(config_('OUTPUT_FOLDER_ID')).createFile(blob.setName(number.replace(/\//g,'-')+'.pdf'));
    db_().getSheetByName('PI History').appendRow([requestId,number,root,revision,snapshot.createdAt,literal_(customer.name),currency,total,json,pdf.getId()]);
    SpreadsheetApp.flush();
    return snapshot;
  }catch(e){if(pdf){try{if(!history_().some(r=>r[0]===input.requestId))pdf.setTrashed(true);}catch(_){}}throw e;}
  finally{lock.releaseLock();}
}
function money_(s,v){return s.currency+' '+Number(v).toLocaleString('en-IN',{minimumFractionDigits:s.decimals,maximumFractionDigits:s.decimals});}
function join_(a){return a.filter(Boolean).join(' | ');}
function words_(n,indian=false){
  const small=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'],tens=['','','twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];
  if(n<20)return small[n];if(n<100)return tens[Math.floor(n/10)]+(n%10?' '+small[n%10]:'');
  const groups=indian?[[1e7,'crore'],[1e5,'lakh'],[1000,'thousand'],[100,'hundred']]:[[1e12,'trillion'],[1e9,'billion'],[1e6,'million'],[1000,'thousand'],[100,'hundred']];
  for(const [v,label] of groups)if(n>=v)return words_(Math.floor(n/v),indian)+' '+label+(n%v?' '+words_(n%v,indian):'');
}
function amountWords_(s){const scale=10**s.decimals,n=Math.round(s.total*scale),whole=Math.floor(n/scale),frac=n%scale;return s.currency+' '+words_(whole,s.currency==='INR')+(frac?' and '+frac+'/'+scale:'')+' only';}
function originalPdf_(s){
  const m=MAP_[s.template],source=SpreadsheetApp.openById(config_('TEMPLATE_ID')).getSheetByName(m.tab);
  const tmp=SpreadsheetApp.create('Temporary PI '+s.id);
  try{
    const sh=source.copyTo(tmp);tmp.deleteSheet(tmp.getSheets()[0]);sh.setName('Invoice');
    sh.showRows(m.start,m.cap);sh.getRange(m.control+'3').setValue(s.items.length);sh.getRange(m.control+'4').setValue(s.discountRate);sh.getRange(m.control+'5').setValue(s.gstRate);
    sh.getRange(m.start,1,m.cap,s.template==='export'?10:9).clearContent().clearDataValidations();
    sh.getRange(m.start,4,m.cap,1).setNumberFormat('@');
    s.items.forEach((p,i)=>{const r=[i+1,p.name,join_([p.make,p.grade,p.specification]),p.hsn,p.packing,p.qty,p.unit,p.rate,p.amount];if(s.template==='export')r.push(p.remarks);sh.getRange(m.start+i,1,1,r.length).setValues([r.map(literal_)]);sh.getRange(m.start+i,8,1,2).setNumberFormat(s.decimals?'#,##0.'+'0'.repeat(s.decimals):'#,##0');});
    if(s.items.length<m.cap)sh.hideRows(m.start+s.items.length,m.cap-s.items.length);
    const c=s.customer,a=s.seller,b=s.bank,t=s.terms,put=(cell,v)=>write_(sh,cell,v),contact=join_([a.phone,a.email,a.website]),buyer=join_([c.contact,c.phone,c.email]);
    const bankText=join_([b.name,b.branch,b.beneficiary,'A/C '+b.account,b.ifsc&&'IFSC '+b.ifsc,b.swift&&'SWIFT '+b.swift,b.adCode&&'AD '+b.adCode,b.address,b.intermediary]);
    const chargeText=Object.keys(s.charges).filter(k=>s.charges[k]).map(k=>k+': '+money_(s,s.charges[k])).join(' | ');
    const extra=join_([chargeText,t.taxTreatment,t.notes]);
    const companyIsOriginal=a.name.trim().toLowerCase()==='prime reach exporters';
    if(!companyIsOriginal||a.logoId){sh.getImages().forEach(im=>im.remove());if(a.logoId){const im=sh.insertImage(DriveApp.getFileById(a.logoId).getBlob(),1,1);im.setWidth(110).setHeight(70);}}
    const sellerText=[a.name,a.address,join_([a.gstin&&'GSTIN '+a.gstin,a.iec&&'IEC '+a.iec,a.pan&&'PAN '+a.pan]),contact].join('\n');
    const buyerText=[c.name,c.billing,c.taxId&&'Tax ID '+c.taxId,buyer].filter(Boolean).join('\n');
    if(s.template==='domestic'){
      put('C1',a.name);put('G1','REGISTERED OFFICE\n'+a.address+'\n'+contact);put('A8',sellerText);put('F8',buyerText+(c.shipping?'\nShip to: '+c.shipping:''));
      put('B12',s.number);put('G12',t.issueDate);put('B13',t.reference);put('G13',t.validUntil);put('B14',t.placeOfSupply);put('G14',c.stateCode);
      put('H16','Unit price ('+s.currency+')');put('B43',t.payment);put('B44',t.delivery);put('B45',t.dispatch);put('B46',t.vehicle);put('B47',t.gstType);
      put('G44','Discount @ '+s.discountRate+'%');put('G45','Additional charges');put('G46','GST @ '+s.gstRate+'%');
      [s.subtotal,s.discount,Object.values(s.charges).reduce((x,y)=>x+y,0),s.gst,s.total].forEach((v,i)=>put('I'+(43+i),v));
      put('A48','Amount in words: '+amountWords_(s));put('B50',join_([b.name,b.branch]));put('B51',b.beneficiary);put('B52',b.account);put('B53',b.ifsc);put('F50','For '+a.name+'\n'+join_([a.signatory,a.designation])+'\nProforma invoice only; not a tax invoice.');
      put('A54','Commercial note: Not a tax invoice. '+extra);put('A55',a.name);
    }else{
      const compact=s.template==='compact',base=compact?50:54;
      if(compact){
        put('D1',a.name);put('G1','REGISTERED OFFICE\n'+a.address+'\n'+contact);put('A9',sellerText);put('F9',bankText);put('C12',s.number);put('H12',t.issueDate);put('C13',t.reference);put('H13',t.validUntil);put('C14',s.currency);put('H14',t.buyerReference);put('A16',buyerText);put('G16',join_([c.taxId,c.state,t.destination]));put('A20',join_([c.consignee||c.name,c.shipping||c.billing,c.consigneeContact]));put('G20',c.notify);put('A59','Not a tax invoice. '+extra);put('G59','For '+a.name+'\n'+join_([a.signatory,a.designation]));put('A65',a.name);
      }else{
        ['name','address','phone','email','gstin'].forEach((k,i)=>put('C'+(11+i),i===3?join_([a.email,a.website]):i===4?join_([a.gstin,a.iec,a.pan]):a[k]));
        [s.number,t.issueDate,t.validUntil,t.buyerReference||t.reference,s.currency].forEach((v,i)=>put('H'+(11+i),v));
        [c.name,c.billing,c.taxId,join_([c.contact,c.phone]),c.email].forEach((v,i)=>put('C'+(18+i),v));
        [c.consignee||c.name,c.shipping||c.billing,c.notify,t.destination,c.consigneeContact].forEach((v,i)=>put('H'+(18+i),v));
        [b.beneficiary,join_([b.name,b.branch]),b.account,b.swift,b.ifsc,b.adCode,b.address,b.intermediary].forEach((v,i)=>put('C'+(64+i),v));
        put('G69','For '+a.name);put('G70','Authorised Signatory\n'+join_([a.signatory,a.designation]));put('A73','Packing / special instructions: '+extra);put('A76',a.name);put('A77',a.address);put('A78',contact);
        if(!companyIsOriginal){put('F5',a.name);put('F6','Proforma invoice');}
      }
      put('H'+(m.start-1),'Unit price ('+s.currency+')');
      [join_([t.incoterm,t.namedPlace,'Incoterms 2020']),t.loading,t.discharge,t.payment,t.delivery,t.shipment,t.origin].forEach((v,i)=>put('C'+(base+i),v));
      put('G'+(base+1),'Discount @ '+s.discountRate+'%');put('G'+(base+5),'IGST / tax @ '+s.gstRate+'%');
      [s.subtotal,s.discount,s.charges.freight,s.charges.insurance,s.charges.packing+s.charges.handling+s.charges.other,s.gst,s.total].forEach((v,i)=>put('J'+(base+i),v));
      put('A'+(base+7),'Amount in words: '+amountWords_(s));
    }
    const totalRange=s.template==='domestic'?'I43:I47':'J'+(s.template==='compact'?50:54)+':J'+(s.template==='compact'?56:60);
    sh.getRange(totalRange).setNumberFormat(s.decimals?'#,##0.'+'0'.repeat(s.decimals):'#,##0');
    SpreadsheetApp.flush();Utilities.sleep(500);
    const url='https://docs.google.com/spreadsheets/d/'+tmp.getId()+'/export?format=pdf&size=A4&portrait=true&fitw=true&gridlines=false&sheetnames=false&printtitle=false&pagenumbers=false&gid='+sh.getSheetId()+'&r1=0&c1=0&r2='+m.end+'&c2='+m.cols;
    const response=UrlFetchApp.fetch(url,{headers:{Authorization:'Bearer '+ScriptApp.getOAuthToken()},muteHttpExceptions:true});
    if(response.getResponseCode()!==200||!String(response.getHeaders()['Content-Type']||response.getBlob().getContentType()).includes('pdf'))throw new Error('Template PDF export failed.');
    return response.getBlob();
  }finally{DriveApp.getFileById(tmp.getId()).setTrashed(true);}
}
function esc_(v){return String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function enhancedPdf_(s){
  const e=esc_,a=s.seller,c=s.customer,b=s.bank,t=s.terms;
  const rows=s.items.map(p=>'<tr>'+[p.name,join_([p.make,p.grade,p.specification]),p.hsn,p.packing,p.qty+' '+p.unit,money_(s,p.rate),money_(s,p.amount)].map(v=>'<td>'+e(v)+'</td>').join('')+'</tr>').join('');
  const totals=[['Subtotal',s.subtotal],['Discount',-s.discount],...Object.entries(s.charges),['GST @ '+s.gstRate+'%',s.gst],['Total',s.total]].map(([k,v])=>'<tr><td>'+e(k)+'</td><td>'+e(money_(s,v))+'</td></tr>').join('');
  const logo=a.logoId?DriveApp.getFileById(a.logoId).getBlob():null;
  const image=logo&&['image/png','image/jpeg'].includes(logo.getContentType())?'<img style="max-width:130px;max-height:70px" src="data:'+logo.getContentType()+';base64,'+Utilities.base64Encode(logo.getBytes())+'">':'';
  const terms=Object.entries(t).filter(([k,v])=>v).map(([k,v])=>'<b>'+e(k.replace(/([A-Z])/g,' $1'))+':</b> '+e(v)).join('<br>');
  const html='<!doctype html><html><head><style>body{font:11px Arial;color:#24223c}h1{color:#6546ee;font-size:24px}h2{background:#24223c;color:white;padding:7px;font-size:13px}table{width:100%;border-collapse:collapse}td,th{border:1px solid #d9d3e7;padding:6px;text-align:left;overflow-wrap:anywhere}th{background:#eee9fa}tr{page-break-inside:avoid}p{white-space:pre-wrap}</style></head><body>'+image+'<h1>'+e(a.name)+'</h1><p>'+e(join_([a.address,a.phone,a.email,a.website,a.gstin,a.iec,a.pan]))+'</p><h2>PROFORMA INVOICE · '+e(s.number)+'</h2><p>'+e(t.issueDate+' | Valid until '+t.validUntil+' | '+s.currency)+'</p><h2>Buyer / consignee</h2><p>'+e(join_([c.name,c.billing,c.taxId,c.contact,c.phone,c.email,c.consignee,c.shipping,c.notify,c.consigneeContact]))+'</p><h2>Goods & pricing</h2><table><tr>'+['Product','Make / specifications','HSN','Packing','Quantity','Rate','Amount'].map(v=>'<th>'+v+'</th>').join('')+'</tr>'+rows+'</table><h2>Totals</h2><table>'+totals+'</table><p>'+e(amountWords_(s))+'</p><h2>Commercial terms</h2>'+terms+'<h2>Bank & remittance</h2><p>'+e(join_([b.beneficiary,b.name,b.branch,b.account,b.ifsc,b.swift,b.adCode,b.address,b.intermediary]))+'</p><p>For '+e(a.name)+' | '+e(join_([a.signatory,a.designation]))+'</p><p>Proforma invoice — not a tax invoice.</p></body></html>';
  return Utilities.newBlob(html,'text/html','invoice.html').getAs('application/pdf');
}
function pdfData(id){owner_();const r=history_().find(x=>x[0]===id);if(!r)throw new Error('Invoice not found');const f=DriveApp.getFileById(r[9]);return {name:f.getName(),base64:Utilities.base64Encode(f.getBlob().getBytes())};}
function emailInvoice(id,to,subject,body,send){
  owner_();const r=history_().find(x=>x[0]===id);if(!r)throw new Error('Invoice not found');
  to=clean_(to,254);subject=clean_(subject,200);body=clean_(body,10000);
  if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to)||!subject||!body)throw new Error('Complete recipient, subject and message.');
  const options={attachments:[DriveApp.getFileById(r[9]).getBlob()]};
  if(send===true){GmailApp.sendEmail(to,subject,body,options);return 'Sent to '+to;}
  GmailApp.createDraft(to,subject,body,options);return 'Gmail draft created for '+to;
}
