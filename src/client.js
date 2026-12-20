/* ---------- config ---------- */
const SB_URL='__SB_URL__',SB_KEY='__SB_KEY__';
const FN_URL=SB_URL+'/functions/v1/sheet';
const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const H=(el,html)=>{if(typeof el==='string')el=$(el);if(el&&el._h!==html){el.innerHTML=html;el._h=html;fitAll(el)}};
// shrink big numbers so every digit stays inside its box, however large the count gets
function fitOne(b){if(!b.isConnected||!b.offsetParent)return;b.style.fontSize='';const box=b.parentElement;const cs=getComputedStyle(box);
 const avail=box.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight);if(!(avail>0))return;
 let fs=parseFloat(getComputedStyle(b).fontSize);const min=14;let n=0;
 while(b.scrollWidth>avail+0.5&&fs>min&&n++<40){fs=Math.max(min,fs*Math.min(0.97,avail/b.scrollWidth));b.style.fontSize=fs+'px'}}
function fitAll(root){(root||document).querySelectorAll('.tile b, .big').forEach(fitOne)}
let fitT=0;const refit=()=>{clearTimeout(fitT);fitT=setTimeout(()=>fitAll(),60)};
window.addEventListener('resize',refit);window.addEventListener('hashchange',()=>setTimeout(()=>fitAll(),30));
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>fitAll());
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const VIT=/^\d{2}[A-Z]{3,4}\d{4,5}$/;
const manualId=(c,e,r)=>'m'+h53(lkey(c)+'|'+lkey(e)+'|'+r);
const cleanReg=raw=>{const s=regOf(raw);const m=s.match(/\d{2}[A-Z]{3,4}\d{4,5}/);return m?m[0]:s};
const p2=n=>String(n).padStart(2,'0');
const fmt=ts=>{if(!ts)return'';const d=new Date(ts);return `${p2(d.getDate())} ${d.toLocaleString('en-IN',{month:'short'})} ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`};
const fmtX=ts=>{if(!ts)return'';const d=new Date(ts);return `${p2(d.getDate())}-${p2(d.getMonth()+1)}-${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`};
const ago=ts=>{if(!ts)return'never';const s=Math.round((Date.now()-ts)/1000);return s<60?'just now':s<3600?Math.round(s/60)+' min ago':s<172800?Math.round(s/3600)+' h ago':Math.round(s/86400)+' days ago'};
const opName=()=>norm($('#opName').value)||'Unnamed counter';
const ls={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
$('#opName').value=ls.get('od_op')||'';
$('#opName').addEventListener('change',()=>ls.set('od_op',$('#opName').value));

let sb=null,chan=null,TOKEN=ls.get('od_token'),readOnly=false;
const ROLE={write:false,admin:false,known:false};
let CFG=null,ED=null,EDS={},viewEd=null,PUB=null;
const S={assign:new Map(),poc:new Map(),rep:new Map(),manual:new Map(),logs:[],sync:null,syncLoaded:false};
let D={clubs:new Map(),list:[],byReg:new Map(),orphPoc:[],t:{},manByEk:new Map()};
const isArchived=()=>!!(CFG&&ED&&ED!==CFG.edition);
const edName=id=>((CFG&&CFG.editions||[]).find(e=>e.id===id)||{}).name||(PUB&&PUB.edition===id&&PUB.name)||id||'';

let toastT;
function toast(msg,ms=3200){const t=$('#toast');t.textContent=msg;t.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('on'),ms)}

/* ---------- API ---------- */
class ApiError extends Error{constructor(m,code){super(m);this.code=code}}
async function rpc(fn,args){
 if(!sb)throw new ApiError('Not connected to the database yet.','offline');
 let res;for(let i=0;i<3;i++){try{res=await sb.rpc(fn,args);break}catch(e){if(i===2)throw new ApiError('Network problem. Check the internet connection and try again.','network');await sleep(400*(i+1))}}
 const {data,error}=res;
 if(error){const m=String(error.message||'').replace(/^(AUTH|ADMIN|ARCHIVED): /,'');
  if(/^AUTH/.test(error.message||'')){signedOut('Your session ended. Sign in again.');throw new ApiError(m,'auth')}
  if(error.code==='PGRST301'||/fetch/i.test(error.message||''))throw new ApiError('Network problem. Check the internet connection and try again.','network');
  throw new ApiError(m||'Database error',error.code)}
 return data;
}
async function fn(body){const r=await fetch(FN_URL,{method:'POST',headers:{'Content-Type':'application/json',apikey:SB_KEY,Authorization:'Bearer '+SB_KEY},body:JSON.stringify({...body,token:TOKEN})});let j={};try{j=await r.json()}catch(e){}if(!r.ok||j.error)throw new Error(j.error||('Sheet service error '+r.status));return j}
function nudge(){try{chan&&chan.send({type:'broadcast',event:'changed',payload:{ed:ED}})}catch(e){}}
function logEv(o){if(!TOKEN||!ED||isArchived())return;logQ.push({...o,by:opName()});clearTimeout(logT);logT=setTimeout(flushLog,400)}
let logQ=[],logT=0;async function flushLog(){const q=logQ.splice(0,50);if(!q.length)return;try{await rpc('od_log',{p_token:TOKEN,p_ed:ED,p_entries:q});poll()}catch(e){}}

function setConn(state,txt){$('#conn').className='conn '+state;$('#connT').textContent=txt}
function dbBanner(msg){const b=$('#bDB');b.textContent=msg||'';b.classList.toggle('show',!!msg)}

/* ---------- volunteer allotment ---------- */
const defLimit=()=>Number.isFinite(+EDS.repLimit)&&EDS.repLimit!==''&&EDS.repLimit!=null?Math.max(0,Math.floor(+EDS.repLimit)):2;
const repMode=()=>EDS.repMode==='perEvent'?'perEvent':'fixed';
const allotFor=(n,mode=repMode(),m=defLimit())=>mode==='perEvent'?n*m:m;
const limitFor=ck=>{const c=D.clubs.get(ck);return allotFor(c?c.assigns.length:0)};

/* ---------- derive ---------- */
function newClub(ck,name){return{ck,name,events:new Set(),assigns:[],reps:[],manual:[],pocIssued:0,manIssued:0,std:0,add:0,inSheet:false}}
function manFor(a){return (D.manByEk.get(a.ek)||[])[0]}
function pocStatus(a){const r=S.poc.get(a.ek);if(r&&r.kind==='sheet')return'Issued';if(manFor(a))return'Manual';if(!(a.regs&&a.regs.length))return'NoReg';return'Pending'}
function sheetRec(a){const r=S.poc.get(a.ek);return r&&r.kind==='sheet'?r:null}
function derive(){
 const clubs=new Map(),byReg=new Map(),manByEk=new Map();
 const club=(ck,name)=>{let c=clubs.get(ck);if(!c){c=newClub(ck,name);clubs.set(ck,c)}return c};
 for(const m of S.manual.values()){if(!manByEk.has(m.ek))manByEk.set(m.ek,[]);manByEk.get(m.ek).push(m)}
 D.manByEk=manByEk;
 for(const a of S.assign.values()){
  if(!a.active)continue;const c=club(a.ck,a.club);
  c.inSheet=true;c.events.add(lkey(a.event));c.assigns.push(a);
  const st=pocStatus(a);if(st==='Issued'||st==='Manual')c.pocIssued++;
  for(const r of a.regs||[]){if(!byReg.has(r))byReg.set(r,[]);byReg.get(r).push(a)}
 }
 for(const m of S.manual.values()){const c=club(m.ck,m.club);c.manual.push(m);c.manIssued++}
 for(const r of S.rep.values()){const c=club(r.ck,r.club);c.reps.push(r);if(r.category==='Standard')c.std++;else c.add++}
 for(const c of clubs.values()){c.assigns.sort((x,y)=>lkey(x.event).localeCompare(lkey(y.event)));c.reps.sort((x,y)=>(x.ts||0)-(y.ts||0));c.manual.sort((x,y)=>(x.ts||0)-(y.ts||0));c.limit=allotFor(c.assigns.length)}
 const list=[...clubs.values()].sort((a,b)=>a.name.localeCompare(b.name,undefined,{sensitivity:'base'}));
 const sheetClubs=list.filter(c=>c.inSheet);
 const actEk=new Set();for(const a of S.assign.values())if(a.active)actEk.add(a.ek);
 const orphPoc=[...S.poc.values()].filter(r=>r.kind==='sheet'&&!actEk.has(r.ek));
 const act=[...S.assign.values()].filter(a=>a.active);
 const t={clubs:sheetClubs.length,events:act.length,pocs:new Set(act.map(a=>a.reg).filter(Boolean)).size+act.filter(a=>!a.reg).length,noReg:act.filter(a=>!(a.regs&&a.regs.length)).length,
  expPoc:act.length,pocScan:act.filter(a=>pocStatus(a)==='Issued').length,pocMan:act.filter(a=>pocStatus(a)==='Manual').length,
  manAll:S.manual.size,expStd:sheetClubs.reduce((s,c)=>s+c.limit,0),std:list.reduce((s,c)=>s+c.std,0),add:list.reduce((s,c)=>s+c.add,0)};
 t.pocIssued=t.pocScan+t.pocMan;t.pocPend=t.expPoc-t.pocIssued;t.repTotal=t.std+t.add;
 D={clubs,list,byReg,orphPoc,t,manByEk};
 $('#dlClubs').innerHTML=list.map(c=>`<option value="${esc(c.name)}">`).join('');
}

/* ---------- sync with the database (poll + instant nudge) ---------- */
let since=0,polling=false,pollAgain=false,pollT=0,lastOk=0,lastSig='';
function resetState(){lastSig='';S.assign.clear();S.poc.clear();S.rep.clear();S.manual.clear();S.logs=[];S.sync=null;S.syncLoaded=false;since=0}
function putOd(o){if(o.kind==='manual')S.manual.set(o.id,o);else S.poc.set(o.ek,o)}
async function poll(){
 if(!TOKEN||!sb)return;if(polling){pollAgain=true;return}polling=true;clearTimeout(pollT);
 try{
  const want=viewEd||null;
  const st=await rpc('od_state',{p_token:TOKEN,p_ed:want||ED||'',p_since:since});
  const first=since===0;
  const sig=JSON.stringify([st.assign,st.od,st.rep,st.tomb,st.edition,st.sync,st.config,st.logs.length&&st.logs[0]]);const changed=first||sig!==lastSig;lastSig=sig;
  if(st.role){ROLE.admin=st.role==='admin';ROLE.write=true;ROLE.known=true;applyRole()}
  CFG=st.config;
  if(!want&&CFG.edition&&ED&&CFG.edition!==ED){ED=CFG.edition;resetState();polling=false;edUI();return poll()}
  if(!ED||first){ED=st.ed}
  EDS=st.edition||{};
  if(st.sync!==undefined){S.sync=st.sync;S.syncLoaded=true}
  for(const a of st.assign)S.assign.set(a.id,a);
  for(const o of st.od)putOd(o);
  for(const r of st.rep)S.rep.set(r._id,r);
  for(const t of st.tomb){if(t.tbl==='rep')S.rep.delete(t.key);else{S.poc.delete(t.key);for(const [k,m] of S.manual)if(m.ek===t.key)S.manual.delete(k)}}
  if(first)S.logs=st.logs;else if(st.logs.length){const seen=new Set(S.logs.map(l=>l.ts+'|'+l.msg+'|'+l.reg));S.logs=[...st.logs.filter(l=>!seen.has(l.ts+'|'+l.msg+'|'+l.reg)),...S.logs].slice(0,400)}
  since=st.now;lastOk=Date.now();
  setConn('on','Database live');dbBanner('');
  if(first){edUI();unlock()}
  if(changed){derive();render()}sheetStatus();
 }catch(e){if(e.code!=='auth'){setConn('off','Reconnecting');if(Date.now()-lastOk>15000)dbBanner('Cannot reach the database right now ('+e.message+'). Scans are paused until it reconnects.')}}
 finally{polling=false;if(pollAgain){pollAgain=false;poll()}else pollT=setTimeout(poll,document.visibilityState==='visible'?2500:10000)}
}
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')poll()});

