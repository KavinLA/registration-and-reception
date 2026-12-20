/* ===== R&R Analytics inside the portal page =====
   The app's own code (src/analytics/app.js, placed where the APP marker is below) is unchanged: it parses, joins
   and counts in the browser and keeps its saved items in localStorage under the r27_* keys. Around it, this file:
   - lets in only organisers and managers (shared sign-in);
   - loads the two spreadsheet libraries from the CDN only now (the browser caches them for next time);
   - before the app starts, brings this browser's saved items in line with the shared copy in Supabase
     (an_load / an_save), so every signed-in laptop sees the same master sheets, cancelled / merged /
     team-count events, count adjustments and Participant Details Sheet;
   - keeps the registration files an organiser used and builds the same report on every laptop. A copy is kept
     in this browser (IndexedDB); skipping the download when that copy is current needs an an_load that takes
     p_have (returns {cached:true} for those files), which the database does not have yet;
   - leaves uploads to organisers (managers use every other feature) and logs uploads, setting changes and downloads. */
const AN_KEYS={ // localStorage key -> shared key, label for the log
 r27_master_general:['set:master_general','Normal Events Master Sheet'],
 r27_master_premium:['set:master_premium','Premium Events Master Sheet'],
 r27_master_esports:['set:master_esports','Esports Master Sheet'],
 r27_cancelled_events:['set:cancelled_events','Cancelled events'],
 r27_team_count_events:['set:team_count_events','Team-count events'],
 r27_event_merges:['set:event_merges','Merged events'],
 r27_count_adjustments:['set:count_adjustments','Count adjustments'],
 r27_college_map:['file:college_map','Participant Details Sheet'],
};
const AN_FILES={internalFileInput:['file:internal','Internal registrations file'],externalFileInput:['file:external','External registrations file']};
const anEl=id=>document.getElementById(id);
let anSince=null,anAuto=false,anLive=false;
const anFileAt={},anFileBy={},anQ={};let anQT=0;

/* ---- every write the app makes to its saved items goes to the shared store too (hooks set once per page) ---- */
if(!Storage.prototype.__rrAn){
 const set=Storage.prototype.setItem,del=Storage.prototype.removeItem;
 Storage.prototype.__rrAn={set,del,on:null};
 Storage.prototype.setItem=function(k,v){set.call(this,k,v);const h=Storage.prototype.__rrAn.on;if(h&&this===localStorage)h(k,String(v))};
 Storage.prototype.removeItem=function(k){del.call(this,k);const h=Storage.prototype.__rrAn.on;if(h&&this===localStorage)h(k,null)};
 // downloads go in the activity log
 const ac=HTMLAnchorElement.prototype.click;
 HTMLAnchorElement.prototype.click=function(){if(this.download&&RR_PAGE.id==='analytics')rrLog('download',this.download+' downloaded');return ac.call(this)};
}
const anRaw=Storage.prototype.__rrAn;
__S.cleanups.push(()=>{anRaw.on=null;anLive=false});
function anQueue(k,v){if(!AN_KEYS[k]||!anLive)return;anQ[k]=v;clearTimeout(anQT);anQT=setTimeout(anFlush,400)}
async function anFlush(){
 for(const k of Object.keys(anQ)){const v=anQ[k];delete anQ[k];const [ck,label]=AN_KEYS[k];
  try{await rpc('an_save',{p_token:TOKEN,p_k:ck,p_v:v,p_note:v===null?label+' cleared':(ck.startsWith('file:')||ck.startsWith('set:master')?label+' uploaded':label+' changed')});
   toast(label+' saved for everyone.')}
  catch(e){toast('Not saved for everyone: '+e.message,6000)}}
}

/* ---- this browser's copy of the shared registration files (so they are downloaded only when they change) ---- */
const anDB=()=>new Promise(res=>{try{const r=indexedDB.open('rr_analytics',1);r.onupgradeneeded=()=>r.result.createObjectStore('files');r.onsuccess=()=>res(r.result);r.onerror=()=>res(null)}catch(e){res(null)}});
async function anCacheGet(k){const db=await anDB();if(!db)return null;return new Promise(res=>{try{const q=db.transaction('files').objectStore('files').get(k);q.onsuccess=()=>res(q.result||null);q.onerror=()=>res(null)}catch(e){res(null)}})}
async function anCachePut(k,v){const db=await anDB();if(!db)return;try{db.transaction('files','readwrite').objectStore('files').put(v,k)}catch(e){}}

