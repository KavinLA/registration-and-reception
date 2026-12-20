/* ===== R&R Analytics joined to the R&R portal =====
   The app itself (above this block in analytics/index.html) is unchanged: it still parses, joins and counts in the
   browser and keeps its saved data in localStorage under the r27_* keys. This block:
   - lets in only organisers and managers (shared sign-in, same session as every other portal);
   - keeps those saved items in Supabase (an_save / an_load), so every signed-in laptop sees the same master sheets,
     cancelled / merged / team-count events, count adjustments and Participant Details Sheet;
   - keeps the registration files an organiser used for the last report, and builds the same report from them
     when anyone opens the page;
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
let anReady=false,anApplying=false,anSince=null,anAuto=false;
const anFileAt={},anFileBy={};

/* ---- every write the app makes to its saved data goes to the shared store too ---- */
const anSet=Storage.prototype.setItem,anDel=Storage.prototype.removeItem;
const anQ={};let anQT=0;
Storage.prototype.setItem=function(k,v){anSet.call(this,k,v);if(this===localStorage&&AN_KEYS[k]&&anReady&&!anApplying)anQueue(k,String(v))};
Storage.prototype.removeItem=function(k){anDel.call(this,k);if(this===localStorage&&AN_KEYS[k]&&anReady&&!anApplying)anQueue(k,null)};
function anQueue(k,v){anQ[k]=v;clearTimeout(anQT);anQT=setTimeout(anFlush,400)}
async function anFlush(){
 for(const k of Object.keys(anQ)){const v=anQ[k];delete anQ[k];const [ck,label]=AN_KEYS[k];
  try{await rpc('an_save',{p_token:TOKEN,p_k:ck,p_v:v,p_note:v===null?label+' cleared':(ck.startsWith('file:')||ck.startsWith('set:master')?label+' uploaded':label+' changed')});
   toast(label+' saved for everyone.')}
  catch(e){toast('Not saved for everyone: '+e.message,6000)}}
}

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
   anFileAt[ck]=at;anFileBy[ck]=actor();anUseShared(id,f)}
  catch(e){toast(label+' not saved for everyone: '+e.message,7000)}}
 anStatus();
}
function anStatus(){
 const box=anEl('rrShared');if(!box)return;
 const line=(ck,label)=>anFileAt[ck]?`${label}: uploaded by <b>${esc(anFileBy[ck]||'')}</b>, ${esc(fmt(anFileAt[ck]))}`:`${label}: none uploaded yet`;
 box.innerHTML=[line('file:internal','Internal'),line('file:external','External'),line('file:college_map','Participant Details')].join('<br>')
  +(isOrg()?'<br>Files you upload here are kept for every organiser and manager. Pick only the file you want to replace; the others stay.':'<br>Only organisers upload files. The report below is built from their latest upload.');
}

/* ---- notice when someone else saves something ---- */
function anNotice(by,what){anEl('rrBarT').textContent=`${by||'Someone'} updated ${what}. Reload to use it.`;anEl('rrBar').hidden=false}
async function anPoll(){
 try{const r=await rpc('an_load',{p_token:TOKEN,p_since:anSince});anSince=r.now;
  for(const it of r.items){
   const lk=Object.keys(AN_KEYS).find(k=>AN_KEYS[k][0]===it.k);
   if(lk){const want=typeof it.v==='string'?it.v:JSON.stringify(it.v);if(want!==localStorage.getItem(lk)&&!(lk in anQ))anNotice(it.by,AN_KEYS[lk][1]);continue}
   const f=Object.values(AN_FILES).find(x=>x[0]===it.k);
   if(f&&(!anFileAt[it.k]||it.at>anFileAt[it.k]))anNotice(it.by,f[1].toLowerCase())}
  for(const lk of Object.keys(AN_KEYS))if(localStorage.getItem(lk)!==null&&!r.keys.includes(AN_KEYS[lk][0])&&!(lk in anQ))anNotice('Someone','the saved '+AN_KEYS[lk][1].toLowerCase()+' (removed)');
 }catch(e){}
}