async function start(){
 if(!window.supabase){setConn('off','Offline');dbBanner('Could not load the database library. Check the internet connection and reload.');return}
 sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{persistSession:false}});
 try{chan=sb.channel('od-changes');chan.on('broadcast',{event:'changed'},()=>poll()).subscribe()}catch(e){}
 try{PUB=await rpc('od_public',{});edUI()}catch(e){}
 if(TOKEN){const r=await rpc('od_whoami',{p_token:TOKEN}).catch(()=>null);if(!r){TOKEN=null;ls.del('od_token')}else{ROLE.admin=r==='admin';ROLE.write=true}}
 ROLE.known=true;applyRole();
 if(TOKEN){setConn('warn','Connecting');route();poll()}else{setConn('warn','Not signed in');if(!['od-lookup','sign-in'].includes(location.hash.slice(1)))location.hash='sign-in';else route()}
}
function applyRole(){
 const inn=!!TOKEN;
 for(const a of $$('#nav a'))a.hidden=a.hasAttribute('data-any')?false:a.hasAttribute('data-out')?inn:!inn||(a.hasAttribute('data-admin')&&!ROLE.admin);
 $('#signOut').hidden=!inn;$('#roleT').textContent=inn?(ROLE.admin?'Organiser':'Coordinator'):'';if(inn&&!ROLE.admin&&ADMINV.includes(view))route();
 $('#sconn').style.display=inn?'':'none';$('#opName').style.display=inn?'':'none';
 $('#lkLink').textContent=location.origin+location.pathname+'#od-lookup';
 const co=inn&&!ROLE.admin;$('#lkSub').textContent=co?'Type a registration number to see the ODs issued to that student in the live expo.':inn?'Type a registration number to see every OD issued to that student, expo by expo.':'Type your registration number to see the on-duty records issued to you at the OD counter, expo by expo.';
 if(lastLk&&$('#lkRes').innerHTML)drawLookup();
}
function signedOut(msg){TOKEN=null;ls.del('od_token');ROLE.admin=false;ROLE.write=false;resetState();ED=null;CFG=null;locked=true;applyRole();syncScanInputs();setConn('warn','Not signed in');if(msg)$('#siErr').textContent=msg;location.hash='sign-in'}
async function signIn(){
 const p=$('#siPass').value;if(!p){$('#siErr').textContent='Enter the passcode.';return}
 $('#siGo').disabled=true;$('#siErr').textContent='';
 try{const r=await rpc('od_login',{p_pass:p});if(r.error){$('#siErr').textContent=r.error;return}
  TOKEN=r.token;ls.set('od_token',TOKEN);ROLE.admin=r.role==='admin';ROLE.write=true;$('#siPass').value='';applyRole();setConn('warn','Connecting');
  location.hash=ROLE.admin?'dashboard':'scan-poc';route();poll();
 }catch(e){$('#siErr').textContent=e.message}finally{$('#siGo').disabled=false}
}
$('#siGo').addEventListener('click',signIn);$('#siPass').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();signIn()}});
$('#signOut').addEventListener('click',async()=>{const t=TOKEN;signedOut('');if(t)rpc('od_logout',{p_token:t}).catch(()=>{})});

let locked=true;
function unlock(){locked=false;syncScanInputs();maybeSheetPopup()}
function edUI(){
 const nm=EDS.name||edName(ED)||(PUB&&PUB.name)||'';
 $('#edTitle').textContent='Registration and Reception';document.title='Registration and Reception · EXPO OD Portal'+(isArchived()&&nm?' · '+nm:'');
 $('#lkTitle').textContent='Check your OD';
 const b=$('#bArch');
 if(isArchived()){b.innerHTML=`Viewing the archived expo ${esc(nm)}, read only. <a href="#setup" id="backCur">Back to ${esc(edName(CFG.edition))}</a>`;b.classList.add('show');const x=$('#backCur');if(x)x.onclick=e=>{e.preventDefault();openEdition(null);location.hash='dashboard'}}
 else b.classList.remove('show');
 syncScanInputs();
}
function openEdition(id){viewEd=id&&CFG&&id!==CFG.edition?id:null;ED=viewEd||(CFG&&CFG.edition)||null;resetState();locked=true;
 recent.poc=[];recent.rep=[];$('#pocRecent').innerHTML=$('#repRecent').innerHTML='';pickClub('poc',null);pickClub('rep',null);sel.cd=null;setupEd=null;
 edUI();derive();render();poll()}

/* ---------- routing ---------- */
const VIEWS=['dashboard','scan-poc','scan-rep','records','club-details','setup','od-lookup','sign-in'];
const ADMINV=['dashboard','records','club-details','setup'];
let view='dashboard';
function route(){let h=location.hash.slice(1);if(!VIEWS.includes(h))h=ROLE.admin?'dashboard':'scan-poc';
 if(ROLE.known&&!TOKEN&&!['od-lookup','sign-in'].includes(h))h='sign-in';
 if(ADMINV.includes(h)&&ROLE.known&&TOKEN&&!ROLE.admin)h='scan-poc';
 view=h;for(const v of VIEWS)$('#v-'+v).classList.toggle('on',v===view);for(const a of $$('#nav a'))a.classList.toggle('on',a.dataset.v===view);render();
 if(view==='scan-poc'){focusScan('poc');maybeSheetPopup()}if(view==='scan-rep')focusScan('rep');if(view==='od-lookup')setTimeout(()=>$('#lkIn').focus(),30);if(view==='sign-in')setTimeout(()=>$('#siPass').focus(),30)}
addEventListener('hashchange',route);
function render(){({'dashboard':rDash,'scan-poc':()=>rPane('poc'),'scan-rep':()=>rPane('rep'),'records':rRecords,'club-details':rClubDetails,'setup':rSetup,'od-lookup':()=>{},'sign-in':()=>{}}[view]||rDash)()}

/* ---------- data status + popup ---------- */
const STALE=15*60*1000;
const srcType=()=>(EDS.source&&EDS.source.type)||'none';
function sheetState(){const s=S.sync;if(!s||!s.okAt)return'none';if(srcType()!=='sheet')return'ok';if(s.errAt&&s.errAt>s.okAt)return'error';if(Date.now()-s.okAt>STALE)return'stale';return'ok'}
function sheetStatus(){
 if(!S.syncLoaded||!ED)return;
 const s=S.sync,st=sheetState(),el=$('#sconn');
 el.className='conn '+(st==='ok'?'on':st==='none'?'off':'warn');
 $('#sconnT').textContent=st==='none'?'POC data: not uploaded':'POC data uploaded '+ago(s.okAt);
 const b=$('#bSheet');let msg='';
 if(isArchived())msg='';
 else if(st==='none')msg='The POC Excel file has not been uploaded yet. '+(ROLE.admin?'':'Ask the organisers to upload it. ')+'POCs can still be added manually.';
 else if(st==='error')msg=`The Google Sheet could not be read on the last try (${s.err||'error'}). Showing data from ${ago(s.okAt)}. POCs missing from it can be added manually.`;
 else if(st==='stale')msg=`POC data was last read from the Google Sheet ${ago(s.okAt)}. Recent changes in the sheet may be missing.`;
 b.innerHTML=msg?esc(msg)+(ROLE.admin?' <a href="#setup">Upload it in Settings</a>':''):'';b.classList.toggle('show',!!msg);
}
setInterval(sheetStatus,30000);
let popShownFor='';
function maybeSheetPopup(){
 if(view!=='scan-poc'||locked||modalOn||!S.syncLoaded||isArchived())return;const st=sheetState();if(st==='ok')return;
 const key=ED+'|'+st+'|'+(S.sync&&S.sync.okAt||0);if(popShownFor===key)return;popShownFor=key;
 const s=S.sync;
 openModal({title:'POC data is not available',cls:'bad',
  body:`<p style="margin-top:0">${st==='none'?'The POC Excel file has not been uploaded yet, so scans cannot be matched to events.':st==='error'?`The Google Sheet could not be read just now (${esc(s.err||'error')}). Scans are matched against the copy from ${esc(ago(s.okAt))}.`:`The POC list was last read from the Google Sheet ${esc(ago(s.okAt))}. Students added to the sheet since then will not be found.`}</p><p>You can still issue a POC OD by adding the student manually. Manual entries go to the separate Manual POC register.</p>`,
  buttons:[{label:'Continue scanning',onClick:closeModal},{label:'Add a POC manually',cls:'pri',onClick:()=>{closeModal();openManual({})}}]});
}

/* ---------- dashboard ---------- */
function repText(c){const tot=c.std+c.add;return `${c.std}/${c.limit}`+(c.add?` + ${c.add} extra`:'')}
function rDash(){
 const t=D.t,s=S.sync;
 const up=!!(s&&s.okAt);
 $('.upbar').classList.toggle('ok',up);
 $('#upTitle').textContent=up?'POC list uploaded':'Upload the POC list to start';
 $('#upInfo').textContent=up?`${s.events} events from ${s.clubs} clubs · updated ${ago(s.okAt)}${(s.missing||[]).length?` · ${(s.missing||[]).length} event${(s.missing||[]).length===1?' has':'s have'} no reg. no.`:''}`:'Scanners can\'t match POCs until the Excel file is uploaded.';
 $('#upQuick').textContent=up?'Upload new Excel':'Upload POC Excel';
 const tiles=[[`${t.pocIssued}/${t.expPoc}`,'Event POC ODs issued','em'],[t.pocPend,'POC ODs pending'],[t.manAll,'Added manually','bl'],[`${t.std}/${t.expStd}`,'Allotted volunteer ODs issued','em'],[t.add,'Extra volunteer ODs (over allotment)','pk'],[t.clubs,'Clubs']];
 H('#dashTiles',tiles.map(([v,l,c])=>`<div class="tile ${c||''}"><b class="mono">${esc(v)}</b><span>${l}</span></div>`).join(''));
 const q=lkey($('#dashQ').value);
 const rows=D.list.filter(c=>!q||lkey(c.name).includes(q));
 H('#dashTbl tbody',rows.map(c=>`<tr class="click" data-ck="${esc(c.ck)}"><td><b>${esc(c.name)}</b>${c.inSheet?'':' <span class="chip pend">not in Excel</span>'}</td><td class="mono">${c.pocIssued}/${c.assigns.length}${c.manIssued?` <span class="small mute">(${c.manIssued} manual)</span>`:''}</td><td class="mono">${esc(repText(c))}</td></tr>`).join('')||`<tr><td colspan="3" class="mute">${D.list.length?'No club matches that search.':'No clubs yet. Upload the POC Excel file above.'}</td></tr>`);
}
$('#dashQ').addEventListener('input',rDash);
$('#dashTbl').addEventListener('click',e=>{const tr=e.target.closest('tr[data-ck]');if(!tr)return;pickClub('cd',D.clubs.get(tr.dataset.ck));location.hash='club-details'});
$('#upQuick').addEventListener('click',()=>{location.hash='setup';$('#upFile').click()});

