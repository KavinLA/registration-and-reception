/* ===== one page, every portal: the shell mounts one portal at a time =====
   The address is '#view' inside the portal on screen; '#portal:view' (e.g. '#od:setup', '#tg:', '#hub:sign-in')
   switches portal. The portal on screen is remembered for this tab, so a reload comes back to it.
   Each portal's code runs inside MOUNT[id](S). Its timers, window / document listeners, live channels and
   database calls go through S, so leaving the portal stops all of them; nothing of it keeps running. */
const MOUNT={};
const P_IDS=Object.keys(PORTALS);
const HUB_VIEWS=['sign-in','home','my-code'];
let CUR=null,SC=null;

function makeScope(){
 const S={dead:false,timers:new Set(),ivs:new Set(),ls:[],chans:[],dcl:[],cleanups:[]};
 const never=()=>new Promise(()=>{});
 S.setTimeout=(f,ms,...a)=>{if(S.dead)return 0;const id=window.setTimeout(()=>{S.timers.delete(id);if(!S.dead)f(...a)},ms);S.timers.add(id);return id};
 S.setInterval=(f,ms,...a)=>{if(S.dead)return 0;const id=window.setInterval(()=>{if(!S.dead)f(...a)},ms);S.ivs.add(id);return id};
 S.on=(t,f,o)=>{window.addEventListener(t,f,o);S.ls.push([window,t,f,o])};
 S.don=(t,f,o)=>{if(t==='DOMContentLoaded'){S.dcl.push(f);return}document.addEventListener(t,f,o);S.ls.push([document,t,f,o])};
 S.channel=n=>{const c=sb.channel(n);S.chans.push(c);return c};
 // a call that finishes after the portal was left is dropped: its result never reaches the next portal's screen
 S.rpc=(fn,a)=>S.dead?never():rpc(fn,a).then(r=>S.dead?never():r,e=>S.dead?never():Promise.reject(e));
 S.sleep=ms=>new Promise(r=>S.setTimeout(r,ms));
 S.boot=o=>boot({anon:o.anon&&(()=>S.dead?true:o.anon()),ready:async()=>{if(!S.dead)return o.ready()}});
 S.ready=()=>{const l=S.dcl.splice(0);for(const f of l)f()};
 return S;
}
function unmount(){
 const S=SC;if(!S)return;S.dead=true;SC=null;
 for(const id of S.timers)clearTimeout(id);for(const id of S.ivs)clearInterval(id);
 for(const [t,ty,f,o] of S.ls)t.removeEventListener(ty,f,o);
 for(const c of S.chans){try{sb.removeChannel(c)}catch(e){}}
 for(const f of S.cleanups){try{f()}catch(e){}}
 flushLog();
 if(modalOn){mLocked=false;closeModal()}modalHook=null;RR_HOOK={};
 dbBanner('');
}
function portalOf(h){
 const m=h.match(/^([a-z]+):(.*)$/);if(m&&PORTALS[m[1]])return {p:m[1],rest:m[2]};
 const v=h.split('?')[0];
 if(HUB_VIEWS.includes(v))return {p:'hub',rest:h};
 if(v==='od-lookup')return {p:'od',rest:h};
 if(CUR)return {p:CUR,rest:h};
 let s=null;try{s=sessionStorage.getItem('rr_portal')}catch(e){}
 return {p:PORTALS[s]?s:'hub',rest:h};
}
function openPortal(p,rest){
 const P=PORTALS[p];
 unmount();CUR=p;try{sessionStorage.setItem('rr_portal',p)}catch(e){}
 history.replaceState(null,'',location.pathname+location.search+(rest?'#'+rest:''));
 RR_PAGE={id:p,roles:P.roles};
 const b=document.body;b.dataset.page=p;b.dataset.quiet=P.quiet;b.dataset.small=P.small;
 document.title=P.title;
 $('#rrLab').innerHTML=P.label;$('#rrFootLab').innerHTML=P.label;$('#rrFootBig').textContent=P.big;
 $('#homeBtn').hidden=p==='hub';
 const fill=(el,id)=>{const t=document.getElementById(id);el.replaceChildren(t?t.content.cloneNode(true):'')};
 fill($('#nav'),'tn-'+p);fill($('#opx'),'tx-'+p);fill($('#rrBody'),'tb-'+p);
 setConn('','Connecting');window.scrollTo(0,0);
 SC=makeScope();
 dispatchEvent(new CustomEvent('rr-portal',{detail:p}));
 fitFoot();
 MOUNT[p](SC);
}
function shellRoute(){
 const h=location.hash.slice(1),{p,rest}=portalOf(h);
 if(p!==CUR)openPortal(p,rest);
 else if(rest!==h)history.replaceState(null,'',location.pathname+location.search+(rest?'#'+rest:'')); // '#od:setup' while in EXPO OD: the portal's own router sees '#setup'
}
addEventListener('hashchange',shellRoute);

// the big footer word: as wide as the page column, whatever the portal's word is
function fitFoot(){const w=$('#rfootWrap'),b=$('.rfoot .fbig');if(!w||!b)return;b.style.fontSize='100px';
 const avail=w.clientWidth-parseFloat(getComputedStyle(w).paddingLeft)-parseFloat(getComputedStyle(w).paddingRight);
 const need=b.getBoundingClientRect().width;if(avail>0&&need>0)b.style.fontSize=Math.min(240,Math.max(36,99*avail/need)).toFixed(1)+"px"}
addEventListener('resize',()=>{clearTimeout(fitFoot.t);fitFoot.t=setTimeout(fitFoot,120)});
if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fitFoot);
