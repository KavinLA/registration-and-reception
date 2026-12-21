/* ===== shared by every page: helpers, database calls, sign-in session, coordinator name, modal, log ===== */
const SB_URL='__SB_URL__',SB_KEY='__SB_KEY__';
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
const p2=n=>String(n).padStart(2,'0');
const MON=Array.from({length:12},(_,m)=>new Date(2020,m,1).toLocaleString('en-IN',{month:'short'})); // made once: toLocaleString per row was slow on long lists
const fmt=ts=>{if(!ts)return'';const d=new Date(ts);return `${p2(d.getDate())} ${MON[d.getMonth()]} ${d.getFullYear()}, ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`};
const fmtX=ts=>{if(!ts)return'';const d=new Date(ts);return `${p2(d.getDate())}-${p2(d.getMonth()+1)}-${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`};
const ago=ts=>{if(!ts)return'never';const s=Math.round((Date.now()-ts)/1000);return s<60?'just now':s<3600?Math.round(s/60)+' min ago':s<172800?Math.round(s/3600)+' h ago':Math.round(s/86400)+' days ago'};
const nrm=s=>String(s??'').replace(/\s+/g,' ').trim();
const ls={get:k=>{try{return localStorage.getItem(k)}catch(e){return null}},set:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}},del:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const ROLE_NAME={organiser:'Organiser',manager:'Manager',coordinator:'Coordinator'};
const PORTAL_NAME={hub:'Home',od:'EXPO OD',tg:'Thanksgiving',admin:'Admin',analytics:'R&R Analytics'};
// '#portal:view' switches portal inside this page (see shell.js); anything else is a normal link
const go=url=>{if(url.startsWith('#')){if(location.hash===url)dispatchEvent(new HashChangeEvent('hashchange'));else location.hash=url.slice(1);return}if(window.__rrGo)return window.__rrGo(url);location.href=url};

let toastT;
function toast(msg,ms=3200){const t=$('#toast');if(!t)return;t.textContent=msg;t.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>t.classList.remove('on'),ms)}
function setConn(state,txt){const c=$('#conn');if(!c)return;c.className='conn '+state;$('#connT').textContent=txt}
function dbBanner(msg){const b=$('#bDB');if(!b)return;b.textContent=msg||'';b.classList.toggle('show',!!msg)}

/* ---------- session ---------- */
// one stored session for every page on this site; personal codes carry the person's name, the coordinator code needs a typed name
let sb=null,TOKEN=ls.get('rr_token'),ME=null,WHO='',meAt=0;
// the portal on screen (set by shell.js) and the hooks its code offers the core
let RR_PAGE={id:'hub',roles:[]},RR_HOOK={};
const isOrg=()=>!!ME&&ME.role==='organiser';
const isStaff=()=>!!ME&&(ME.role==='organiser'||ME.role==='manager');
const isCoord=()=>!!ME&&ME.role==='coordinator';
const actor=()=>ME?(isCoord()?WHO+' (coordinator)':ME.name):'';
const signInUrl=why=>'#hub:sign-in'+(RR_PAGE.id!=='hub'?'?next='+RR_PAGE.id:'')+(why?(RR_PAGE.id!=='hub'?'&':'?')+'why='+encodeURIComponent(why):'');

/* ---------- database calls ---------- */
class ApiError extends Error{constructor(m,code){super(m);this.code=code}}
async function rpc(fn,args){
 if(!sb)throw new ApiError('Not connected to the database yet.','offline');
 let res;for(let i=0;i<3;i++){try{res=await sb.rpc(fn,args);break}catch(e){if(i===2)throw new ApiError('Network problem. Check the internet connection and try again.','network');await sleep(400*(i+1))}}
 const {data,error}=res;
 if(error){const raw=String(error.message||''),m=raw.replace(/^(AUTH|ROLE|ARCHIVED|NAME): /,'');
  if(/^AUTH/.test(raw)){sessionEnded('Your session ended. Sign in again.');throw new ApiError(m,'auth')}
  if(/^NAME/.test(raw)){askName(true);throw new ApiError(m,'name')}
  if(error.code==='PGRST301'||/fetch/i.test(raw))throw new ApiError('Network problem. Check the internet connection and try again.','network');
  throw new ApiError(m||'Database error',error.code)}
 return data;
}
function sessionEnded(msg){TOKEN=null;ME=null;meAt=0;ls.del('rr_token');if(RR_HOOK.onSignedOut)RR_HOOK.onSignedOut(msg);else go(signInUrl(msg))}