/* ---------- combobox ---------- */
const sel={poc:null,rep:null,cd:null};
const combos={};
function makeCombo(name,root,onPick){
 const inp=root.querySelector('input'),ul=root.querySelector('ul');let items=[],hi=0;
 const draw=()=>{const q=lkey(inp.value);const exact=sel[name]&&inp.value===sel[name].name;items=D.list.filter(c=>exact||!q||lkey(c.name).includes(q)).slice(0,100);hi=Math.max(0,Math.min(hi,items.length-1));
  ul.innerHTML=items.map((c,i)=>`<li role="option" data-i="${i}" aria-selected="${i===hi}">${esc(c.name)}<small>${c.inSheet?c.events.size+' event'+(c.events.size===1?'':'s'):'not in data'}</small></li>`).join('')||'<li class="mute">No matching club</li>';
  const h=ul.querySelector('[aria-selected=true]');if(h&&h.scrollIntoView)h.scrollIntoView({block:'nearest'})};
 const open=()=>{root.classList.add('open');inp.setAttribute('aria-expanded','true');draw()};
 const close=()=>{root.classList.remove('open');inp.setAttribute('aria-expanded','false')};
 const pick=i=>{const c=items[i];if(!c)return;inp.value=c.name;close();onPick(c)};
 inp.addEventListener('focus',()=>{inp.select();open()});
 inp.addEventListener('input',()=>{hi=0;open()});
 inp.addEventListener('keydown',e=>{
  if(e.key==='ArrowDown'){e.preventDefault();if(!root.classList.contains('open'))open();hi=Math.min(hi+1,items.length-1);draw()}
  else if(e.key==='ArrowUp'){e.preventDefault();hi=Math.max(hi-1,0);draw()}
  else if(e.key==='Enter'){e.preventDefault();pick(hi)}
  else if(e.key==='Escape'){close();inp.value=sel[name]?sel[name].name:''}
 });
 ul.addEventListener('mousedown',e=>{const li=e.target.closest('li[data-i]');if(li){e.preventDefault();pick(+li.dataset.i)}});
 inp.addEventListener('blur',()=>setTimeout(()=>{close();inp.value=sel[name]?sel[name].name:''},120));
 combos[name]={inp,set:c=>{inp.value=c?c.name:''}};
}
function pickClub(name,c){sel[name]=c?{ck:c.ck,name:c.name}:null;if(combos[name])combos[name].set(c);
 if(name==='poc'||name==='rep'){syncScanInputs();setRes(name,'idle','Ready',c?`Scanning for <b>${esc(c.name)}</b>. Counts beside are this club's own records.`:'Pick a club, then scan.');rPane(name);if(c)focusScan(name)}
 if(name==='cd')rClubDetails();
}
makeCombo('poc',$('#pocCb'),c=>pickClub('poc',c));
makeCombo('rep',$('#repCb'),c=>pickClub('rep',c));
makeCombo('cd',$('#cdCb'),c=>pickClub('cd',c));

/* ---------- scan inputs ---------- */
const scanEl={poc:$('#pocIn'),rep:$('#repIn')};
function syncScanInputs(){const off=locked||readOnly||isArchived()||!TOKEN;for(const k of ['poc','rep']){const ok=!off&&!!sel[k];scanEl[k].disabled=!ok;scanEl[k].placeholder=!TOKEN?'Sign in first':isArchived()?'Archived expo (read only)':locked?'Waiting for database':sel[k]?'Scan or type reg. no.':'Select a club first'}
 $('#manBtn').disabled=off}
function focusScan(k){if(modalOn)return;const el=scanEl[k];if(!el.disabled)setTimeout(()=>{if(!modalOn&&document.activeElement!==combos[k].inp)el.focus()},30);else if(!sel[k]&&!locked&&!isArchived())setTimeout(()=>{if(!modalOn&&(view==='scan-poc'||view==='scan-rep'))combos[k].inp.focus()},30)}
function setRes(k,cls,title,detail){const el=$('#'+k+'Res');el.className='result '+(cls==='idle'?'':cls);el.classList.remove('pop');void el.offsetWidth;el.classList.add('pop');el.innerHTML=`<div class="t">${esc(title)}</div><div class="d">${detail||''}</div>`;return el}
const recent={poc:[],rep:[]};
const RLAB={ok:'Issued',add:'Additional',pend:'Cancelled',bad:'Rejected',man:'Manual'};
function addRecent(k,cls,reg,msg){recent[k].unshift({cls,reg,msg,at:Date.now()});recent[k].length=Math.min(recent[k].length,8);
 $('#'+k+'Recent').innerHTML=recent[k].map(r=>`<li><span class="chip ${r.cls}">${RLAB[r.cls]}</span><b class="mono">${esc(r.reg)}</b><span class="mute">${esc(r.msg)}</span><span class="small mute" style="margin-left:auto">${fmt(r.at).split(', ')[1]}</span></li>`).join('')}

const Q={poc:{q:[],busy:false,last:{reg:'',at:0}},rep:{q:[],busy:false,last:{reg:'',at:0}}};
for(const k of ['poc','rep'])scanEl[k].addEventListener('keydown',e=>{if(e.key==='Enter'||e.key==='Tab'&&scanEl[k].value){e.preventDefault();const v=scanEl[k].value;scanEl[k].value='';if(norm(v)){Q[k].q.push(v);pump(k)}}});
async function pump(k){const s=Q[k];if(s.busy)return;s.busy=true;
 try{while(s.q.length&&!modalOn){const raw=s.q.shift();const reg=cleanReg(raw);
   const dk=(sel[k]?sel[k].ck:'')+'|'+reg;
   if(reg&&dk===s.last.reg&&Date.now()-s.last.at<2500){s.last.at=Date.now();toast(`Repeat scan of ${reg} ignored`);continue}
   s.last={reg:dk,at:Date.now()};
   try{await (k==='poc'?pocScan:repScan)(reg)}catch(e){setRes(k,'bad','Could not complete',esc(e&&e.message||'Database error. Scan again.'));addRecent(k,'bad',reg,'error')}
 }}finally{s.busy=false}
 focusScan(k);
}
function runExclusive(k,p){Q[k].busy=true;return p.catch(e=>{setRes(k,'bad','Could not complete',esc(e&&e.message||'Database error'))}).finally(()=>{Q[k].busy=false;pump(k)})}
document.addEventListener('keydown',e=>{
 if(modalOn||(view!=='scan-poc'&&view!=='scan-rep'))return;
 const k=view==='scan-poc'?'poc':'rep';const a=document.activeElement;
 if(a&&(a.tagName==='INPUT'||a.tagName==='SELECT'||a.tagName==='TEXTAREA'))return;
 if(e.key.length===1&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!scanEl[k].disabled){e.preventDefault();scanEl[k].focus();scanEl[k].value+=e.key}
});

/* ---------- modal ---------- */
let modalOn=false,mCancel=null,mBuf='',mLastChar=0;
function openModal({title,cls,body,buttons,onCancel}){
 modalOn=true;mCancel=onCancel||null;mBuf='';
 $('#mHd').className='hd '+(cls||'neu');$('#mHd').textContent=title;$('#mBd').innerHTML=body;
 const ft=$('#mFt');ft.innerHTML='';
 for(const b of buttons||[]){const el=document.createElement('button');el.textContent=b.label;if(b.cls)el.className=b.cls;el.addEventListener('click',()=>{if(Date.now()-mLastChar<350)return;b.onClick(el)});ft.appendChild(el)}
 $('#modal').classList.add('on');setTimeout(()=>{const f=$('#mBd').querySelector('[data-autofocus]');(f||$('#dlg')).focus()},20);
}
function closeModal(){modalOn=false;$('#modal').classList.remove('on');mCancel=null;const k=view==='scan-poc'?'poc':view==='scan-rep'?'rep':null;if(k){pump(k);focusScan(k)}}
document.addEventListener('keydown',e=>{
 if(!modalOn)return;
 const inField=e.target&&e.target.closest&&e.target.closest('#mBd input,#mBd textarea');
 if(e.key==='Escape'){e.preventDefault();const c=mCancel;closeModal();if(c)c();return}
 if(inField)return;
 if(e.key.length===1&&!e.ctrlKey&&!e.metaKey){mBuf+=e.key;mLastChar=Date.now();e.preventDefault();return}
 if(e.key==='Enter'){if(mBuf.length>=4){e.preventDefault();toast(`Scan ${cleanReg(mBuf)} ignored. Answer the popup first, then scan again.`,4500);mBuf='';return}mBuf='';if(Date.now()-mLastChar<350)e.preventDefault()}
},true);

