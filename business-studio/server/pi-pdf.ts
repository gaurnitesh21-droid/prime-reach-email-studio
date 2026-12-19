import {PDFDocument,StandardFonts,rgb,PDFFont,PDFPage} from 'pdf-lib';
import {type Snapshot,money,amountWords,layoutSettings} from './pi-core.ts';
import {bytes64} from './mail-core.ts';
export type PiEnv={GOOGLE_CLIENT_ID:string;GOOGLE_CLIENT_SECRET:string;PI_GOOGLE_REFRESH_TOKEN?:string;PI_TEMPLATE_ID?:string;PI_FOLDER_ID?:string};
const MAP={domestic:{tab:'Domestic PI',start:17,end:55,cols:9,control:'K'},compact:{tab:'Compact Style PI',start:24,end:66,cols:10,control:'M'},export:{tab:'Proforma Invoice Template',start:26,end:78,cols:10,control:'M'}} as const;
const join_=(a:unknown[])=>a.filter(Boolean).join(' | ');
type Original=Omit<Snapshot,'items'>&{number:string;template:string;decimals:number;items:(Snapshot['items'][number]&{amount:number})[];subtotal:number;discount:number;charges:Record<string,number>;gst:number;total:number};
const money_=(s:Original,n:number)=>money(s.currency,Math.round(n*10**s.decimals));
const amountWords_=(s:Original)=>amountWords(s.currency,Math.round(s.total*10**s.decimals));
export function originalValues(snapshot:Snapshot,number:string){
 const m=MAP[snapshot.layout as keyof typeof MAP],tab="'"+m.tab+"'",scale=10**snapshot.totals.decimals;
 const s:Original={...snapshot,number,template:snapshot.layout,decimals:snapshot.totals.decimals,items:snapshot.items.map(p=>({...p,amount:p.amount/scale})),subtotal:snapshot.totals.subtotal/scale,discount:snapshot.totals.discount/scale,charges:Object.fromEntries(Object.entries(snapshot.totals.charges).map(([k,v])=>[k,v/scale])),gst:snapshot.totals.gst/scale,total:snapshot.totals.total/scale};
 const values:{range:string;values:unknown[][]}[]=[];
 values.push({range:tab+'!'+m.control+'3:'+m.control+'5',values:[[s.items.length],[Number(s.discountRate)],[Number(s.gstRate)]]});
 const rows=Array.from({length:25},(_,i)=>{const p=s.items[i];return p?[i+1,p.name,join_([p.make,p.grade,p.specification]),p.hsn,p.packing,Number(p.qty),p.unit,Number(p.rate),p.amount,...(s.template==='export'?[p.remarks]:[])]:Array(s.template==='export'?10:9).fill('')});
 values.push({range:tab+'!A'+m.start,values:rows});
    const c=s.customer,a=s.seller,b=s.bank,t=s.terms,put=(cell:string,v:unknown)=>values.push({range:tab+'!'+cell,values:[[v??'']]}),contact=join_([a.phone,a.email,a.website]),buyer=join_([c.contact,c.phone,c.email]);
    const bankText=join_([b.name,b.branch,b.beneficiary,'A/C '+b.account,b.ifsc&&'IFSC '+b.ifsc,b.swift&&'SWIFT '+b.swift,b.adCode&&'AD '+b.adCode,b.address,b.intermediary]);
    const chargeText=Object.keys(s.charges).filter(k=>s.charges[k]).map(k=>k+': '+money_(s,s.charges[k])).join(' | ');
    const extra=join_([chargeText,t.taxTreatment,t.notes]);
    const companyIsOriginal=true;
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

 return {m,values};
}
async function googleToken(e:PiEnv){if(!e.PI_GOOGLE_REFRESH_TOKEN||!e.PI_TEMPLATE_ID||!e.PI_FOLDER_ID)throw Error('Original Google Sheets rendering is not configured');const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:e.GOOGLE_CLIENT_ID,client_secret:e.GOOGLE_CLIENT_SECRET,refresh_token:e.PI_GOOGLE_REFRESH_TOKEN,grant_type:'refresh_token'})});if(!r.ok)throw Error('Google invoice authorization failed');const t=await r.json() as {access_token?:string};if(!t.access_token)throw Error('Google invoice authorization failed');return t.access_token}
async function call<T>(token:string,url:string,method='GET',body?:unknown){const r=await fetch(url,{method,headers:{Authorization:'Bearer '+token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});if(!r.ok)throw Error('Google invoice operation failed ('+r.status+')');return await r.json() as T}
export async function originalPdf(e:PiEnv,s:Snapshot,number:string){
 if(s.seller.name.toLowerCase()!=='prime reach exporters')throw Error('Original branded workbook is reserved for Prime Reach Exporters; use enhanced design for other sellers');
 const token=await googleToken(e),drive='https://www.googleapis.com/drive/v3/files/',sheets='https://sheets.googleapis.com/v4/spreadsheets/';
 const copy=await call<{id:string}>(token,drive+encodeURIComponent(e.PI_TEMPLATE_ID!)+'/copy?supportsAllDrives=true&fields=id','POST',{name:'Temporary PI '+crypto.randomUUID(),parents:[e.PI_FOLDER_ID]});
 try{const {m,values}=originalValues(s,number);const info=await call<{sheets:{properties:{sheetId:number;title:string}}[]}>(token,sheets+copy.id+'?fields=sheets(properties(sheetId,title))');const sheet=info.sheets.find(x=>x.properties.title===m.tab);if(!sheet)throw Error('Original template tab not found');const gid=sheet.properties.sheetId;
 const rowRange={sheetId:gid,dimension:'ROWS',startIndex:m.start-1,endIndex:m.start+24};
 const requests:unknown[]=[{updateDimensionProperties:{range:rowRange,properties:{hiddenByUser:false},fields:'hiddenByUser'}},{setDataValidation:{range:{sheetId:gid,startRowIndex:m.start-1,endRowIndex:m.start+24,startColumnIndex:0,endColumnIndex:s.layout==='export'?10:9}}}];
 if(s.items.length<25)requests.push({updateDimensionProperties:{range:{...rowRange,startIndex:m.start-1+s.items.length},properties:{hiddenByUser:true},fields:'hiddenByUser'}});
 const pattern=s.totals.decimals?'#,##0.'+'0'.repeat(s.totals.decimals):'#,##0';
 const base=s.layout==='domestic'?43:s.layout==='compact'?50:54;
 for(const range of [{sheetId:gid,startRowIndex:m.start-1,endRowIndex:m.start+24,startColumnIndex:7,endColumnIndex:9},{sheetId:gid,startRowIndex:base-1,endRowIndex:base+(s.layout==='domestic'?4:6),startColumnIndex:s.layout==='domestic'?8:9,endColumnIndex:s.layout==='domestic'?9:10}])requests.push({repeatCell:{range,cell:{userEnteredFormat:{numberFormat:{type:'NUMBER',pattern}}},fields:'userEnteredFormat.numberFormat'}});
 await call(token,sheets+copy.id+':batchUpdate','POST',{requests});await call(token,sheets+copy.id+'/values:batchUpdate','POST',{valueInputOption:'RAW',data:values});
 const res=await fetch('https://docs.google.com/spreadsheets/d/'+copy.id+'/export?format=pdf&size=A4&portrait=true&fitw=true&gridlines=false&sheetnames=false&printtitle=false&pagenumbers=false&gid='+gid+'&r1=0&c1=0&r2='+m.end+'&c2='+m.cols,{headers:{Authorization:'Bearer '+token}});if(!res.ok||!res.headers.get('Content-Type')?.includes('pdf'))throw Error('Original template PDF export failed');return new Uint8Array(await res.arrayBuffer());
 }finally{try{await call(token,drive+copy.id+'?supportsAllDrives=true','PATCH',{trashed:true})}catch{/* private temporary file may require manual cleanup */}}
}
export async function enhancedPdf(s:Snapshot,number:string){
 const settings=layoutSettings(s.settings),doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const color=rgb(...[1,3,5].map(i=>parseInt(s.settings.accent.slice(i,i+2),16)/255) as [number,number,number]),ink=rgb(.12,.15,.19),muted=rgb(.35,.4,.45);
 let page:PDFPage,y=0;const W=595.28,H=841.89,L=settings.margin==='narrow'?28:settings.margin==='wide'?48:38,R=W-L,rowStep=settings.density==='compact'?10:12,rowPad=settings.density==='compact'?7:10;
 function newPage(){page=doc.addPage([W,H]);y=H-42;page.drawText(s.seller.name,{x:L,y,size:15,font:bold,color});y-=23;page.drawText(number,{x:L,y,size:9,font,color:muted});y-=22}
 function wrap(text:string,f:PDFFont,size:number,width:number){const out:string[]=[];for(const para of text.split('\n')){let line='';for(const word of para.split(/\s+/)){const candidate=line?line+' '+word:word;if(f.widthOfTextAtSize(candidate,size)<=width){line=candidate;continue}if(line)out.push(line);line='';for(const ch of word){if(f.widthOfTextAtSize(line+ch,size)>width){out.push(line);line=''}line+=ch}}out.push(line)}return out}
 function ensure(h:number){if(y-h<42)newPage()}
 function line(t:string,size=10,f=font,c=ink){for(const v of wrap(t,f,size,R-L)){ensure(size+5);page.drawText(v,{x:L,y,size,font:f,color:c});y-=size+5}}
 function section(t:string){ensure(34);y-=7;page.drawRectangle({x:L,y:y-15,width:R-L,height:21,...(settings.sectionStyle==='outlined'?{borderColor:color,borderWidth:1,color:rgb(1,1,1)}:{color})});page.drawText(t,{x:L+8,y:y-9,size:10,font:bold,color:settings.sectionStyle==='outlined'?color:rgb(1,1,1)});y-=28}
 function tableRow(cells:string[],widths:number[],heading=false){const totalWidth=widths.reduce((a,b)=>a+b,0);widths=widths.map(w=>w*(R-L)/totalWidth);const lines=cells.map((v,i)=>wrap(v,heading?bold:font,8.5,widths[i]-10)),height=Math.max(...lines.map(x=>x.length))*rowStep+rowPad;ensure(height);if(height>H-120)throw Error('Product description too long for a PDF row');let x=L;for(let i=0;i<cells.length;i++){page.drawRectangle({x,y:y-height,width:widths[i],height,borderWidth:.45,borderColor:rgb(.82,.85,.87),color:heading?rgb(.93,.95,.95):rgb(1,1,1)});lines[i].forEach((v,j)=>page.drawText(v,{x:x+5,y:y-(settings.density==='compact'?10:12)-j*rowStep,size:8.5,font:heading?bold:font,color:ink}));x+=widths[i]}y-=height}
 try{newPage();line(s.settings.title,22,bold,color);line(s.layout==='domestic'?'Domestic PI':s.layout==='compact'?'Compact export PI':'Export proforma invoice',10,font,muted);line(join_([s.terms.issueDate,'Valid until '+s.terms.validUntil,s.currency]));line(join_([s.seller.address,s.seller.phone,s.seller.email,s.seller.website,s.seller.gstin&&'GSTIN '+s.seller.gstin,s.seller.iec&&'IEC '+s.seller.iec,s.seller.pan&&'PAN '+s.seller.pan]));section('BUYER / CONSIGNEE');line(s.customer.name,12,bold);line(join_([s.customer.billing,s.customer.taxId,s.customer.contact,s.customer.phone,s.customer.email]));line(join_([s.customer.consignee,s.customer.shipping,s.customer.notify,s.customer.consigneeContact]));section('GOODS & PRICING');const widths=[25,174,60,65,91,104];tableRow(['#','Product / specifications','HSN','Quantity','Rate','Amount'],widths,true);s.items.forEach((p,i)=>tableRow([String(i+1),join_([p.name,p.make,p.grade,p.specification,p.packing,p.origin,p.remarks]),p.hsn,p.qty+' '+p.unit,s.currency+' '+p.rate,money(s.currency,p.amount)],widths));section('COMMERCIAL TOTALS');const t=s.totals;for(const [label,v] of [['Subtotal',t.subtotal],['Discount @ '+s.discountRate+'%',-t.discount],...Object.entries(t.charges),['Taxable amount',t.taxable],['GST / tax @ '+s.gstRate+'%',t.gst],['TOTAL',t.total]] as [string,number][])tableRow([label,money(s.currency,v)],[315,204],label==='TOTAL');line(amountWords(s.currency,t.total),10,bold);const termsSection=()=>{section('TERMS');for(const [k,v] of Object.entries(s.terms))if(v)line(k.replace(/([A-Z])/g,' $1')+': '+v)};const bankSection=()=>{section('BANK & REMITTANCE');for(const [k,v] of Object.entries(s.bank))if(v&&!['id','sellerId','version'].includes(k))line(k+': '+v)};if(settings.bankPosition==='before-terms'){bankSection();termsSection()}else{termsSection();bankSection()}line('For '+s.seller.name,11,bold);line(join_([s.seller.signatory,s.seller.designation]));line(s.settings.footer,9,font,muted);return await doc.save()}catch(err){if(String(err).includes('WinAnsi'))throw Error('Enhanced PDF font does not support one or more characters; use original Google template or Latin-script text');throw err}
}
export async function renderPdf(e:PiEnv,s:Snapshot,number:string){const bytes=s.design==='original'?await originalPdf(e,s,number):await enhancedPdf(s,number);if(bytes.length>650000)throw Error('PDF exceeds current private storage limit (650 KB)');return bytes64(bytes)}