// a log entry written by the page (portal opened, download, a scan the page itself rejected …)
// each entry remembers the portal (and expo / meal) it came from, so a switch of portal cannot mislabel it
let logQ=[],logT=0;
function rrLog(action,msg,o={}){if(!TOKEN)return;logQ.push({e:{action,msg,...o},portal:RR_PAGE.id,ed:(RR_HOOK.logEdOf?RR_HOOK.logEdOf():'')||''});clearTimeout(logT);logT=setTimeout(flushLog,300)}
async function flushLog(){while(logQ.length){const f=logQ[0],q=[];while(logQ.length&&q.length<50&&logQ[0].portal===f.portal&&logQ[0].ed===f.ed)q.push(logQ.shift().e);
 try{await rpc('rr_log',{p_token:TOKEN,p_portal:f.portal,p_ed:f.ed,p_entries:q,p_who:WHO})}catch(e){}}}

function showMe(){
 const r=$('#roleT');if(!r)return;
 r.hidden=!ME;r.textContent=ME?(ROLE_NAME[ME.role]||ME.role)+' · '+(isCoord()?(WHO||'name needed'):ME.name):'';
 r.title=isCoord()?'Coordinator code. Records show the name typed when this portal was opened.':ME?'Signed in with your personal code. Your name goes on everything you do.':'';
 const so=$('#signOut');if(so)so.hidden=!TOKEN;
}
async function signOut(){const t=TOKEN,w=WHO;await flushLog();TOKEN=null;ME=null;meAt=0;WHO='';ls.del('rr_token');if(t)await rpc('rr_logout',{p_token:t,p_who:w}).catch(()=>{});showMe();go('#hub:sign-in')}
if($('#signOut'))$('#signOut').addEventListener('click',signOut);

// coordinators type their name every time a portal is opened (kept only in this page; not remembered)
let nameWait=null;
function askName(again){
 if(!isCoord())return Promise.resolve(WHO);
 if(nameWait)return nameWait;
 nameWait=new Promise(res=>{
  const done=()=>{const v=nrm($('#gateName').value);if(v.length<2){$('#gateErr').textContent='Type your name (at least 2 letters).';return}
   WHO=v.slice(0,40);closeModal();nameWait=null;showMe();res(WHO)};
  openModal({title:again&&WHO?'Type your name again':'Who is at this counter?',cls:'neu',locked:true,
   body:`<p style="margin-top:0">You signed in with the coordinator code. Type your name: it goes on every scan and record you make while this portal is open. You will be asked again next time you open a portal.</p><label for="gateName">Your name</label><input id="gateName" data-autofocus maxlength="40" autocomplete="off" value="${esc(WHO)}"><p class="ferr" id="gateErr"></p>`,
   buttons:[{label:'Sign out',cls:'ghost',onClick:()=>{closeModal();signOut()}},{label:'Continue',cls:'pri',onClick:done}]});
  $('#gateName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();done()}});
 });
 return nameWait;
}

// start a portal page: check the session and role, ask a coordinator's name, log that the portal was opened
// (the session is checked again when it is older than a minute; switching portals inside the page is instant)
async function boot({anon,ready}){
 if(!window.supabase){setConn('off','Offline');dbBanner('Could not load the database library. Check the internet connection and reload.');return}
 if(!sb)sb=window.supabase.createClient(SB_URL,SB_KEY,{auth:{persistSession:false}});
 if(TOKEN&&!(ME&&Date.now()-meAt<60000)){const r=await rpc('rr_whoami',{p_token:TOKEN}).catch(e=>e.code==='network'?'net':null);
  if(r==='net'){setConn('off','Offline');dbBanner('Cannot reach the database. Check the internet connection and reload.');return}
  if(!r){TOKEN=null;ME=null;ls.del('rr_token')}else{ME=r;meAt=Date.now()}}
 if(!TOKEN){showMe();if(anon&&anon())return;go(signInUrl());return}
 if(RR_PAGE.roles.length&&!RR_PAGE.roles.includes(ME.role)){go('#hub:home?denied='+RR_PAGE.id);return}
 showMe();
 if(isCoord()&&RR_PAGE.id!=='hub')await askName(false);
 if(RR_PAGE.id!=='hub')rrLog('portal opened',PORTAL_NAME[RR_PAGE.id]+' opened');
 await ready();
}

/* ---------- modal (popups ignore scanner input until they are answered) ---------- */
let modalOn=false,mCancel=null,mBuf='',mLastChar=0,mLocked=false,modalHook=null;
function openModal({title,cls,body,buttons,onCancel,locked}){
 modalOn=true;mCancel=onCancel||null;mBuf='';mLocked=!!locked;
 $('#mHd').className='hd '+(cls||'neu');$('#mHd').textContent=title;$('#mBd').innerHTML=body;
 const ft=$('#mFt');ft.innerHTML='';
 for(const b of buttons||[]){const el=document.createElement('button');el.textContent=b.label;if(b.cls)el.className=b.cls;el.addEventListener('click',()=>{if(Date.now()-mLastChar<350)return;b.onClick(el)});ft.appendChild(el)}
 $('#modal').classList.add('on');setTimeout(()=>{const f=$('#mBd').querySelector('[data-autofocus]');(f||$('#dlg')).focus()},20);
}
function closeModal(){modalOn=false;mLocked=false;$('#modal').classList.remove('on');mCancel=null;if(modalHook)modalHook()}
document.addEventListener('keydown',e=>{
 if(!modalOn)return;
 const inField=e.target&&e.target.closest&&e.target.closest('#mBd input,#mBd textarea,#mBd select');
 if(e.key==='Escape'){e.preventDefault();if(mLocked)return;const c=mCancel;closeModal();if(c)c();return}
 if(inField)return;
 if(e.key.length===1&&!e.ctrlKey&&!e.metaKey){mBuf+=e.key;mLastChar=Date.now();e.preventDefault();return}
 if(e.key==='Enter'){if(mBuf.length>=4){e.preventDefault();toast(`Scan ${mBuf.replace(/[^A-Za-z0-9]/g,'').toUpperCase()} ignored. Answer the popup first, then scan again.`,4500);mBuf='';return}mBuf='';if(Date.now()-mLastChar<350)e.preventDefault()}
},true);

/* ---------- spreadsheets ---------- */
const LIBS={xlsx:'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',exceljs:'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js'};
const libP={};
function loadLib(n){return libP[n]||(libP[n]=new Promise((res,rej)=>{const s=document.createElement('script');s.src=LIBS[n];s.onload=res;s.onerror=()=>{libP[n]=null;rej(new Error('Could not load the spreadsheet library. Check the connection and try again.'))};document.head.appendChild(s)}))}
const slug=s=>String(s).replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'').slice(0,40);
const stamp=()=>{const d=new Date();return `${d.getFullYear()}-${p2(d.getMonth()+1)}-${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}`};
function styleHead(ws){const h=ws.getRow(1);h.font={bold:true,color:{argb:'FFFFFFFF'}};h.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FF0B0B0B'}};h.alignment={vertical:'middle'};h.height=22;ws.views=[{state:'frozen',ySplit:1}];ws.autoFilter={from:{row:1,column:1},to:{row:1,column:ws.columnCount}}}
async function save(filename,wb){const buf=await wb.xlsx.writeBuffer();const blob=new Blob([buf],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
 if(window.__odSave)return window.__odSave({filename,data:blob});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=filename;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},2000);return true}