/* ---------- POC scanning ---------- */
function whoFor(a,reg){return reg&&reg===a.odReg&&a.odReg!==a.reg?(a.odName||a.name):a.name}
function pocDetail(a,reg,extra=''){return `<dl class="kv"><dt>Name</dt><dd>${esc(whoFor(a,reg))}</dd><dt>Reg. no.</dt><dd class="mono">${esc(reg)}</dd><dt>Club</dt><dd>${esc(a.club)}</dd><dt>Event</dt><dd>${esc(a.event)}</dd><dt>Mobile</dt><dd class="mono">${esc(a.mobile||'—')}</dd>${reg===a.odReg&&a.odReg!==a.reg&&a.reg?`<dt>Note</dt><dd>OD person in data (POC is ${esc(a.name)})</dd>`:''}${extra}</dl>`}
async function pocScan(reg){
 const club=sel.poc;if(!club)return;
 if(!reg){setRes('poc','bad','Nothing read','The scan had no registration number in it.');return}
 const all=D.byReg.get(reg)||[];
 if(!all.length){
  setRes('poc','bad','Not in the POC data',`<b class="mono">${esc(reg)}</b> is not listed as a POC or OD person for any event.`);
  addRecent('poc','bad',reg,'not in data');logEv({kind:'poc',club:club.name,reg,result:'error',msg:'Registration number not found in the POC data'});
  const s=S.sync;
  openModal({title:'Data not found',cls:'bad',
   body:`<p style="margin-top:0"><b class="mono">${esc(reg)}</b> is not in the POC data for any club. The data may not have this student yet${s&&s.okAt?` (last loaded ${esc(ago(s.okAt))})`:''}.</p><p>If this student is the POC for an event of <b>${esc(club.name)}</b>, add them manually and issue the OD. The entry goes to the Manual POC register.</p>`,
   buttons:[{label:'Cancel',onClick:closeModal},{label:'Add manually',cls:'pri',onClick:()=>{closeModal();openManual({club:club.name,reg})}}]});
  return}
 const mine=all.filter(a=>a.ck===club.ck).sort((x,y)=>lkey(x.event).localeCompare(lkey(y.event)));
 if(!mine.length){
  const other=[...new Map(all.map(a=>[a.ck,a])).values()];
  const el=setRes('poc','bad','Club mismatch',`<b class="mono">${esc(reg)}</b> (${esc(whoFor(all[0],reg))}) is a POC for ${other.map(a=>'<b>'+esc(a.club)+'</b>').join(', ')}, not ${esc(club.name)}. No OD issued.`);
  if(other.length===1){const b=document.createElement('button');b.textContent='Switch to '+other[0].club+' and retry';b.onclick=()=>{pickClub('poc',D.clubs.get(other[0].ck));Q.poc.last={reg:'',at:0};Q.poc.q.push(reg);pump('poc')};el.appendChild(b)}
  addRecent('poc','bad',reg,'club mismatch');logEv({kind:'poc',club:club.name,reg,result:'warning',msg:'Club mismatch: belongs to '+other.map(a=>a.club).join(', ')});return}
 if(mine.length===1)return issuePoc(mine[0],reg);
 const pend=mine.filter(a=>!['Issued','Manual'].includes(pocStatus(a)));
 if(!pend.length){setRes('poc','bad','Already issued',`${esc(whoFor(mine[0],reg))} has received ODs for all ${mine.length} of their events in ${esc(club.name)}.`);addRecent('poc','bad',reg,'duplicate');logEv({kind:'poc',club:club.name,reg,result:'error',msg:'Duplicate: all events already issued'});return}
 setRes('poc','idle','Choose the event',`${esc(whoFor(mine[0],reg))} is listed for ${mine.length} events in this club.`);
 const cancel=()=>{setRes('poc','idle','Cancelled','No OD issued.');addRecent('poc','pend',reg,'choice cancelled')};
 openModal({title:'Which event is this OD for?',cls:'neu',
  body:`<p style="margin-top:0"><b>${esc(whoFor(mine[0],reg))}</b> · <span class="mono">${esc(reg)}</span> · ${esc(club.name)}</p>`+mine.map(a=>{const st=pocStatus(a);const done=st==='Issued'||st==='Manual';return `<button class="opt" data-aid="${esc(a.id)}" ${done?'disabled':''}><span>${esc(a.event)}</span><span class="chip ${done?'ok':'pend'}">${done?'Already issued':'Not issued'}</span></button>`}).join(''),
  buttons:[{label:'Cancel',onClick:()=>{closeModal();cancel()}}],onCancel:cancel});
 $('#mBd').querySelectorAll('button.opt').forEach(b=>b.addEventListener('click',()=>{if(Date.now()-mLastChar<350)return;const a=S.assign.get(b.dataset.aid);closeModal();runExclusive('poc',issuePoc(a,reg))}));
}
async function issuePoc(a,reg){
 setRes('poc','idle','Issuing…',pocDetail(a,reg));
 const r=await rpc('od_issue_poc',{p_token:TOKEN,p_ed:ED,p_aid:a.id,p_reg:reg,p_by:opName()});
 if(r.dup){const d=r.dup;setRes('poc','bad','Duplicate: OD already issued',pocDetail(a,reg,`<dt>Issued</dt><dd>${esc(fmt(d.ts))} to ${esc(d.name)} (${esc(d.reg)})${d.src==='manual'?' by manual entry':''}, counter ${esc(d.by||'')}</dd>`));addRecent('poc','bad',reg,'already issued · '+a.event);poll();return}
 putOd(r.rec);derive();render();nudge();poll();
 setRes('poc','ok','OD issued',pocDetail(a,reg,`<dt>Time</dt><dd>${esc(fmt(r.ok))}</dd>`));addRecent('poc','ok',reg,whoFor(a,reg)+' · '+a.event);
}

/* ---------- manual POC entry ---------- */
$('#manBtn').addEventListener('click',()=>openManual({club:sel.poc?sel.poc.name:''}));
function eventsOf(clubName){const c=D.clubs.get(clubKey(clubName));return c?c.assigns:[]}
function openManual(pre){
 if(locked||readOnly||isArchived()||!TOKEN){toast('Sign in and wait for the database first.');return}
 openModal({title:'Add a POC manually',cls:'man',
  body:`<p style="margin-top:0" class="small">For a student who is not in the POC data yet. The OD is recorded in the Manual POC register, separate from the main register. One OD per event.</p>
  <label for="mfClub">Club name</label><input id="mfClub" list="dlClubs" value="${esc(pre.club||'')}" ${pre.club?'':'data-autofocus'} autocomplete="off">
  <label for="mfEvent">Event name</label><input id="mfEvent" list="dlEvents" autocomplete="off" ${pre.club?'data-autofocus':''}>
  <div id="mfNote" class="small" style="margin-top:6px"></div>
  <label for="mfName">POC name</label><input id="mfName" autocomplete="off">
  <label for="mfReg">Registration number</label><input id="mfReg" class="mono" value="${esc(pre.reg||'')}" autocomplete="off" style="text-transform:uppercase">
  <label for="mfMob">Mobile number (optional)</label><input id="mfMob" inputmode="tel" autocomplete="off">
  <p class="ferr" id="mfErr"></p>`,
  buttons:[{label:'Cancel',onClick:closeModal},{label:'Save and issue OD',cls:'pri',onClick:btn=>submitManual(btn)}]});
 const fillEvents=()=>{$('#dlEvents').innerHTML=eventsOf($('#mfClub').value).map(a=>`<option value="${esc(a.event)}">`).join('');noteEvent()};
 const noteEvent=()=>{const c=$('#mfClub').value,e=$('#mfEvent').value,n=$('#mfNote');if(!c||!e){n.textContent='';return}
  const a=[...S.assign.values()].find(x=>x.active&&x.ek===eventKey(c,e));
  if(!a){n.innerHTML='<span class="chip pend">New</span> This event is not in the POC data for this club.';return}
  const st=pocStatus(a);
  if(st==='Issued'||st==='Manual'){n.innerHTML='<span class="chip bad">Already issued</span> This event\'s POC OD has already been given.';return}
  n.innerHTML=a.regs.length?`<span class="chip add">In data</span> The data lists ${esc(a.name||a.odName)} (${esc(a.regs.join(' / '))}). If that is this student, close this and scan instead. Saving here uses up this event's POC OD.`:`<span class="chip man">In data</span> This event is in the data without a registration number${a.name?` (POC name: ${esc(a.name)})`:''}.`;
  if(a.name&&!$('#mfName').value)$('#mfName').value=a.name;if(a.mobile&&!$('#mfMob').value)$('#mfMob').value=a.mobile};
 $('#mfClub').addEventListener('input',fillEvents);$('#mfEvent').addEventListener('input',noteEvent);fillEvents();
}
async function submitManual(btn){
 const f={club:norm($('#mfClub').value),event:norm($('#mfEvent').value),name:norm($('#mfName').value),reg:regOf($('#mfReg').value),mobile:cleanMob($('#mfMob').value)};
 const err=t=>{$('#mfErr').textContent=t};
 if(!f.club)return err('Enter the club name.');if(!f.event)return err('Enter the event name.');if(!f.name)return err('Enter the POC name.');
 if(!/^[A-Z0-9]{5,15}$/.test(f.reg))return err('Enter a valid registration number.');
 if(f.mobile&&!/^\d{10}$/.test(f.mobile))return err('Mobile number should be 10 digits, or leave it empty.');
 const known=D.clubs.get(clubKey(f.club));if(known)f.club=known.name;
 const ev=eventsOf(f.club).find(a=>lkey(a.event)===lkey(f.event));if(ev)f.event=ev.event;
 btn.disabled=true;err('');
 try{
  const ek=eventKey(f.club,f.event),id=manualId(f.club,f.event,f.reg),ck=clubKey(f.club);
  const r=await rpc('od_issue_manual',{p_token:TOKEN,p_ed:ED,p_ek:ek,p_ck:ck,p_mid:id,p_club:f.club,p_event:f.event,p_name:f.name,p_reg:f.reg,p_mobile:f.mobile,p_in_sheet:!!ev,p_by:opName()});
  if(r.dup){btn.disabled=false;const d=r.dup;return err(`Not saved: this event's POC OD was already issued to ${d.name} (${d.reg}) on ${fmt(d.ts)}${d.src==='manual'?' by manual entry':''}.`)}
  putOd(r.rec);derive();render();nudge();poll();
  closeModal();
  if(view==='scan-poc'){setRes('poc','man','Manual OD issued',`<dl class="kv"><dt>Name</dt><dd>${esc(f.name)}</dd><dt>Reg. no.</dt><dd class="mono">${esc(f.reg)}</dd><dt>Club</dt><dd>${esc(f.club)}</dd><dt>Event</dt><dd>${esc(f.event)}</dd><dt>Mobile</dt><dd>${esc(f.mobile||'—')}</dd><dt>Time</dt><dd>${esc(fmt(r.ok))}</dd></dl>`);addRecent('poc','man',f.reg,f.name+' · '+f.event)}
  else toast('Manual POC OD issued');
 }catch(e){btn.disabled=false;err('Could not save: '+(e&&e.message||'database error'))}
}