/* ---- registration files: kept as the organiser uploaded them ---- */
function anB64(file){return new Promise((res,rej)=>{const r=new FileReader();r.onerror=()=>rej(new Error('Could not read '+file.name));
 r.onload=()=>{const s=String(r.result);res(s.slice(s.indexOf(',')+1))};r.readAsDataURL(file)})}
function anFileOf(v){const bin=atob(v.b64),u=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)u[i]=bin.charCodeAt(i);
 return new File([u],v.name,{type:v.type||'',lastModified:v.lastModified||Date.now()})}
// show a shared file in an input until someone picks a file of their own
function anUseShared(id,file){const inp=anEl(id);if(!inp)return;Object.defineProperty(inp,'files',{configurable:true,get:()=>[file]});inp._rrShared=file}
function anClearShared(inp){if(inp._rrShared){delete inp.files;inp._rrShared=null}}
async function anUploadFiles(){
 for(const [id,[ck,label]] of Object.entries(AN_FILES)){const inp=anEl(id);const f=inp&&inp.files&&inp.files[0];
  if(!f||inp._rrShared)continue; // nothing new picked: the shared file stays
  try{if(f.size>14e6)throw new Error(f.name+' is over 14 MB.');
   const v={name:f.name,type:f.type,size:f.size,lastModified:f.lastModified,b64:await anB64(f)};
   const at=await rpc('an_save',{p_token:TOKEN,p_k:ck,p_v:v,p_note:`${label} uploaded: ${f.name} (${Math.round(f.size/1024)} KB)`});
   anFileAt[ck]=at;anFileBy[ck]=actor();anCachePut(ck,{at,v});anUseShared(id,f)}
  catch(e){toast(label+' not saved for everyone: '+e.message,7000)}}
 anStatus();
}
function anStatus(){
 const box=anEl('rrShared');if(!box)return;
 const line=(ck,label)=>anFileAt[ck]?`${label}: uploaded by <b>${esc(anFileBy[ck]||'')}</b>, ${esc(fmt(anFileAt[ck]))}`:`${label}: none uploaded yet`;
 box.innerHTML=[line('file:internal','Internal'),line('file:external','External'),line('file:college_map','Participant Details')].join('<br>')
  +(isOrg()?'<br>Files you upload here are kept for every organiser and manager. Pick only the file you want to replace; the others stay.':'<br>Only organisers upload files. The report is built from their latest upload.');
}

/* ---- notice when someone else saves something ---- */
function anNotice(by,what){anEl('rrBarT').textContent=`${by||'Someone'} updated ${what}. Reload to use it.`;anEl('rrBar').hidden=false}
async function anPoll(){
 try{const r=await rpc('an_load',{p_token:TOKEN,p_since:anSince});anSince=r.now;
  for(const it of r.items){
   const lk=Object.keys(AN_KEYS).find(k=>AN_KEYS[k][0]===it.k);
   if(lk&&!it.cached){const want=typeof it.v==='string'?it.v:JSON.stringify(it.v);if(want!==localStorage.getItem(lk)&&!(lk in anQ))anNotice(it.by,AN_KEYS[lk][1]);continue}
   const f=Object.values(AN_FILES).find(x=>x[0]===it.k);
   if(f&&(!anFileAt[it.k]||it.at>anFileAt[it.k]))anNotice(it.by,f[1].toLowerCase())}
  for(const lk of Object.keys(AN_KEYS))if(localStorage.getItem(lk)!==null&&!r.keys.includes(AN_KEYS[lk][0])&&!(lk in anQ))anNotice('Someone','the saved '+AN_KEYS[lk][1].toLowerCase()+' (removed)');
 }catch(e){}
}