/* ---------- activity log viewer (Admin, and the Log view inside each portal) ---------- */
const LOG_CHIP={success:'ok',warning:'add',pending:'add',error:'bad',cancelled:'pend',removed:'bad',sync:'man',setup:'man'};
// el: container; fixed: filters always applied (e.g. {portal:'tg'}); opts.full shows portal + role filters (Admin)
function logViewer(el,fixed={},opts={}){
 const st={rows:[],more:false,busy:false,f:{},facets:null};
 el.innerHTML=`<div class="toolbar lgbar">
  ${opts.full?`<select data-lf="portal" aria-label="Portal"><option value="">All portals</option>${Object.entries(PORTAL_NAME).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select>
  <select data-lf="role" aria-label="Role"><option value="">All roles</option><option value="organiser">Organiser</option><option value="manager">Manager</option><option value="coordinator">Coordinator</option><option value="none">No role (failed sign-in)</option></select>`:''}
  <input data-lf="person" list="lgPeople" placeholder="Person" aria-label="Person"><datalist id="lgPeople"></datalist>
  <select data-lf="action" aria-label="Action"><option value="">All actions</option></select>
  <input data-lf="from" type="date" aria-label="From date"><input data-lf="to" type="date" aria-label="To date">
  <input data-lf="q" placeholder="Search details, reg. no." aria-label="Search">
  <button class="pri sm" data-lx>Download Excel</button></div>
  <p class="small mute lgcount"></p><div class="scroll"><table class="stack lgtbl"><thead><tr><th>Time</th>${opts.full||!fixed.portal?'<th>Portal</th>':''}<th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody></tbody></table></div>
  <div class="rowbtn"><button class="ghost sm" data-lm hidden>Show older entries</button><span class="small lgmsg"></span></div>`;
 const q=s=>el.querySelector(s);
 const filt=()=>{const f={...fixed};for(const x of el.querySelectorAll('[data-lf]')){const v=x.value.trim();if(!v)continue;
   if(x.dataset.lf==='from')f.from=new Date(v+'T00:00:00').getTime();else if(x.dataset.lf==='to')f.to=new Date(v+'T00:00:00').getTime()+86400000;else f[x.dataset.lf]=v}return f};
 const row=l=>`<tr><td class="small mono">${esc(fmt(l.ts))}</td>${opts.full||!fixed.portal?`<td class="small">${esc(PORTAL_NAME[l.portal]||l.portal)}</td>`:''}<td>${esc(l.by||'—')}${l.role?`<div class="small mute">${esc(ROLE_NAME[l.role]||l.role)}</div>`:''}</td><td><span class="chip ${LOG_CHIP[l.result]||'pend'}">${esc(l.action||l.kind||'')}</span></td><td>${esc(l.msg||'')}${l.reg||l.club?`<div class="small mute">${esc([l.reg,l.club,l.event].filter(Boolean).join(' · '))}</div>`:''}</td></tr>`;
 const draw=()=>{q('tbody').innerHTML=st.rows.map(row).join('')||`<tr><td colspan="5" class="mute">No log entries${Object.keys(filt()).length>Object.keys(fixed).length?' match these filters':''}.</td></tr>`;
  q('.lgcount').textContent=`${st.rows.length} entr${st.rows.length===1?'y':'ies'} shown, newest first${isStaff()&&!isOrg()?'. Managers see manager and coordinator entries.':'.'}`;q('[data-lm]').hidden=!st.more};
 async function load(older){if(st.busy){if(!older)st.again=true;return}st.busy=true;
  try{const f=filt();const before=older&&st.rows.length?st.rows[st.rows.length-1].id:null;const r=await rpc('rr_log_read',{p_token:TOKEN,p_f:f,p_before:before,p_limit:200});
   st.rows=older?st.rows.concat(r):r;st.more=r.length===200;draw();
   if(!st.facets){st.facets=await rpc('rr_log_facets',{p_token:TOKEN});q('[data-lf=action]').innerHTML='<option value="">All actions</option>'+st.facets.actions.map(a=>`<option>${esc(a)}</option>`).join('');q('#lgPeople').innerHTML=st.facets.people.map(p=>`<option value="${esc(p)}">`).join('')}
  }catch(e){q('.lgmsg').textContent='Could not load the log: '+e.message}finally{st.busy=false;if(st.again){st.again=false;load(false)}}}
 let t=0;el.addEventListener('input',e=>{if(e.target.dataset.lf){clearTimeout(t);t=setTimeout(()=>load(false),250)}});
 q('[data-lm]').onclick=()=>load(true);
 q('[data-lx]').onclick=async()=>{const msg=q('.lgmsg');msg.textContent='Building workbook…';
  try{await loadLib('exceljs');const f=filt();let all=[],before=null;for(let i=0;i<40;i++){const r=await rpc('rr_log_read',{p_token:TOKEN,p_f:f,p_before:before,p_limit:5000});all=all.concat(r);if(r.length<5000)break;before=r[r.length-1].id}
   const wb=new ExcelJS.Workbook();const ws=wb.addWorksheet('Activity log');
   ws.columns=[['S. No.','n',8],['Date & Time','ts',22],['Portal','portal',14],['Who','by',26],['Role','role',13],['Action','action',22],['Details','msg',70],['Reg. no.','reg',16],['Club','club',26],['Event','event',26],['Expo / meal','ed',16],['Record (JSON)','extra',40]].map(c=>({header:c[0],key:c[1],width:c[2]}));
   all.forEach((l,i)=>ws.addRow({n:i+1,ts:fmtX(l.ts),portal:PORTAL_NAME[l.portal]||l.portal,by:l.by||'',role:ROLE_NAME[l.role]||l.role||'',action:l.action||l.kind||'',msg:l.msg||'',reg:l.reg||'',club:l.club||'',event:l.event||'',ed:l.ed||'',extra:l.extra?JSON.stringify(l.extra):''}));
   styleHead(ws);await save(`RnR_Activity_Log${fixed.portal?'_'+slug(PORTAL_NAME[fixed.portal]):''}_${stamp()}.xlsx`,wb);
   msg.textContent=`Downloaded ${all.length} entries.`;rrLog('download',`Activity log downloaded (${all.length} entries)`)}catch(e){msg.textContent='Download failed: '+(e.message||e)}};
 return {load:()=>load(false)};
}

/* ---------- light / dark ---------- */
// (R&R Analytics keeps its own theme button, so there is nothing to wire there)
function setTheme(t,keep){document.documentElement.dataset.theme=t;$('#thLight').setAttribute('aria-pressed',String(t==='light'));$('#thDark').setAttribute('aria-pressed',String(t==='dark'));if(keep)ls.set('od_theme',t)}
if($('#thLight')){setTheme(document.documentElement.dataset.theme==='dark'?'dark':'light',false);
$('#thLight').addEventListener('click',()=>setTheme('light',true));$('#thDark').addEventListener('click',()=>setTheme('dark',true))}