/* ---------- volunteer scanning ---------- */
const catName=c=>c==='Standard'?'Allotted':'Additional';
async function repCall(club,reg,confirm){const m=(D.byReg.get(reg)||[])[0];return rpc('od_issue_rep',{p_token:TOKEN,p_ed:ED,p_ck:club.ck,p_club:club.name,p_reg:reg,p_name:m?whoFor(m,reg):'',p_confirm:confirm,p_by:opName()})}
async function repScan(reg){
 const club=sel.rep;if(!club)return;
 if(!/^[A-Z0-9]{5,15}$/.test(reg)){setRes('rep','bad','Invalid registration number',`"${esc(reg)}" does not look like a registration number. Scan again or type it.`);addRecent('rep','bad',reg||'?','invalid');logEv({kind:'rep',club:club.name,reg,result:'error',msg:'Invalid registration number'});return}
 setRes('rep','idle','Checking…',`<b class="mono">${esc(reg)}</b> for ${esc(club.name)}`);
 const r=await repCall(club,reg,false);
 const nm=(D.byReg.get(reg)||[])[0];const who=nm?` (${esc(whoFor(nm,reg))})`:'';
 if(r.dup){setRes('rep','bad','Duplicate: already issued',`<b class="mono">${esc(reg)}</b>${who} already has a volunteer OD for ${esc(club.name)}, issued ${esc(fmt(r.dup.ts))}.`);addRecent('rep','bad',reg,'already issued');poll();return}
 if(r.ok){S.rep.set(r.rec._id,r.rec);derive();render();nudge();poll();setRes('rep','ok',`OD issued · ${r.n}/${r.lim} allotted`,`<b class="mono">${esc(reg)}</b>${who} · ${esc(club.name)} · ${esc(fmt(r.ok))}`);addRecent('rep','ok',reg,`Allotted ${r.n}/${r.lim}`);return}
 const {std,add,lim}=r.confirm;
 setRes('rep','add','Confirmation required',`Holding <b class="mono">${esc(reg)}</b>. Nothing issued yet.`);
 const cancel=()=>{setRes('rep','idle','Cancelled',`No OD issued to <b class="mono">${esc(reg)}</b>. Scan discarded.`);addRecent('rep','pend',reg,'over allotment, cancelled');logEv({kind:'rep',club:club.name,reg,result:'cancelled',msg:'Over-allotment OD cancelled by operator'})};
 openModal({title:`Going over the allotted ODs for ${club.name}`,cls:'add',
  body:`<p style="margin-top:0">${esc(club.name)} has already received all ${lim} of its allotted volunteer OD${lim===1?'':'s'}. Issuing this one goes over the allotment and is recorded as Additional.</p><dl class="kv" style="margin-top:14px"><dt>Club</dt><dd>${esc(club.name)}</dd><dt>Scanned reg. no.</dt><dd class="mono">${esc(reg)}${who}</dd><dt>Allotted ODs issued</dt><dd>${std} of ${lim}</dd><dt>Additional ODs issued</dt><dd>${add}</dd></dl><p class="small mute">Esc cancels. Scans made while this is open are ignored.</p>`,
  buttons:[{label:'Cancel',onClick:()=>{closeModal();cancel()}},{label:'Confirm',cls:'warn',onClick:()=>{closeModal();runExclusive('rep',issueAdditional(club,reg))}}],
  onCancel:cancel});
}
async function issueAdditional(club,reg){
 setRes('rep','add','Issuing additional OD…',`<b class="mono">${esc(reg)}</b>`);
 const r=await repCall(club,reg,true);
 if(r.dup){setRes('rep','bad','Duplicate: already issued',`<b class="mono">${esc(reg)}</b> was issued an OD for this club by another counter a moment ago.`);addRecent('rep','bad',reg,'already issued');return}
 S.rep.set(r.rec._id,r.rec);derive();render();nudge();poll();
 setRes('rep',r.cat==='Standard'?'ok':'add',r.cat==='Standard'?'Allotted OD issued':'Additional OD issued',`<b class="mono">${esc(reg)}</b> · ${esc(club.name)} · ${esc(fmt(r.ok))}${r.cat==='Standard'?'<br>An allotted slot had been freed, so this counts within the allotment.':''}`);
 addRecent('rep',r.cat==='Standard'?'ok':'add',reg,catName(r.cat));
}

/* ---------- club panes ---------- */
const STCHIP={Issued:['ok','Issued'],Manual:['man','Issued (manual)'],Pending:['pend','Pending'],NoReg:['pend','Reg. no. missing']};
function pocListHTML(c){return `<div class="scroll"><table class="stack"><thead><tr><th>Event</th><th>POC</th><th>Reg. no.</th><th>Status</th></tr></thead><tbody>${c.assigns.map(a=>{const st=pocStatus(a);const [cl,lb]=STCHIP[st];const got=st==='Issued'?sheetRec(a):st==='Manual'?manFor(a):null;return `<tr><td>${esc(a.event)}</td><td>${esc(a.name||'—')}${a.odReg&&a.odReg!==a.reg?`<div class="small mute">OD: ${esc(a.odName)} ${esc(a.odReg)}</div>`:''}</td><td class="mono">${esc(a.reg||(a.odReg||''))}</td><td><span class="chip ${cl}">${lb}</span>${got?`<div class="small mute">${esc(got.reg)} · ${esc(fmt(got.ts))}</div>`:''}</td></tr>`}).join('')||'<tr><td colspan="4" class="mute">No events in the data for this club.</td></tr>'}</tbody></table></div>`+
 (c.manual.length?`<h3 style="margin-top:16px">Manual entries</h3><div class="scroll"><table class="stack"><thead><tr><th>Event</th><th>POC</th><th>Reg. no.</th><th>Issued</th></tr></thead><tbody>${c.manual.map(m=>`<tr><td>${esc(m.event)}</td><td>${esc(m.name)}</td><td class="mono">${esc(m.reg)}</td><td class="small">${esc(fmt(m.ts))}</td></tr>`).join('')}</tbody></table></div>`:'')}