/* ---- start: shared data first, then the app ---- */
async function anSync(){
 // ask with the times of the files this browser already has, so unchanged files are not sent again
 const have={};const cached={};
 for(const ck of ['file:internal','file:external']){const c=await anCacheGet(ck);if(c&&c.at){cached[ck]=c;have[ck]=c.at}}
 const r=await rpc('an_load',{p_token:TOKEN,p_since:null});anSince=r.now;
 const C={};for(const it of r.items){if(it.cached&&cached[it.k])it.v=cached[it.k].v;C[it.k]=it}
 if(!r.keys.length&&isOrg()){ // first use: this browser's saved data becomes the shared copy
  for(const [lk,[ck,label]] of Object.entries(AN_KEYS)){const v=localStorage.getItem(lk);if(v===null)continue;
   await rpc('an_save',{p_token:TOKEN,p_k:ck,p_v:v,p_note:label+' copied from this browser (first use)'}).then(at=>{C[ck]={k:ck,at,by:actor()}}).catch(e=>toast(label+': '+e.message,6000))}
 }else{ // the shared copy wins
  for(const [lk,[ck]] of Object.entries(AN_KEYS)){const it=C[ck];const want=it?(typeof it.v==='string'?it.v:JSON.stringify(it.v)):null;
   if(want!==localStorage.getItem(lk)){if(want===null)anRaw.del.call(localStorage,lk);else anRaw.set.call(localStorage,lk,want)}}
 }
 for(const [ck,it] of Object.entries(C))if(ck.startsWith('file:')){anFileAt[ck]=it.at;anFileBy[ck]=it.by;if(!it.cached&&it.v&&it.v.b64)anCachePut(ck,{at:it.at,v:it.v})}
 return C;
}
function runApp(){
/*@@APP@@*/
}
async function anStart(){
 const [C]=await Promise.all([anSync(),loadLib('xlsx'),loadLib('exceljs')]);
 if(__S.dead)return;
 if(window.XLSX&&XLSX.writeFile&&!XLSX.writeFile.__rr){const wf=XLSX.writeFile;XLSX.writeFile=function(wb,name,o){if(RR_PAGE.id==='analytics')rrLog('download',name+' downloaded');return wf.call(this,wb,name,o)};XLSX.writeFile.__rr=1}
 runApp();__S.ready();
 anRaw.on=anQueue;anLive=true;
 anRoleUI();anStatus();
 anEl('anLoad').hidden=true;setConn('on','Database live');
 // the page in the address, if any (e.g. #dashboard)
 const pg=location.hash.slice(1).split('?')[0];const nb=pg&&document.querySelector(`#nav .nav-item[data-page="${pg}"]`);if(nb)nb.click();
 // build the report from the shared registration files
 let have=false;
 for(const [id,[ck]] of Object.entries(AN_FILES))if(C[ck]&&C[ck].v&&C[ck].v.b64){anUseShared(id,anFileOf(C[ck].v));have=true}
 if(have&&anEl('generateReportBtn')){anAuto=true;anEl('generateReportBtn').click();anAuto=false}
 setInterval(anPoll,30000);
}
function anRoleUI(){
 document.body.classList.toggle('rr-mgr',!isOrg());
 __S.cleanups.push(()=>document.body.classList.remove('rr-mgr'));
 for(const id of ['generalMasterReplaceBtn','premiumMasterReplaceBtn','esportsMasterReplaceBtn','generateReportBtn','legacyDataNotice'])if(anEl(id))anEl(id).classList.add('rr-orgonly');
 document.querySelectorAll('#anRoot .upload-box').forEach(b=>b.classList.add('rr-orgonly'));
 const gb=anEl('generateReportBtn');
 if(gb&&!anEl('rrShared')){const p=document.createElement('p');p.className='hint rrshared';p.id='rrShared';gb.parentElement.insertBefore(p,gb)}
}

// the header tabs show which page is open
for(const a of $$('#nav .nav-item'))a.addEventListener('click',()=>{for(const x of $$('#nav .nav-item'))x.classList.toggle('on',x===a)});
// a file picked by hand replaces the shared one in that box only
for(const id of [...Object.keys(AN_FILES),'collegeMapInput'])if(anEl(id))anEl(id).addEventListener('change',e=>anClearShared(e.target),true);
// organiser's Generate Report: once the app says the files were processed, keep the new ones for everyone
if(anEl('generateReportBtn'))anEl('generateReportBtn').addEventListener('click',()=>{
 if(anAuto||!isOrg())return;
 const area=anEl('bannerArea');if(!area)return;
 const mo=new MutationObserver(()=>{const t=area.textContent;
  if(/Files processed successfully/.test(t)){mo.disconnect();anUploadFiles()}
  else if(area.querySelector('.banner-error')){mo.disconnect()}});
 mo.observe(area,{childList:true,subtree:true});setTimeout(()=>mo.disconnect(),120000);__S.cleanups.push(()=>mo.disconnect());
},true);
// "Reload now": open Analytics again from the shared copy
anEl('rrBarGo').addEventListener('click',()=>{CUR=null;shellRoute()});anEl('rrBarX').addEventListener('click',()=>{anEl('rrBar').hidden=true});
function onSignedOut(msg){go(signInUrl(msg))}

boot({ready:()=>anStart().catch(e=>{anEl('anLoadT').textContent='Could not load R&R Analytics: '+e.message+' Reload the page to try again.'})});