/* ---- start ---- */
function anReload(){if(window.__rrReload)return window.__rrReload();location.reload()}
async function anStart(){
 anEl('rrGateT').textContent='Loading shared data…';
 const r=await rpc('an_load',{p_token:TOKEN,p_since:null});anSince=r.now;
 const C={};for(const it of r.items)C[it.k]=it;
 if(!r.keys.length&&isOrg()){ // first use: this browser's saved data becomes the shared copy
  for(const [lk,[ck,label]] of Object.entries(AN_KEYS)){const v=localStorage.getItem(lk);if(v===null)continue;
   await rpc('an_save',{p_token:TOKEN,p_k:ck,p_v:v,p_note:label+' copied from this browser (first use)'}).then(at=>{C[ck]={k:ck,at,by:actor()}}).catch(e=>toast(label+': '+e.message,6000))}
 }else{ // the shared copy wins: bring this browser in line with it, then start the app again on it
  let changed=false;anApplying=true;
  for(const [lk,[ck]] of Object.entries(AN_KEYS)){const it=C[ck];const want=it?(typeof it.v==='string'?it.v:JSON.stringify(it.v)):null;
   if(want!==localStorage.getItem(lk)){changed=true;if(want===null)anDel.call(localStorage,lk);else anSet.call(localStorage,lk,want)}}
  anApplying=false;
  if(changed&&!sessionStorage.getItem('rr_an_synced')){sessionStorage.setItem('rr_an_synced','1');anEl('rrGateT').textContent='Loading shared data…';anReload();return}
 }
 sessionStorage.removeItem('rr_an_synced');
 for(const [ck,it] of Object.entries(C))if(ck.startsWith('file:')){anFileAt[ck]=it.at;anFileBy[ck]=it.by}
 anRoleUI();anStatus();anReady=true;
 anEl('rrGate').hidden=true;
 // build the report from the shared registration files
 let have=false;
 for(const [id,[ck]] of Object.entries(AN_FILES))if(C[ck]&&C[ck].v&&C[ck].v.b64){anUseShared(id,anFileOf(C[ck].v));have=true}
 if(have&&anEl('generateReportBtn')){anAuto=true;anEl('generateReportBtn').click();anAuto=false}
 setInterval(anPoll,30000);
}
function anRoleUI(){
 document.body.classList.toggle('rr-mgr',!isOrg());
 for(const id of ['generalMasterReplaceBtn','premiumMasterReplaceBtn','esportsMasterReplaceBtn','generateReportBtn','legacyDataNotice'])if(anEl(id))anEl(id).classList.add('rr-orgonly');
 document.querySelectorAll('.upload-box').forEach(b=>b.classList.add('rr-orgonly'));
 const gb=anEl('generateReportBtn');
 if(gb&&!anEl('rrShared')){const p=document.createElement('p');p.className='hint rrshared';p.id='rrShared';gb.parentElement.insertBefore(p,gb)}
}

// move Home / role / sign out into the app's own top bar
{const t=document.querySelector('.topbar-right'),x=anEl('rrTop');if(t&&x)t.insertBefore(x,t.firstChild)}
// a file picked by hand replaces the shared one in that box only
for(const id of [...Object.keys(AN_FILES),'collegeMapInput'])if(anEl(id))anEl(id).addEventListener('change',e=>anClearShared(e.target),true);
// organiser's Generate Report: once the app says the files were processed, keep the new ones for everyone
if(anEl('generateReportBtn'))anEl('generateReportBtn').addEventListener('click',()=>{
 if(anAuto||!isOrg())return;
 const area=anEl('bannerArea');if(!area)return;
 const mo=new MutationObserver(()=>{const t=area.textContent;
  if(/Files processed successfully/.test(t)){mo.disconnect();anUploadFiles()}
  else if(area.querySelector('.banner-error')){mo.disconnect()}});
 mo.observe(area,{childList:true,subtree:true});setTimeout(()=>mo.disconnect(),120000);
},true);
// downloads go in the activity log
{const ac=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download&&anReady)rrLog('download',this.download+' downloaded');return ac.call(this)}}
if(window.XLSX&&XLSX.writeFile){const wf=XLSX.writeFile;XLSX.writeFile=function(wb,name,o){if(anReady)rrLog('download',name+' downloaded');return wf.call(this,wb,name,o)}}
anEl('rrBarGo').addEventListener('click',anReload);anEl('rrBarX').addEventListener('click',()=>{anEl('rrBar').hidden=true});
function onSignedOut(msg){go(signInUrl(msg))}

boot({ready:()=>anStart().catch(e=>{anEl('rrGateT').textContent='Could not load the shared data: '+e.message+' Reload the page to try again.'})});