function repListHTML(c){return `<div class="scroll"><table class="stack"><thead><tr><th>#</th><th>Reg. no.</th><th>Category</th><th>Issued at</th></tr></thead><tbody>${c.reps.map((r,i)=>`<tr><td class="mono">${i+1}</td><td class="mono"><b>${esc(r.reg)}</b>${r.name?`<div class="small mute">${esc(r.name)}</div>`:''}</td><td><span class="chip ${r.category==='Standard'?'ok':'add'}">${catName(r.category)}</span></td><td class="small">${esc(fmt(r.ts))}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">No volunteer ODs issued yet.</td></tr>'}</tbody></table></div>`}
function rPane(k){
 const s=sel[k],el=$('#'+k+'Pane');if(!s){H(el,'<p class="mute" style="margin:0">Select a club to see its records.</p>');return}
 const c=D.clubs.get(s.ck);if(!c){H(el,'<p class="mute">No records for this club yet.</p>');return}
 if(k==='poc')H(el,`<h3>${esc(c.name)}</h3><p class="big mono" style="margin:12px 0 4px">${c.pocIssued}/${c.assigns.length}</p><p class="mute" style="margin:0 0 14px">Events with their POC OD issued${c.manIssued?` · ${c.manIssued} manual entr${c.manIssued===1?'y':'ies'}`:''}</p>`+pocListHTML(c));
 else H(el,`<h3>${esc(c.name)} · volunteer ODs</h3><p class="mute" style="margin:8px 0 0">Allotted: ${c.limit}${repMode()==='perEvent'?` (${c.assigns.length} event${c.assigns.length===1?'':'s'} × ${defLimit()})`:''} · total ODs for the club: ${c.assigns.length} POC + ${c.limit} volunteer = ${c.assigns.length+c.limit}</p><p class="big mono" style="margin:10px 0 4px;color:${c.std>=c.limit?'var(--emd)':'inherit'}">${c.std}/${c.limit}</p><p style="margin:0 0 4px;font-weight:700">Allotted ODs issued</p><p style="margin:0 0 14px" class="${c.add?'':'mute'}">${c.add?`<span class="chip add">+${c.add} additional</span> `:''}Total issued: ${c.std+c.add}</p>`+repListHTML(c));
}
function rClubDetails(){
 const s=sel.cd,el=$('#cdBody');if(!s){H(el,'<p class="mute">Pick a club, or click one on the dashboard.</p>');return}
 const c=D.clubs.get(s.ck);if(!c){H(el,'<p class="mute">No records for this club.</p>');return}
 const pct=c.assigns.length?c.pocIssued/c.assigns.length*100:0;
 const t=[['Events',c.events.size],['Total POCs',new Set(c.assigns.map(a=>a.reg||a.id)).size],['POC ODs issued',`${c.pocIssued}/${c.assigns.length}`,'em'],['Manual POC ODs',c.manIssued,'bl'],['Allotted volunteer ODs',c.limit],['Allotted volunteer ODs issued',c.std,'em'],['Additional volunteer ODs',c.add,'pk'],['Total volunteer ODs',c.std+c.add]];
 H(el,`<h3 style="font-size:24px">${esc(c.name)}</h3><div class="tiles">${t.map(([l,v,k])=>`<div class="tile ${k||''}"><b class="mono">${esc(v)}</b><span>${l}</span></div>`).join('')}</div><div class="prog"><div class="lab"><span>POC OD progress</span><span class="mono">${Math.round(pct)}%</span></div><div class="bar"><i style="background:var(--em);width:${pct}%"></i></div></div><div class="two"><div><h3>POCs and OD status</h3>${pocListHTML(c)}</div><div><h3>Volunteer ODs</h3>${repListHTML(c)}</div></div>`);
}

/* ---------- records (registers, removal, scan log) ---------- */
function fillClubSelect(id,allLabel){const s=$(id),v=s.value;s.innerHTML=`<option value="">${allLabel}</option>`+D.list.map(c=>`<option value="${esc(c.ck)}">${esc(c.name)}</option>`).join('');s.value=D.clubs.has(v)?v:''}
function pocRows(ck){
 const rows=[];
 for(const c of D.list){if(ck&&c.ck!==ck)continue;for(const a of c.assigns)rows.push({a,r:sheetRec(a),m:manFor(a),st:pocStatus(a)})}
 for(const r of D.orphPoc){if(ck&&r.ck!==ck)continue;rows.push({a:{id:r.aid,ek:r.ek,club:r.club,event:r.event,name:r.name,reg:r.reg,mobile:r.mobile,ck:r.ck},r,st:'Removed'})}
 return rows;
}
function manRows(ck){const out=[];for(const c of D.list){if(ck&&c.ck!==ck)continue;out.push(...c.manual)}return out}
function repRows(ck){const out=[];for(const c of D.list){if(ck&&c.ck!==ck)continue;out.push(...c.reps)}return out}
function allRecords(){
 const out=[];
 for(const r of S.poc.values())if(r.kind==='sheet')out.push({kind:'poc',key:r.ek,rec:r,label:'Event POC',what:r.event});
 for(const m of S.manual.values())out.push({kind:'manual',key:m.ek,rec:m,label:'Manual POC',what:m.event});
 for(const r of S.rep.values())out.push({kind:'rep',key:r._id,rec:r,label:'Volunteer',what:catName(r.category)});
 return out;
}
let RT='poc';
const RT_ST={poc:[['','All events'],['Issued','Issued'],['Manual','Issued by manual entry'],['Pending','Pending'],['NoReg','No reg. no. in Excel']],manual:[],rep:[['','All volunteer ODs'],['Standard','Allotted'],['Additional','Extra (over allotment)']],log:[['','All log entries'],['success','Success'],['error','Error'],['warning','Warning'],['cancelled','Cancelled'],['removed','Removed'],['sync','Excel upload'],['setup','Settings']]};
const rmBtn=(kind,key)=>isArchived()?'':`<button class="sm ghost" data-rm="${esc(kind)}|${esc(key)}">Remove</button>`;
function rRecords(){
 for(const b of $$('#rTabs button'))b.setAttribute('aria-selected',String(b.dataset.rt===RT));
 fillClubSelect('#rcClub','All clubs');
 const st=$('#rcSt'),opts=RT_ST[RT];if(st.dataset.rt!==RT){st.innerHTML=opts.map(([v,l])=>`<option value="${v}">${esc(l)}</option>`).join('');st.dataset.rt=RT}st.hidden=!opts.length;
 const q=lkey($('#rcQ').value),qr=regOf($('#rcQ').value),ck=$('#rcClub').value,f=st.value;
 const head=$('#rcTbl thead'),body=$('#rcTbl tbody');let rows,html;
 if(RT==='poc'){
  rows=pocRows(ck).filter(x=>(!f||x.st===f)&&(!q||lkey([x.a.name,x.a.reg,x.a.odReg,x.a.odName,x.a.event,x.a.club,x.r&&x.r.reg,x.m&&x.m.reg].join(' ')).includes(q)));
  H(head,'<tr><th>Club</th><th>Event</th><th>POC</th><th>Reg. no.</th><th>Mobile</th><th>Status</th><th>Issued at</th><th></th></tr>');
  html=rows.slice(0,800).map(({a,r,m,st})=>{const [cl,lb]=STCHIP[st]||['add','Issued, event no longer in Excel'];const got=st==='Issued'||st==='Removed'?r:st==='Manual'?m:null;
   return `<tr><td>${esc(a.club)}</td><td>${esc(a.event)}</td><td>${esc(got?got.name:(a.name||'—'))}</td><td class="mono">${esc(got?got.reg:(a.reg||a.odReg||''))}</td><td class="mono">${esc(got&&got.mobile||a.mobile||'')}</td><td><span class="chip ${cl}">${esc(lb)}</span></td><td class="small">${got?esc(fmt(got.ts)):''}</td><td>${got?rmBtn(st==='Manual'?'manual':'poc',got.ek):''}</td></tr>`}).join('');
 }else if(RT==='manual'){
  rows=manRows(ck).filter(m=>!q||lkey(m.name+' '+m.reg+' '+m.event).includes(q)||(qr&&m.reg.includes(qr)));
  H(head,'<tr><th>Club</th><th>Event</th><th>POC</th><th>Reg. no.</th><th>Mobile</th><th>Issued at</th><th>By</th><th></th></tr>');
  html=rows.map(m=>`<tr><td>${esc(m.club)}</td><td>${esc(m.event)}${m.inSheet?'':' <span class="chip pend">not in Excel</span>'}</td><td>${esc(m.name)}</td><td class="mono">${esc(m.reg)}</td><td class="mono">${esc(m.mobile||'')}</td><td class="small">${esc(fmt(m.ts))}</td><td class="small">${esc(m.by||'')}</td><td>${rmBtn('manual',m.ek)}</td></tr>`).join('');
 }else if(RT==='rep'){
  rows=repRows(ck).filter(r=>(!f||r.category===f)&&(!q||lkey(r.reg+' '+(r.name||'')).includes(q)||(qr&&r.reg.includes(qr))));
  H(head,'<tr><th>Club</th><th>Reg. no.</th><th>Category</th><th>Issued at</th><th>By</th><th></th></tr>');
  html=rows.map(r=>`<tr><td>${esc(r.club)}</td><td class="mono"><b>${esc(r.reg)}</b>${r.name?`<div class="small mute">${esc(r.name)}</div>`:''}</td><td><span class="chip ${r.category==='Standard'?'ok':'add'}">${catName(r.category)}</span></td><td class="small">${esc(fmt(r.ts))}</td><td class="small">${esc(r.by||'')}</td><td>${rmBtn('rep',r._id)}</td></tr>`).join('');
 }else{
  const cn=ck?(D.clubs.get(ck)||{}).name:'';
  rows=S.logs.filter(l=>(!f||l.result===f)&&(!cn||l.club===cn)&&(!q||lkey((l.reg||'')+' '+(l.club||'')+' '+(l.msg||'')).includes(q)));
  const cls={success:'ok',warning:'add',pending:'add',error:'bad',cancelled:'pend',removed:'bad',sync:'man',setup:'man'};
  H(head,'<tr><th>Time</th><th>Club</th><th>Reg. no.</th><th>Result</th><th>Detail</th><th>By</th></tr>');
  html=rows.map(l=>`<tr><td class="small">${esc(fmt(l.ts))}</td><td>${esc(l.club||'')}</td><td class="mono">${esc(l.reg||'')}</td><td><span class="chip ${cls[l.result]||'pend'}">${esc(l.result)}</span></td><td>${esc(l.msg||'')}</td><td class="small">${esc(l.by||'')}</td></tr>`).join('');
 }
 $('#rcCount').textContent=`${rows.length} row${rows.length===1?'':'s'}${RT==='log'?' (newest 400 kept on screen)':''}`;
 H(body,html||`<tr><td colspan="8" class="mute">Nothing here yet.</td></tr>`);
}
$('#rTabs').addEventListener('click',e=>{const b=e.target.closest('[data-rt]');if(!b)return;RT=b.dataset.rt;rRecords()});
['#rcQ','#rcClub','#rcSt'].forEach(s=>$(s).addEventListener('input',rRecords));
$('#rcTbl').addEventListener('click',e=>{
 const b=e.target.closest('[data-rm]');if(!b)return;const [kind,key]=b.dataset.rm.split('|');
 const x=allRecords().find(y=>y.kind===kind&&y.key===key);if(!x)return;const rec=x.rec;
 const what=kind==='rep'?`${catName(rec.category).toLowerCase()} volunteer OD`:kind==='manual'?`manual POC OD for ${rec.event}`:`event POC OD for ${rec.event}`;
 openModal({title:'Remove this OD?',cls:'bad',
  body:`<p style="margin-top:0">This removes the ${esc(what)} for <b class="mono">${esc(rec.reg)}</b>${rec.name?` (${esc(rec.name)})`:''}, ${esc(rec.club)}, issued ${esc(fmt(rec.ts))}.${kind==='rep'&&rec.category==='Standard'?' The club gets this allotted slot back.':kind!=='rep'?' The event goes back to pending and can be scanned again.':''}</p><label for="rmWhy">Reason (kept in the scan log)</label><input id="rmWhy" data-autofocus maxlength="140" placeholder="e.g. scanned the wrong student"><p class="ferr" id="rmErr"></p>`,
  buttons:[{label:'Keep it',onClick:closeModal},{label:'Remove',cls:'dan',onClick:async btn=>{
   const why=norm($('#rmWhy').value);if(!why){$('#rmErr').textContent='Enter a reason.';return}
   btn.disabled=true;
   try{const r=await rpc('od_remove',{p_token:TOKEN,p_ed:ED,p_kind:kind,p_key:key,p_reason:why,p_by:opName()});
    if(kind==='rep')S.rep.delete(key);else{S.poc.delete(key);for(const [k2,m] of S.manual)if(m.ek===key)S.manual.delete(k2)}
    closeModal();derive();render();nudge();poll();toast(r.gone?'That record was already removed':'Removed');
   }catch(e){btn.disabled=false;$('#rmErr').textContent='Could not remove: '+e.message}
  }}]});
});

/* ---------- upload status (in Settings) ---------- */
function srcLabel(){const s=EDS.source;if(!s||!s.type||s.type==='none'||s.type==='sheet')return'No POC Excel file uploaded yet.';return`Current file: ${s.fileName||'spreadsheet'}${s.tab?' · '+s.tab:''}.`}
function rUploadStatus(){
 const s=S.sync||{};
 $('#sdStatus').innerHTML=s.okAt?`<span class="chip ok">Uploaded</span> ${esc(srcLabel())} ${s.events} events, ${s.clubs} clubs, ${esc(ago(s.okAt))} by ${esc(s.by||'')}.`:'<span class="chip bad">Not uploaded yet</span>';
 const mi=s.missing||[],ig=s.ignored||[];
 $('#sdMissT').textContent=`Events without a registration number (${mi.length})`;$('#sdIgnT').textContent=`Rows not used (${ig.length})`;
 $('#sdMiss tbody').innerHTML=mi.map(m=>`<tr><td class="mono">${m.row}</td><td>${esc(m.club)}</td><td>${esc(m.event)}</td><td>${esc(m.name||'—')}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">None.</td></tr>';
 $('#sdIgn tbody').innerHTML=ig.map(m=>`<tr><td class="mono">${m.row}</td><td>${esc(m.why)}</td><td>${esc(m.club)}</td><td>${esc(m.event)}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">None.</td></tr>';
}

/* ---------- setup ---------- */
const LIBS={xlsx:'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',exceljs:'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'};
const libP={};
function loadLib(n){return libP[n]||(libP[n]=new Promise((res,rej)=>{const s=document.createElement('script');s.src=LIBS[n];s.onload=res;s.onerror=()=>{libP[n]=null;rej(new Error('Could not load the spreadsheet library. Check the connection and try again.'))};document.head.appendChild(s)}))}
async function settings(patch){const e=await rpc('od_settings',{p_token:TOKEN,p_ed:ED,p_patch:patch,p_by:opName()});EDS=e;derive();render();edUI();nudge();poll();return e}
let setupEd=null,saEmail=null;
function rSetup(){
 if(!ROLE.admin)return;
 const c=CFG||{editions:[]};
 if(setupEd!==ED&&ED&&EDS.id){setupEd=ED;$('#edName').value=EDS.name||edName(ED)||'';$('#repLimit').value=defLimit();for(const r of $$('input[name=rmode]'))r.checked=r.value===repMode()}
 const arch=isArchived();
 $('#edTbl tbody').innerHTML=(c.editions||[]).slice().reverse().map(e=>`<tr><td><b>${esc(e.name)}</b></td><td class="small">${esc(fmt(e.createdAt))}</td><td>${e.id===c.edition?'<span class="chip ok">Current</span>':'<span class="chip pend">Archived</span>'}${e.id===ED&&e.id!==c.edition?' <span class="chip man">Viewing</span>':''}</td><td>${e.id!==ED?`<button class="sm ghost" data-view-ed="${esc(e.id)}">${e.id===c.edition?'Back to current':'View (read only)'}</button>`:''}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">No expo yet.</td></tr>';
 limPreview();
 rUploadStatus();
 for(const b of $$('#v-setup button,#v-setup input,#v-setup select,#v-setup textarea'))if(!b.dataset.viewEd&&!b.closest('#pcSave')&&!['pcCounter','pcAdmin','pcSave'].includes(b.id))b.disabled=arch;
 $('#edNew').disabled=arch;
 if(arch)$('#limMsg').textContent='Archived expos are read only.';
}
$('#edTbl').addEventListener('click',e=>{const b=e.target.closest('[data-view-ed]');if(!b)return;openEdition(b.dataset.viewEd);toast(viewEd?'Viewing archived expo (read only)':'Back to the current edition')});
$('#edSave').addEventListener('click',async()=>{const name=norm($('#edName').value);if(!name){toast('Enter a name');return}
 try{await settings({name,logMsg:'Expo renamed to '+name});toast('Name saved')}catch(e){toast('Could not save: '+e.message)}});
function limDraft(){const m=$('#repLimit').value;const mode=($('input[name=rmode]:checked')||{}).value||repMode();return{m:m===''||!(+m>=0)?null:Math.floor(+m),mode}}
function isDirty(){const {m,mode}=limDraft();return m!==defLimit()||mode!==repMode()}
function limPreview(){
 const {m,mode}=limDraft();$('#mLabel').textContent=mode==='perEvent'?'m (volunteer ODs per event)':'m (volunteer ODs per club)';
 const clubs=D.list.filter(c=>c.inSheet);
 if(m==null){$('#limPrev').textContent='Enter m, 0 or more.';H('#limTbl tbody','');return}
 const vol=clubs.reduce((s,c)=>s+allotFor(c.assigns.length,mode,m),0),poc=clubs.reduce((s,c)=>s+c.assigns.length,0);
 const ex=clubs.slice().sort((a,b)=>b.assigns.length-a.assigns.length)[0];
 $('#limPrev').innerHTML=clubs.length?`Across ${clubs.length} clubs: <b>${poc}</b> POC ODs + <b>${vol}</b> volunteer ODs = <b>${poc+vol}</b> ODs in total.${ex?` Example: ${esc(ex.name)} has ${ex.assigns.length} event${ex.assigns.length===1?'':'s'} → ${ex.assigns.length} + ${allotFor(ex.assigns.length,mode,m)} = ${ex.assigns.length+allotFor(ex.assigns.length,mode,m)} ODs.`:''}${isDirty()?' <span class="chip add">Not saved yet</span>':''}`:"Upload the POC Excel to see each club's numbers.";
 H('#limTbl tbody',clubs.map(c=>{const v=allotFor(c.assigns.length,mode,m);return `<tr><td>${esc(c.name)}</td><td class="mono">${c.assigns.length}</td><td class="mono">${c.assigns.length}</td><td class="mono">${v}</td><td class="mono"><b>${c.assigns.length+v}</b></td></tr>`}).join(''));
}
$('#repLimit').addEventListener('input',limPreview);for(const r of $$('input[name=rmode]'))r.addEventListener('change',limPreview);
$('#limSave').addEventListener('click',async()=>{
 const {m,mode}=limDraft();if(m==null){$('#limMsg').textContent='Enter m, 0 or more.';return}
 const label=x=>x==='perEvent'?'n + (n × m)':'n + m';
 try{await settings({repLimit:m,repMode:mode,repOverrides:{},repOverrideNames:{},logMsg:`Volunteer allotment set to ${label(mode)} with m = ${m}`});
  $('#limMsg').textContent='Saved. Counters use the new allotment from their next scan.';limPreview()}catch(e){$('#limMsg').textContent='Could not save: '+e.message}
});
$('#pcSave').addEventListener('click',async()=>{const c=$('#pcCounter').value,a=$('#pcAdmin').value,m=$('#pcMsg');
 if(!c&&!a){m.textContent='Type a new passcode in either box.';return}
 if(c&&c.length<6){m.textContent='The counter passcode needs at least 6 characters.';return}
 if(a&&a.length<8){m.textContent='The organiser passcode needs at least 8 characters.';return}
 try{await rpc('od_set_passcodes',{p_token:TOKEN,p_counter:c||null,p_admin:a||null,p_by:opName()});$('#pcCounter').value=$('#pcAdmin').value='';m.textContent='Saved. Tell the counters the new passcode; laptops using the old one will be asked to sign in again.';poll()}catch(e){m.textContent='Could not save: '+e.message}});
/* new expo */
$('#edNew').addEventListener('click',()=>{
 openModal({title:'Start a new expo',cls:'neu',
  body:`<p style="margin-top:0">Counters will start from zero with the new expo's POC data. <b>${esc(edName(ED))}</b> is archived: its records stay in the database and can be viewed and exported from Setup at any time.</p><p>Download this expo's workbook first so you have a copy outside the site.</p><div class="rowbtn" style="margin-top:0"><button class="ghost" id="neDl">Download ${esc(edName(ED))} workbook</button><span class="small" id="neDlMsg"></span></div><label for="neName">New expo name</label><input id="neName" data-autofocus placeholder="e.g. Riviera'27 Expo 2" maxlength="60"><label style="display:flex;gap:8px;align-items:center;font-weight:500"><input type="checkbox" id="neKeep" checked>Keep the same allotment (upload the new POC Excel file after starting)</label><p class="ferr" id="neErr"></p>`,
  buttons:[{label:'Cancel',onClick:closeModal},{label:'Start new expo',cls:'pri',onClick:async btn=>{
   const name=norm($('#neName').value);if(!name){$('#neErr').textContent='Enter the new expo name.';return}
   btn.disabled=true;
   try{await rpc('od_new_edition',{p_token:TOKEN,p_name:name,p_keep:$('#neKeep').checked,p_by:opName()});
    closeModal();viewEd=null;ED=null;resetState();toast(name+' started. The previous expo is archived.',4500);nudge();await poll();
   }catch(e){btn.disabled=false;$('#neErr').textContent=e.message}
  }}]});
 $('#neDl').onclick=()=>doExport('all',$('#neDlMsg'));
});
/* data source */
let SRC={type:'file',values:null,hi:0,map:{},meta:{}};
for(const r of $$('input[name=srcT_removed]'))r.addEventListener('change',()=>{const t=$('input[name=srcT]:checked').value;$('#srcSheet').hidden=t!=='sheet';$('#srcFile').hidden=t!=='file';$('#srcPaste').hidden=t!=='paste';$('#tabRow').hidden=true;$('#mapBox').hidden=true;$('#srcMsg').textContent='';SRC={type:t,values:null,hi:0,map:{},meta:{}}});
function parseSheetUrl(u){u=norm(u);const m=u.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);const id=m?m[1]:(/^[a-zA-Z0-9-_]{25,}$/.test(u)?u:null);const g=u.match(/[#&?]gid=(\d+)/);return id?{id,gid:g?+g[1]:null}:null}
false&&$('#shLoad').addEventListener('click',async()=>{
 const p=parseSheetUrl($('#shUrl').value),msg=$('#srcMsg');
 if(!p){msg.textContent='That does not look like a Google Sheets link.';return}
 msg.textContent='Reading the sheet…';
 try{const t=await fn({action:'tabs',sheetId:p.id});const tabs=t.tabs&&t.tabs.length?t.tabs:[{gid:0,title:'Sheet1'}];
  SRC={type:'sheet',values:null,hi:0,map:{},meta:{sheetId:p.id,url:$('#shUrl').value.trim(),title:t.title,tabs}};
  $('#tabSel').innerHTML=tabs.map(x=>`<option value="${esc(x.title)}">${esc(x.title)}</option>`).join('');
  const pick=tabs.find(x=>x.gid===p.gid)||tabs[0];$('#tabSel').value=pick.title;$('#tabRow').hidden=false;
  await loadTab();
 }catch(e){msg.textContent='Could not read the sheet: '+e.message}
});
async function loadTab(){
 const msg=$('#srcMsg');const tab=$('#tabSel').value;msg.textContent='Reading "'+tab+'"…';
 try{if(SRC.type==='sheet'){SRC.values=(await fn({action:'values',sheetId:SRC.meta.sheetId,tab})).values}
  else if(SRC.type==='file'){SRC.values=XLSX.utils.sheet_to_json(SRC.wb.Sheets[tab],{header:1,defval:'',raw:false,blankrows:false})}
  SRC.meta.tab=tab;prepMap();msg.textContent='';
 }catch(e){msg.textContent='Could not read that tab: '+e.message}
}
$('#tabSel').addEventListener('change',loadTab);
$('#upFile').addEventListener('change',async e=>{
 const f=e.target.files[0];if(!f)return;const msg=$('#srcMsg');msg.textContent='Reading file…';
 try{await loadLib('xlsx');const isCsv=/\.csv$/i.test(f.name);
  const wb=isCsv?XLSX.read(await f.text(),{type:'string',raw:true}):XLSX.read(await f.arrayBuffer(),{type:'array'});
  SRC={type:'file',wb,values:null,hi:0,map:{},meta:{fileName:f.name}};
  $('#tabSel').innerHTML=wb.SheetNames.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');$('#tabRow').hidden=wb.SheetNames.length<2;
  await loadTab();
 }catch(err){msg.textContent='Could not read this file: '+(err.message||err)}
});
function parseDelimited(text){
 const lines=text.replace(/\r\n?/g,'\n').split('\n');const tab=lines.some(l=>l.includes('\t'));
 if(tab)return lines.map(l=>l.split('\t'));
 const out=[];for(const l of lines){const row=[];let cur='',q=false;for(let i=0;i<l.length;i++){const ch=l[i];if(q){if(ch==='"'&&l[i+1]==='"'){cur+='"';i++}else if(ch==='"')q=false;else cur+=ch}else if(ch==='"')q=true;else if(ch===','){row.push(cur);cur=''}else cur+=ch}row.push(cur);out.push(row)}return out}
false&&$('#pasteRead').addEventListener('click',()=>{const t=$('#pasteBox').value;if(!norm(t)){$('#srcMsg').textContent='Paste the cells first.';return}SRC={type:'paste',values:parseDelimited(t),hi:0,map:{},meta:{}};$('#tabRow').hidden=true;prepMap();$('#srcMsg').textContent=''});
function prepMap(){const v=SRC.values||[];SRC.hi=findHeader(v);const saved=EDS.source&&EDS.source.map;SRC.map=resolveMap(v[SRC.hi]||[],saved);$('#mapBox').hidden=false;drawMap();prevSrc()}
function drawMap(){
 const v=SRC.values,h=v[SRC.hi]||[];
 $('#mapRow').innerHTML=`<div><label for="mpHdr">Header row</label><select id="mpHdr">${v.slice(0,10).map((r,i)=>`<option value="${i}" ${i===SRC.hi?'selected':''}>Row ${i+1}: ${esc((r||[]).filter(x=>norm(x)).slice(0,3).join(', ').slice(0,40))}</option>`).join('')}</select></div>`+
  FIELDS.map(([f,l,req])=>`<div><label for="mp_${f}">${esc(l)}${req?'':' (optional)'}</label><select id="mp_${f}" data-f="${f}"><option value="">Not in data</option>${h.map((c,i)=>`<option value="${i}" ${SRC.map[f]===i?'selected':''}>${esc(norm(c)||'Column '+(i+1))}</option>`).join('')}</select></div>`).join('');
 $('#mpHdr').onchange=e=>{SRC.hi=+e.target.value;SRC.map=autoMap(SRC.values[SRC.hi]||[]);drawMap();prevSrc()};
 for(const s of $$('#mapRow select[data-f]'))s.onchange=()=>{if(s.value==='')delete SRC.map[s.dataset.f];else SRC.map[s.dataset.f]=+s.value;prevSrc()};
}
function prevSrc(){
 const el=$('#srcPrev');let parsed;
 try{parsed=parseRows(SRC.values,SRC.hi,SRC.map)}catch(e){el.innerHTML=`<p><span class="chip bad">Mapping needed</span> ${esc(e.message)}.</p>`;return}
 const {docs,ignored,missing}=parsed;const arr=[...docs.values()];
 const cur=[...S.assign.values()].filter(a=>a.active),ids=new Set(docs.keys());
 const removed=cur.filter(a=>!ids.has(a.id)),removedIssued=removed.filter(a=>['Issued','Manual'].includes(pocStatus(a)));
 const clubs=new Set(arr.map(d=>d.ck)).size;
 el.innerHTML=`<div class="tiles"><div class="tile em"><b class="mono">${arr.length}</b><span>Events (1 POC OD each)</span></div><div class="tile"><b class="mono">${clubs}</b><span>Clubs</span></div><div class="tile"><b class="mono">${missing.length}</b><span>Without a reg. no.</span></div><div class="tile"><b class="mono">${ignored.length}</b><span>Rows not used</span></div></div>
 <div class="scroll" style="max-height:260px;overflow:auto;border:2px solid var(--line)"><table class="stack"><thead><tr><th>Row</th><th>Club</th><th>Event</th><th>POC</th><th>Reg. no.</th><th>Mobile</th></tr></thead><tbody>${arr.slice(0,8).map(d=>`<tr><td class="mono">${d.row}</td><td>${esc(d.club)}</td><td>${esc(d.event)}</td><td>${esc(d.name)}</td><td class="mono">${esc(d.regs.join(' / '))}</td><td class="mono">${esc(d.mobile)}</td></tr>`).join('')}</tbody></table></div>
 <p class="small mute">First 8 events shown.${cur.length?` Compared with the data now in use: ${removed.length} event${removed.length===1?'':'s'} would be dropped${removedIssued.length?`, ${removedIssued.length} of them already issued (those OD records are kept and marked)`:''}.`:''}</p>
 <div class="rowbtn"><button class="pri" id="srcUse">Upload this data</button></div>`;
 $('#srcUse').onclick=()=>useSource(parsed);
}
async function useSource(parsed){
 const btn=$('#srcUse'),msg=$('#srcMsg');btn.disabled=true;
 const h=SRC.values[SRC.hi]||[];const map={};for(const [f] of FIELDS)map[f]=SRC.map[f]!=null?norm(h[SRC.map[f]]):'';
 const source={type:SRC.type,map,setAt:Date.now(),setBy:opName()};
 if(SRC.type==='sheet')Object.assign(source,{sheetId:SRC.meta.sheetId,url:SRC.meta.url,tab:SRC.meta.tab,title:SRC.meta.title||''});
 if(SRC.type==='file')Object.assign(source,{fileName:SRC.meta.fileName,tab:SRC.meta.tab});
 const label=SRC.type==='sheet'?'Google Sheet "'+SRC.meta.tab+'"':SRC.type==='file'?'file '+SRC.meta.fileName:'pasted data';
 try{
  await settings({source,logMsg:'POC data source set to '+label});
  msg.textContent='Saving events…';
  let r;
  r=await rpc('od_import',{p_token:TOKEN,p_ed:ED,p_docs:[...parsed.docs.values()],p_meta:{src:SRC.type==='file'?'imported from '+SRC.meta.fileName:'pasted from Excel',rows:SRC.values.length-SRC.hi-1,missing:parsed.missing.slice(0,400),ignored:parsed.ignored.slice(0,200)},p_by:opName()});
  msg.textContent=`Done: ${r.events} events loaded. Coordinators see the new list within seconds.`;$('#upFile').value='';nudge();poll();
 }catch(e){msg.textContent='Could not save: '+e.message}
 btn.disabled=false;
}

/* ---------- student lookup (public) ---------- */
let lastLk=null;
async function doLookup(){
 const reg=cleanReg($('#lkIn').value),out=$('#lkRes');
 if(!/^[A-Z0-9]{5,15}$/.test(reg)){lastLk=null;out.innerHTML='<p class="ferr">Enter a valid registration number.</p>';return}
 out.innerHTML='<p class="mute">Checking…</p>';
 try{const r=await rpc('od_lookup',{p_reg:reg});lastLk={reg,r};drawLookup()}catch(e){lastLk=null;out.innerHTML='<p class="ferr">Could not check right now. Try again.</p>'}
}
function drawLookup(){
 const {reg,r}=lastLk,out=$('#lkRes');const liveOnly=!!TOKEN&&!ROLE.admin;
 let items=r.items||[];if(liveOnly)items=items.filter(x=>x.live);
 if(!items.length){out.innerHTML=`<p><span class="chip pend">No OD recorded</span> for <b class="mono">${esc(reg)}</b>${liveOnly&&r.edition?' in '+esc(r.edition):''}.${liveOnly?'':' If you collected one at the counter, ask the OD desk.'}</p>`;return}
 const groups=[];for(const x of items){let g=groups.find(g=>g.ed===x.ed);if(!g)groups.push(g={ed:x.ed,name:x.expo,live:x.live,at:x.expoAt||0,items:[]});g.items.push(x)}
 groups.sort((a,b)=>b.at-a.at);
 out.innerHTML=`<p><span class="chip ok">${items.length} OD${items.length===1?'':'s'} recorded</span> for <b class="mono">${esc(reg)}</b>${groups.length>1?` across ${groups.length} expos`:''}.</p>`+
  groups.map(g=>`<h4 class="lkexpo">${esc(g.name)} ${g.live?'<span class="chip ok">Live</span>':''} <span class="small mute">${g.items.length} OD${g.items.length===1?'':'s'}</span></h4><ul>${g.items.map(x=>`<li><b>${esc(x.cat)}</b> · ${esc(x.club)}${x.event?` · ${esc(x.event)}`:''}<div class="small mute">Issued ${esc(fmt(x.ts))}</div></li>`).join('')}</ul>`).join('');
}
$('#lkGo').addEventListener('click',doLookup);$('#lkIn').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();doLookup()}});

/* ---------- export ---------- */
const STFILL={Issued:'FFC9F2DF','Not Issued':'FFECEEF0',Allotted:'FFC9F2DF',Additional:'FFFFE3B0'};
function styleHead(ws){const h=ws.getRow(1);h.font={bold:true,color:{argb:'FFFFFFFF'}};h.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF0B0B0B'}};h.alignment={vertical:'middle'};h.height=22;ws.views=[{state:'frozen',ySplit:1}];ws.autoFilter={from:{row:1,column:1},to:{row:1,column:ws.columnCount}}}
function addSheet(wb,name,cols,rows,colorCols){const ws=wb.addWorksheet(name);ws.columns=cols.map(c=>({header:c[0],key:c[1],width:c[2],style:c[3]?{numFmt:'@'}:{}}));for(const r of rows){const row=ws.addRow(r);for(const k of colorCols){const cell=row.getCell(k);const f=STFILL[String(cell.value).split(' (')[0]];if(f)cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:f}}}}styleHead(ws);return ws}
function pocSheet(wb,ck){const rows=pocRows(ck).map((x,i)=>{
  let got=null,st;
  if(x.st==='Issued'){got=x.r;st='Issued'}else if(x.st==='Manual'){got=x.m;st='Issued (manual entry)'}
  else if(x.st==='Removed'){got=x.r;st='Issued (event removed from data)'}
  else st=x.st==='NoReg'?'Not Issued (reg. no. missing in data)':'Not Issued';
  return{n:i+1,club:x.a.club,event:x.a.event,name:got?got.name:(x.a.name||''),reg:String(got?got.reg:(x.a.reg||x.a.odReg||'')),mob:String(got&&got.mobile||x.a.mobile||''),st,ts:got?fmtX(got.ts):''}});
 addSheet(wb,'POC OD Register',[['S. No.','n',8],['Club Name','club',34],['Event Name','event',32],['POC Name','name',26],['Registration Number','reg',20,1],['Mobile Number','mob',16,1],['OD Status','st',34],['Date & Time Issued','ts',22]],rows,['st']);return rows.length}
function repSheet(wb,ck){const rows=repRows(ck).map((r,i)=>({n:i+1,club:r.club,reg:String(r.reg),cat:catName(r.category),st:'Issued',ts:fmtX(r.ts)}));
 addSheet(wb,'Club Volunteer OD Register',[['S. No.','n',8],['Club Name','club',34],['Registration Number','reg',20,1],['OD Category','cat',14],['OD Status','st',12],['Date & Time Issued','ts',22]],rows,['cat','st']);return rows.length}
function manSheet(wb,ck){const rows=manRows(ck).map((m,i)=>({n:i+1,club:m.club,event:m.event,name:m.name,reg:String(m.reg),mob:String(m.mobile||''),st:'Issued',ts:fmtX(m.ts),by:m.by||''}));
 addSheet(wb,'Manual POC OD Register',[['S. No.','n',8],['Club Name','club',34],['Event Name','event',32],['POC Name','name',26],['Registration Number','reg',20,1],['Mobile Number','mob',16,1],['OD Status','st',12],['Date & Time Issued','ts',22],['Entered By','by',20]],rows,['st']);return rows.length}
async function save(filename,wb){const buf=await wb.xlsx.writeBuffer();const blob=new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 if(window.__odSave)return window.__odSave({filename,data:blob});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},2000);return true}
async function doExport(which,msgEl){
 const msg=msgEl||$('#exMsg');msg.textContent='Building workbook…';
 try{await loadLib('exceljs');const ck=msgEl?'':$('#rcClub').value;const wb=new ExcelJS.Workbook();wb.creator=(edName(ED)||'RnR_EXPO')+' OD Desk';wb.created=new Date();
  const n={};if(which==='all'||which==='poc')n.poc=pocSheet(wb,ck);if(which==='all'||which==='rep')n.rep=repSheet(wb,ck);if(which==='all'||which==='man')n.man=manSheet(wb,ck);
  const d=new Date(),stamp=`${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`;
  const slug=s=>String(s).replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,40);
  const club=ck?'_'+slug(D.clubs.get(ck).name):'_All_Clubs';
  const kind={all:'OD_Registers',poc:'POC_OD_Register',rep:'Volunteer_OD_Register',man:'Manual_POC_OD_Register'}[which];
  await save(`${slug(edName(ED)||'RnR_EXPO')}_${kind}${club}_${stamp}.xlsx`,wb);
  msg.textContent='Downloaded: '+[n.poc!=null&&n.poc+' POC rows',n.rep!=null&&n.rep+' volunteer rows',n.man!=null&&n.man+' manual POC rows'].filter(Boolean).join(', ')+'.';
 }catch(e){msg.textContent='Export failed: '+(e.message||e)}
}
$('#exAll').onclick=()=>doExport('all');

/* ---------- light / dark ---------- */
function setTheme(t,save){document.documentElement.dataset.theme=t;$('#thLight').setAttribute('aria-pressed',String(t==='light'));$('#thDark').setAttribute('aria-pressed',String(t==='dark'));if(save)ls.set('od_theme',t)}
setTheme(document.documentElement.dataset.theme==='dark'?'dark':'light',false);
$('#thLight').addEventListener('click',()=>setTheme('light',true));$('#thDark').addEventListener('click',()=>setTheme('dark',true));
// default is dark (Riviera look); the toggle remembers a choice

/* ---------- boot ---------- */
derive();route();syncScanInputs();
start().catch(e=>{setConn('off','Error');dbBanner('Could not start: '+(e&&e.message||e))});
