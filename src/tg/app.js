/* ===== Thanksgiving portal: meal verification (helpers, sign-in, modal and log come from shared/core.js) ===== */
const VITRE=/^\d{2}[A-Z]{3,4}\d{4,5}$/;
const regOf=s=>String(s??'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const cleanReg=raw=>{const s=regOf(raw);const m=s.match(/\d{2}[A-Z]{3,4}\d{4,5}/);return m?m[0]:s};
const FOOD={veg:'Vegetarian',nonveg:'Non-Vegetarian'},FOODBIG={veg:'VEG',nonveg:'NON-VEG'};
// column D: "Vegetarian" / "Non-Vegetarian" (any case, extra spaces ignored); also veg, non veg, non-veg
const foodOf=v=>{const k=String(v??'').toLowerCase().replace(/[^a-z]/g,'');if(!k)return null;if(/^non(veg|vegetarian)$/.test(k)||k==='nv')return'nonveg';if(k==='veg'||k==='vegetarian'||k==='v')return'veg';return null};

let chan=null,MEAL=null,viewMeal=null,CUR=null,MEALS=[],INFO={};
const S={people:new Map(),served:new Map(),listAt:null};
let since=0,polling=false,pollAgain=false,pollT=0,lastOk=0,locked=true;
const isArchived=()=>!!(MEAL&&CUR&&MEAL!==CUR);
const mealName=id=>(MEALS.find(m=>m.id===id)||{}).name||'';
function logEdOf(){return MEAL}
function nudge(){try{chan&&chan.send({type:'broadcast',event:'changed',payload:{m:MEAL}})}catch(e){}}

/* ---------- data ---------- */
function resetState(){S.people.clear();S.served.clear();S.listAt=null;since=0}
let lastSig='';
async function poll(){
 if(!TOKEN||!sb)return;if(polling){pollAgain=true;return}polling=true;clearTimeout(pollT);
 try{
  const st=await rpc('tg_state',{p_token:TOKEN,p_meal:viewMeal||MEAL||'',p_since:since,p_list_at:S.listAt});
  const first=since===0;
  CUR=st.current;MEALS=st.meals;
  if(!viewMeal&&MEAL&&CUR!==MEAL){MEAL=CUR;resetState();mealUI();pollAgain=true;return} // the live meal changed: start again once this poll has finished
  MEAL=st.meal;INFO=st.info||{};
  if(st.people){S.people=new Map(st.people.map(p=>[p.reg,p]));S.listAt=INFO.listAt}
  for(const s of st.served)S.served.set(s.id,s);
  for(const k of st.tomb)S.served.delete(k);
  // the records table can hold 1,500 rows: rebuild it only when something changed, not on every poll
  const sig=JSON.stringify([MEAL,CUR,INFO,MEALS&&MEALS.length]);const changed=first||!!st.people||st.served.length>0||st.tomb.length>0||sig!==lastSig;lastSig=sig;
  since=st.now;lastOk=Date.now();setConn('on','Database live');dbBanner('');
  if(first){locked=false;mealUI()}
  if(changed||view!=='records')render();else listBanner();
 }catch(e){if(e.code!=='auth'){setConn('off','Reconnecting');if(Date.now()-lastOk>15000)dbBanner('Cannot reach the database right now ('+e.message+'). Scans are paused until it reconnects.')}}
 finally{polling=false;if(pollAgain){pollAgain=false;poll()}else pollT=setTimeout(poll,document.visibilityState==='visible'?2500:10000)}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')poll()});
function hasList(){return S.people.size>0}
function counts(){
 const t={exp:S.people.size,served:0,veg:0,nonveg:0,expVeg:0,expNon:0,man:0,sheets:new Map()};
 const sh=n=>{if(!t.sheets.has(n))t.sheets.set(n,{exp:0,served:0,veg:0,nonveg:0});return t.sheets.get(n)};
 for(const p of S.people.values()){if(p.food==='veg')t.expVeg++;else t.expNon++;for(const n of p.sheets)sh(n).exp++}
 for(const s of S.served.values()){t[s.food]++;if(s.kind==='manual'){t.man++;sh('Added by hand').served++;sh('Added by hand')[s.food]++}else{t.served++;for(const n of s.sheets){sh(n).served++;sh(n)[s.food]++}}}
 return t;
}

/* ---------- routing ---------- */
const VIEWS=['dashboard','scan','records','log','setup'];
const STAFFV=['dashboard','records','log'],ORGV=['setup'];
const allowed=v=>ORGV.includes(v)?isOrg():STAFFV.includes(v)?isStaff():true;
let view='scan',LOGV=null;
function applyRole(){for(const a of $$('#nav a'))a.hidden=(a.hasAttribute('data-staff')&&!isStaff())||(a.hasAttribute('data-org')&&!isOrg());$('#facBtn').hidden=!isStaff();$('#tdUp').hidden=!isOrg()}
function route(){let h=location.hash.slice(1).split('?')[0];if(!VIEWS.includes(h))h=isStaff()?'dashboard':'scan';if(!allowed(h))h='scan';
 view=h;for(const v of VIEWS)$('#v-'+v).classList.toggle('on',v===view);for(const a of $$('#nav a'))a.classList.toggle('on',a.dataset.v===view);
 render();if(view==='scan')focusScan();if(view==='log'){if(!LOGV)LOGV=logViewer($('#tlBox'),{portal:'tg'});LOGV.load()}}
addEventListener('hashchange',route);
function render(){({dashboard:rDash,scan:rScan,records:rRecords,setup:rSetup,log:()=>{}}[view]||(()=>{}))();listBanner()}
function mealUI(){
 const nm=mealName(MEAL);document.title='Registration and Reception · Thanksgiving Portal'+(isArchived()?' · '+nm:'');
 const b=$('#bArch');
 if(isArchived()){b.innerHTML=`Viewing ${esc(nm)}, read only. <a href="#setup" id="backCur">Back to ${esc(mealName(CUR))}</a>`;b.classList.add('show');$('#backCur').onclick=e=>{e.preventDefault();openMeal(null);location.hash=isOrg()?'setup':'dashboard'}}
 else b.classList.remove('show');
 syncScan();
}
function openMeal(id){viewMeal=id&&id!==CUR?id:null;MEAL=viewMeal||CUR;resetState();locked=true;recent.length=0;$('#tgRecent').innerHTML='';mealUI();render();poll()}
const NOLIST='Thanksgiving data is not here yet. Contact an organiser or manager to get it uploaded.';
function listBanner(){const b=$('#bList');const show=!locked&&!hasList()&&!isArchived();b.innerHTML=show?esc(NOLIST)+(isOrg()?' <a href="#setup">Upload it in Settings</a>':''):'';b.classList.toggle('show',show)}

/* ---------- dashboard ---------- */
function rDash(){
 const t=counts(),up=INFO.upload;
 $('#tdBar').classList.toggle('ok',hasList());
 $('#tdTitle').textContent=hasList()?`${mealName(MEAL)}: list uploaded`:'Thanksgiving list not uploaded';
 $('#tdInfo').textContent=hasList()?`${t.exp} people from ${up&&up.fileName||'the workbook'}${up&&up.copiedFrom?' (copied from '+up.copiedFrom+')':''} · ${up&&up.at?ago(up.at):''}${up&&up.by?' by '+up.by:''}`:NOLIST;
 $('#tdUp').textContent=hasList()?'Upload a new list':'Upload the list';
 const tiles=[[`${t.served}/${t.exp}`,'Served from the list'],[t.exp-t.served,'Not served yet'],[`${t.veg}`,`Veg served (${t.expVeg} veg in list)`],[`${t.nonveg}`,`Non-veg served (${t.expNon} non-veg in list)`],[t.man,'Faculty added by hand'],[t.veg+t.nonveg,'Total meals served']];
 H('#tdTiles',tiles.map(([v,l])=>`<div class="tile"><b class="mono">${esc(v)}</b><span>${esc(l)}</span></div>`).join(''));
 const pct=t.exp?Math.round(t.served/t.exp*100):0;$('#tdPct').textContent=pct+'%';$('#tdBarI').style.width=pct+'%';
 H('#tdSheets tbody',[...t.sheets.entries()].map(([n,x])=>`<tr><td><b>${esc(n)}</b></td><td class="mono">${n==='Added by hand'?'—':x.exp}</td><td class="mono">${x.served}</td><td class="mono">${x.veg}</td><td class="mono">${x.nonveg}</td></tr>`).join('')||'<tr><td colspan="5" class="mute">No list yet.</td></tr>');
}
$('#tdUp').addEventListener('click',()=>{location.hash='setup';$('#tuFile').click()});

/* ---------- scanning ---------- */
const scanEl=$('#tgIn');
function syncScan(){const off=locked||isArchived()||!TOKEN||!hasList();scanEl.disabled=off;scanEl.placeholder=!TOKEN?'Sign in first':isArchived()?'Earlier meal (read only)':locked?'Waiting for database':!hasList()?'No list uploaded yet':'Scan or type reg. no.';$('#facBtn').disabled=locked||isArchived()}
function focusScan(){if(modalOn)return;if(!scanEl.disabled)setTimeout(()=>{if(!modalOn&&view==='scan')scanEl.focus()},30)}
function setRes(cls,html){const el=$('#tgRes');el.className='result '+(cls||'');el.classList.remove('pop');void el.offsetWidth;el.classList.add('pop');el.innerHTML=html;return el}
const recent=[];
function addRecent(cls,reg,msg){recent.unshift({cls,reg,msg,at:Date.now()});recent.length=Math.min(recent.length,10);
 $('#tgRecent').innerHTML=recent.map(r=>`<li><span class="chip ${r.cls}">${{veg:'Veg',nonveg:'Non-veg',bad:'Refused',man:'By hand'}[r.cls]||''}</span><b class="mono">${esc(r.reg)}</b><span class="mute">${esc(r.msg)}</span><span class="small mute" style="margin-left:auto">${fmt(r.at).split(', ')[1]}</span></li>`).join('')}
function rScan(){
 $('#tsMeal').textContent=MEAL?mealName(MEAL)+(isArchived()?' (read only)':''):'';syncScan();
 if(!hasList()&&!locked){H('#tgPane',`<h3>No list yet</h3><p>${esc(NOLIST)}</p>`);if(!recent.length)setRes('bad',`<div class="t">No list uploaded</div><div class="d">${esc(NOLIST)}</div>`);return}
 const t=counts();
 H('#tgPane',`<h3>${esc(mealName(MEAL))}</h3><p class="big mono" style="margin:12px 0 4px">${t.served}/${t.exp}</p><p class="mute" style="margin:0 0 14px">Served from the list${t.man?` · ${t.man} faculty added by hand`:''}</p><dl class="kv"><dt>Veg served</dt><dd>${t.veg}</dd><dt>Non-veg served</dt><dd>${t.nonveg}</dd><dt>Not served yet</dt><dd>${t.exp-t.served}</dd></dl>`);
 if($('#tgRes .t').textContent==='No list uploaded')setRes('',`<div class="t">Ready</div><div class="d">Scan an ID card.</div>`);
}
const Qs={q:[],busy:false,last:{reg:'',at:0}};
scanEl.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Tab'&&scanEl.value){e.preventDefault();const v=scanEl.value;scanEl.value='';if(nrm(v)){Qs.q.push(v);pump()}}});
document.addEventListener('keydown',e=>{if(modalOn||view!=='scan')return;const a=document.activeElement;if(a&&(a.tagName==='INPUT'||a.tagName==='SELECT'||a.tagName==='TEXTAREA'))return;
 if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!scanEl.disabled){e.preventDefault();scanEl.focus();scanEl.value+=e.key}});
modalHook=()=>{if(view==='scan'){pump();focusScan()}};
async function pump(){if(Qs.busy)return;Qs.busy=true;
 try{while(Qs.q.length&&!modalOn){const reg=cleanReg(Qs.q.shift());
   if(reg&&reg===Qs.last.reg&&Date.now()-Qs.last.at<2500){Qs.last.at=Date.now();toast(`Repeat scan of ${reg} ignored`);continue}
   Qs.last={reg,at:Date.now()};
   try{await doScan(reg)}catch(e){setRes('bad',`<div class="t">Could not complete</div><div class="d">${esc(e&&e.message||'Database error. Scan again.')}</div>`);addRecent('bad',reg,'error')}
 }}finally{Qs.busy=false}
 focusScan();
}
const who=s=>`<dl class="kv"><dt>Name</dt><dd>${esc(s.name||'—')}</dd>${s.reg?`<dt>Reg. no.</dt><dd class="mono">${esc(s.reg)}</dd>`:''}<dt>Role</dt><dd>${esc(s.position||'—')}</dd>${s.sheets&&s.sheets.length?`<dt>From sheet</dt><dd>${esc(s.sheets.join(', '))}</dd>`:''}</dl>`;
async function doScan(reg){
 if(!/^[A-Z0-9]{5,15}$/.test(reg)){setRes('bad',`<div class="t">Not a registration number</div><div class="d">"${esc(reg)}" does not look like a reg. no. Scan again or type it.</div>`);addRecent('bad',reg||'?','invalid');rrLog('rejected','Invalid registration number scanned: '+reg,{reg});return}
 setRes('',`<div class="t">Checking…</div><div class="d mono">${esc(reg)}</div>`);
 const r=await rpc('tg_scan',{p_token:TOKEN,p_meal:MEAL,p_reg:reg,p_who:WHO});
 if(r.notfound){setRes('bad',`<div class="t">Not in the list</div><div class="d"><b class="mono">${esc(reg)}</b> is not on the Thanksgiving list.</div>`);addRecent('bad',reg,'not in list');
  openModal({title:'Not in the Thanksgiving list',cls:'bad',body:`<p style="margin-top:0"><b class="mono">${esc(reg)}</b> is not on the list for ${esc(mealName(MEAL))}. No meal was marked.</p><p>Ask an organiser or a manager.${isStaff()?' Faculty without a VIT reg. no. can be added with "Add faculty by hand".':''}</p>`,buttons:[{label:'OK',cls:'pri',onClick:closeModal}]});return}
 if(r.dup){const d=r.dup;setRes('bad',`<div class="t">Already served</div><div class="d"><b>${esc(d.name)}</b> (<span class="mono">${esc(d.reg)}</span>) was already served at <b>${esc(fmt(d.ts))}</b>, scanned by ${esc(d.by)}. One serving per person per meal.</div><div class="d">${esc(FOOD[d.food])}</div>`);addRecent('bad',reg,'already served at '+fmt(d.ts).split(', ')[1]);poll();return}
 const s=r.rec;S.served.set(s.id,s);render();nudge();poll();
 setRes(s.food,`<div class="food">${FOODBIG[s.food]}</div><div class="t">${esc(s.name)}</div>${who(s)}`);addRecent(s.food,reg,s.name+' · '+(s.position||s.sheets.join(', ')));
}

/* ---------- faculty by hand (organisers and managers) ---------- */
$('#facBtn').addEventListener('click',()=>{
 if(locked||isArchived())return;
 openModal({title:'Add faculty by hand',cls:'man',
  body:`<p style="margin-top:0" class="small">For faculty without a VIT reg. no. Saving counts as one meal served for ${esc(mealName(MEAL))} and is logged under your name.</p>
  <label for="fcDesc">Who they are (name / designation / department)</label><input id="fcDesc" maxlength="160" data-autofocus autocomplete="off" placeholder="e.g. Dr. R. Kumar, Associate Professor, SCOPE">
  <label>Food</label><div class="seg" role="radiogroup"><label><input type="radio" name="fcFood" value="veg">Vegetarian</label><label><input type="radio" name="fcFood" value="nonveg">Non-Vegetarian</label></div>
  <p class="ferr" id="fcErr"></p>`,
  buttons:[{label:'Cancel',onClick:closeModal},{label:'Save and serve',cls:'pri',onClick:async btn=>{
   const d=nrm($('#fcDesc').value),f=($('input[name=fcFood]:checked')||{}).value;
   if(!d)return $('#fcErr').textContent='Describe who they are.';if(!f)return $('#fcErr').textContent='Choose Vegetarian or Non-Vegetarian.';
   btn.disabled=true;
   try{const r=await rpc('tg_manual',{p_token:TOKEN,p_meal:MEAL,p_desc:d,p_food:f,p_who:WHO});const s=r.rec;S.served.set(s.id,s);closeModal();render();nudge();poll();
    if(view==='scan'){setRes(s.food,`<div class="food">${FOODBIG[s.food]}</div><div class="t">${esc(s.name)}</div><div class="d">Faculty added by hand · ${esc(fmt(s.ts))}</div>`);addRecent('man','FACULTY',s.name)}else toast('Faculty added and served')}
   catch(e){btn.disabled=false;$('#fcErr').textContent='Could not save: '+e.message}}}]});
});

/* ---------- records ---------- */
let RT='served';
function sheetsAll(){const s=new Set();for(const p of S.people.values())p.sheets.forEach(x=>s.add(x));return[...s]}
function rRecords(){
 for(const b of $$('#trTabs button'))b.setAttribute('aria-selected',String(b.dataset.rt===RT));
 const sel=$('#trSheet'),v=sel.value;sel.innerHTML='<option value="">All sheets</option>'+sheetsAll().map(n=>`<option>${esc(n)}</option>`).join('')+(RT==='served'?'<option value="__hand">Faculty added by hand</option>':'');sel.value=[...sel.options].some(o=>o.value===v)?v:'';
 const q=$('#trQ').value.toLowerCase().trim(),f=$('#trFood').value,sh=sel.value;
 const m=x=>(!f||x.food===f)&&(!sh||(sh==='__hand'?x.kind==='manual':(x.sheets||[]).includes(sh)))&&(!q||[x.name,x.reg,x.position,(x.sheets||[]).join(' ')].join(' ').toLowerCase().includes(q));
 const head=$('#trTbl thead'),body=$('#trTbl tbody');let rows;
 if(RT==='served'){
  rows=[...S.served.values()].filter(m).sort((a,b)=>b.ts-a.ts);
  H(head,'<tr><th>Name</th><th>Reg. no.</th><th>Role</th><th>Sheet</th><th>Food</th><th>Served at</th><th>By</th><th></th></tr>');
  H(body,rows.slice(0,1500).map(s=>`<tr><td><b>${esc(s.name)}</b></td><td class="mono">${esc(s.reg||'—')}</td><td>${esc(s.position)}</td><td class="small">${esc(s.kind==='manual'?'Added by hand':s.sheets.join(', '))}</td><td><span class="chip ${s.food}">${FOOD[s.food]}</span></td><td class="small">${esc(fmt(s.ts))}</td><td class="small">${esc(s.by)}</td><td>${isArchived()?'':`<button class="sm ghost" data-rm="${esc(s.id)}">Remove</button>`}</td></tr>`).join('')||'<tr><td colspan="8" class="mute">Nobody served yet.</td></tr>');
 }else{
  rows=[...S.people.values()].filter(p=>!S.served.has(p.reg)).map(p=>({...p,kind:'list'})).filter(m).sort((a,b)=>a.name.localeCompare(b.name));
  H(head,'<tr><th>Name</th><th>Reg. no.</th><th>Role</th><th>Sheet</th><th>Food</th></tr>');
  H(body,rows.slice(0,1500).map(p=>`<tr><td><b>${esc(p.name)}</b></td><td class="mono">${esc(p.reg)}</td><td>${esc(p.position)}</td><td class="small">${esc(p.sheets.join(', '))}</td><td><span class="chip ${p.food}">${FOOD[p.food]}</span></td></tr>`).join('')||`<tr><td colspan="5" class="mute">${hasList()?'Everyone on the list has been served.':'No list yet.'}</td></tr>`);
 }
 $('#trCount').textContent=`${rows.length} ${RT==='served'?'served':'not served yet'}${rows.length>1500?' (first 1500 shown; the Excel download has all)':''}`;
}
$('#trTabs').addEventListener('click',e=>{const b=e.target.closest('[data-rt]');if(!b)return;RT=b.dataset.rt;rRecords()});
const soon=f=>{let t=0;return()=>{clearTimeout(t);t=setTimeout(f,90)}}; // typing in a search box: redraw once the typing pauses
$('#trQ').addEventListener('input',soon(rRecords));['#trFood','#trSheet'].forEach(s=>$(s).addEventListener('input',rRecords));
$('#trTbl').addEventListener('click',e=>{const b=e.target.closest('[data-rm]');if(!b)return;const s=S.served.get(b.dataset.rm);if(!s)return;
 openModal({title:'Remove this serving?',cls:'bad',
  body:`<p style="margin-top:0">This removes the meal served to <b>${esc(s.name)}</b>${s.reg?` (<span class="mono">${esc(s.reg)}</span>)`:''} at ${esc(fmt(s.ts))}, ${esc(FOOD[s.food])}.${s.reg?' They can then be scanned again.':''} A copy stays in the log.</p><label for="rmWhy">Reason</label><input id="rmWhy" data-autofocus maxlength="140" placeholder="e.g. scanned the wrong card"><p class="ferr" id="rmErr"></p>`,
  buttons:[{label:'Keep it',onClick:closeModal},{label:'Remove',cls:'dan',onClick:async btn=>{const why=nrm($('#rmWhy').value);if(!why){$('#rmErr').textContent='Enter a reason.';return}
   btn.disabled=true;try{const r=await rpc('tg_remove',{p_token:TOKEN,p_meal:MEAL,p_id:s.id,p_reason:why,p_who:WHO});S.served.delete(s.id);closeModal();render();nudge();poll();toast(r.gone?'That record was already removed':'Removed')}
   catch(e){btn.disabled=false;$('#rmErr').textContent='Could not remove: '+e.message}}}]})});
$('#trEx').addEventListener('click',async()=>{const msg=$('#trMsg');msg.textContent='Building workbook…';
 try{await loadLib('exceljs');const wb=new ExcelJS.Workbook();
  const add=(name,cols,rows)=>{const ws=wb.addWorksheet(name);ws.columns=cols.map(c=>({header:c[0],key:c[1],width:c[2],style:c[3]?{numFmt:'@'}:{}}));rows.forEach(r=>{const row=ws.addRow(r);const c=row.getCell('food');c.fill={type:'pattern',pattern:'solid',fgColor:{argb:r.food==='Vegetarian'?'FFD7F2D3':'FFFFE3C2'}}});styleHead(ws)};
  const served=[...S.served.values()].sort((a,b)=>a.ts-b.ts);
  add('Served',[['S. No.','n',8],['Name','name',34],['Registration Number','reg',20,1],['Role / Position','pos',24],['Sheet','sheet',20],['Food','food',16],['How','how',14],['Date & Time Served','ts',22],['Served By','by',24]],
   served.map((s,i)=>({n:i+1,name:s.name,reg:s.reg||'',pos:s.position,sheet:s.kind==='manual'?'Added by hand':s.sheets.join(', '),food:FOOD[s.food],how:s.kind==='manual'?'By hand':'Scan',ts:fmtX(s.ts),by:s.by})));
  const wait=[...S.people.values()].filter(p=>!S.served.has(p.reg)).sort((a,b)=>a.name.localeCompare(b.name));
  add('Not Served Yet',[['S. No.','n',8],['Name','name',34],['Registration Number','reg',20,1],['Role / Position','pos',24],['Sheet','sheet',20],['Food','food',16]],wait.map((p,i)=>({n:i+1,name:p.name,reg:p.reg,pos:p.position,sheet:p.sheets.join(', '),food:FOOD[p.food]})));
  await save(`${slug(mealName(MEAL)||'Thanksgiving')}_Thanksgiving_${stamp()}.xlsx`,wb);
  rrLog('download',`Downloaded the Thanksgiving register of ${mealName(MEAL)} (${served.length} served, ${wait.length} not served)`);
  msg.textContent=`Downloaded: ${served.length} served, ${wait.length} not served yet.`}catch(e){msg.textContent='Export failed: '+(e.message||e)}});

/* ---------- settings: upload, meals (organisers) ---------- */
// every sheet: A name, B reg. no., C position, D veg / non-veg. Reading starts at the first row whose B looks like a VIT reg. no.
function parseWorkbook(wb){
 const people=new Map(),sheets=[],skippedRows=[],conflicts=[];
 for(const name of wb.SheetNames){
  const rows=XLSX.utils.sheet_to_json(wb.Sheets[name],{header:1,defval:'',raw:false,blankrows:true});
  const start=rows.findIndex(r=>VITRE.test(regOf(r[1])));
  const info={name,read:0,skipped:0,heading:start<0?rows.length:start};
  if(start<0){if(rows.some(r=>r.some(v=>nrm(v))))info.note='no reg. no. found in column B';sheets.push(info);continue}
  for(let i=start;i<rows.length;i++){const r=rows[i]||[];if(!r.some(v=>nrm(v)))continue;
   const reg=regOf(r[1]),food=foodOf(r[3]),row=i+1;
   const skip=why=>{info.skipped++;if(skippedRows.length<300)skippedRows.push({sheet:name,row,why,name:nrm(r[0]),reg:nrm(r[1])})};
   if(!reg){skip('no reg. no.');continue}
   if(!/^[A-Z0-9]{5,15}$/.test(reg)){skip('reg. no. not valid');continue}
   if(!food){skip(nrm(r[3])?`food "${nrm(r[3])}" is not Vegetarian / Non-Vegetarian`:'food (column D) empty');continue}
   const o=people.get(reg);
   if(o){if(o.sheets.includes(name)){skip('same reg. no. again on this sheet');continue}
    o.sheets.push(name);if(o.food!==food)conflicts.push({reg,name:o.name,sheets:o.sheets.slice(),food:o.food,other:food});info.read++;continue}
   people.set(reg,{reg,name:nrm(r[0]),position:nrm(r[2]),food,sheets:[name],row});info.read++;
  }
  sheets.push(info);
 }
 return {people:[...people.values()],sheets,skippedRows,conflicts};
}
let UP=null;
$('#tuFile').addEventListener('change',async e=>{
 const f=e.target.files[0];if(!f)return;const msg=$('#tuMsg');msg.textContent='Reading the workbook…';$('#tuPrev').innerHTML='';
 try{await loadLib('xlsx');const wb=/\.csv$/i.test(f.name)?XLSX.read(await f.text(),{type:'string',raw:true}):XLSX.read(await f.arrayBuffer(),{type:'array'});
  UP={...parseWorkbook(wb),fileName:f.name};msg.textContent='';drawUpload();
 }catch(err){msg.textContent='Could not read this file: '+(err.message||err)}
});
function drawUpload(){
 const u=UP,veg=u.people.filter(p=>p.food==='veg').length,multi=u.people.filter(p=>p.sheets.length>1);
 $('#tuPrev').innerHTML=`<div class="tiles"><div class="tile"><b class="mono">${u.people.length}</b><span>People</span></div><div class="tile"><b class="mono">${veg}</b><span>Vegetarian</span></div><div class="tile"><b class="mono">${u.people.length-veg}</b><span>Non-Vegetarian</span></div><div class="tile"><b class="mono">${u.sheets.length}</b><span>Sheets read</span></div></div>
 <div class="scroll"><table class="stack" id="tuSheets"><thead><tr><th>Sheet</th><th>People read</th><th>Rows skipped</th><th>Heading rows</th></tr></thead><tbody>${u.sheets.map(s=>`<tr><td><b>${esc(s.name)}</b>${s.note?` <span class="chip bad">${esc(s.note)}</span>`:''}</td><td class="mono">${s.read}</td><td class="mono">${s.skipped}</td><td class="mono">${s.heading}</td></tr>`).join('')}</tbody></table></div>
 ${multi.length?`<p class="small"><span class="chip add">Check</span> ${multi.length} reg. no.${multi.length===1?' is':'s are'} on more than one sheet (served once per meal; both sheet names kept): ${esc(multi.slice(0,8).map(p=>p.reg+' ('+p.sheets.join(', ')+')').join('; '))}${multi.length>8?' …':''}</p>`:''}
 ${u.conflicts.length?`<p class="small"><span class="chip bad">Check</span> ${u.conflicts.length} of them say Vegetarian on one sheet and Non-Vegetarian on another; the first sheet is used: ${esc(u.conflicts.slice(0,6).map(c=>c.reg+' '+c.name).join('; '))}</p>`:''}
 ${u.skippedRows.length?`<details><summary class="small">Rows skipped (${u.skippedRows.length})</summary><div class="scroll"><table class="stack"><thead><tr><th>Sheet</th><th>Row</th><th>Why</th><th>Name</th><th>Reg. no.</th></tr></thead><tbody>${u.skippedRows.map(r=>`<tr><td>${esc(r.sheet)}</td><td class="mono">${r.row}</td><td>${esc(r.why)}</td><td>${esc(r.name)}</td><td class="mono">${esc(r.reg)}</td></tr>`).join('')}</tbody></table></div></details>`:''}
 <div class="rowbtn"><button class="pri" id="tuGo" ${u.people.length?'':'disabled'}>Upload this list${hasList()?' (replaces the current one)':''}</button></div>`;
 $('#tuGo').onclick=async()=>{const b=$('#tuGo');b.disabled=true;$('#tuMsg').textContent='Saving the list…';
  try{const r=await rpc('tg_upload',{p_token:TOKEN,p_meal:MEAL,p_people:u.people,p_meta:{fileName:u.fileName,sheets:u.sheets.map(s=>({name:s.name,read:s.read,skipped:s.skipped})),onTwoSheets:multi.length,foodConflicts:u.conflicts.length},p_who:WHO});
   $('#tuMsg').textContent=`Done: ${r.people} people on the list for ${mealName(MEAL)}. Counters get it within seconds.`;$('#tuFile').value='';UP=null;$('#tuPrev').innerHTML='';S.listAt=null;nudge();poll()}
  catch(e){b.disabled=false;$('#tuMsg').textContent='Could not save: '+e.message}};
}
let setupFor=null;
function rSetup(){
 if(!isOrg())return;
 if(setupFor!==MEAL){setupFor=MEAL;$('#tmName').value=mealName(MEAL)}
 const up=INFO.upload;
 $('#tuStatus').innerHTML=up&&up.at?`<span class="chip ok">Uploaded</span> ${esc(up.fileName||'')} · ${up.people} people · ${esc(ago(up.at))} by ${esc(up.by||'')}${up.sheets?'<br>'+up.sheets.map(s=>`${esc(s.name)}: ${s.read} read, ${s.skipped} skipped`).join(' · '):''}${up.copiedFrom?'<br>Copied from '+esc(up.copiedFrom):''}`:'<span class="chip bad">Not uploaded yet</span>';
 H('#tmTbl tbody',MEALS.slice().reverse().map(m=>`<tr><td><b>${esc(m.name)}</b></td><td class="small">${esc(fmt(m.createdAt))}</td><td>${m.id===CUR?'<span class="chip ok">Current</span>':'<span class="chip pend">Read only</span>'}${m.id===MEAL&&m.id!==CUR?' <span class="chip man">Viewing</span>':''}</td><td>${m.id!==MEAL?`<button class="sm ghost" data-view-meal="${esc(m.id)}">${m.id===CUR?'Back to current':'View (read only)'}</button>`:''}</td></tr>`).join(''));
 for(const el of $$('#v-setup input,#v-setup button'))if(!el.dataset.viewMeal)el.disabled=isArchived();
}
$('#tmTbl').addEventListener('click',e=>{const b=e.target.closest('[data-view-meal]');if(b){openMeal(b.dataset.viewMeal);toast(viewMeal?'Viewing an earlier meal (read only)':'Back to the current meal')}});
$('#tmSave').addEventListener('click',async()=>{const n=nrm($('#tmName').value);if(!n)return toast('Enter a name');try{await rpc('tg_rename',{p_token:TOKEN,p_meal:MEAL,p_name:n,p_who:WHO});setupFor=null;nudge();poll();toast('Name saved')}catch(e){toast('Could not save: '+e.message)}});
$('#tmNew').addEventListener('click',()=>{
 openModal({title:'Start a new meal',cls:'neu',
  body:`<p style="margin-top:0">Counters start from zero for the new meal. <b>${esc(mealName(MEAL))}</b> becomes read only; its records can still be viewed and downloaded here.</p><label for="nmName">New meal name</label><input id="nmName" data-autofocus maxlength="60" placeholder="e.g. Thanksgiving dinner, day 2"><label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0"><input type="checkbox" id="nmCopy" checked>Use the same list (otherwise upload a new one after starting)</label><p class="ferr" id="nmErr"></p>`,
  buttons:[{label:'Cancel',onClick:closeModal},{label:'Start new meal',cls:'pri',onClick:async btn=>{const n=nrm($('#nmName').value);if(!n){$('#nmErr').textContent='Enter the new meal name.';return}
   btn.disabled=true;try{await rpc('tg_new_meal',{p_token:TOKEN,p_name:n,p_copy:$('#nmCopy').checked,p_who:WHO});closeModal();viewMeal=null;MEAL=null;resetState();toast(n+' started. The previous meal is read only.',4500);nudge();await poll()}
   catch(e){btn.disabled=false;$('#nmErr').textContent=e.message}}}]});
});

/* ---------- start ---------- */
function onSignedOut(msg){resetState();locked=true;syncScan();go(signInUrl(msg))}
boot({ready:async()=>{
 try{chan=sb.channel('tg-changes');chan.on('broadcast',{event:'changed'},()=>poll()).subscribe()}catch(e){}
 applyRole();setConn('warn','Connecting');route();poll();
}}).catch(e=>{setConn('off','Error');dbBanner('Could not start: '+(e&&e.message||e))});
