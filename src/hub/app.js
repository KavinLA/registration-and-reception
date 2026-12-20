/* ===== hub: sign-in, portal tiles, change my code ===== */
const TILES=[
 {id:'analytics',href:'analytics/',name:'R&R Analytics',desc:'Registrations per event, paid counts, revenue with and without GST, and the daily report.',roles:['organiser','manager'],
  icon:'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M8 40V22M18 40V10M28 40V26M38 40V16"/><path d="M4 40h40"/></svg>'},
 {id:'od',href:'od/',name:'EXPO OD',desc:'Scan event POCs and club volunteers, issue ODs, registers and exports.',roles:['organiser','manager','coordinator'],
  icon:'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"><rect x="6" y="10" width="36" height="28" rx="4"/><path d="M13 18v12M18 18v12M23 18v12M29 18v12M34 18v12"/></svg>'},
 {id:'tg',href:'thanksgiving/',name:'Thanksgiving',desc:'Meal verification: scan VIT IDs, see VEG / NON-VEG, one serving per person per meal.',roles:['organiser','manager','coordinator'],
  icon:'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M6 28h36a18 18 0 0 1-36 0z"/><path d="M24 10v6M16 13l2 5M32 13l-2 5"/></svg>'},
 {id:'admin',href:'admin/',name:'Admin',desc:'People and codes; the full activity log with filters and Excel download.',roles:['organiser'],
  icon:'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><circle cx="17" cy="30" r="9"/><path d="M23 24l17-17M33 14l5 5M29 18l4 4"/></svg>'}];
const VIEWS=['sign-in','home','my-code'];
let view='sign-in';
function hashParts(){const [h,q]=location.hash.slice(1).split('?');return{h,p:new URLSearchParams(q||'')}}
function applyNav(){const inn=!!TOKEN;for(const a of $$('#nav a'))a.hidden=a.hasAttribute('data-any')?false:a.hasAttribute('data-out')?inn:!inn||(a.hasAttribute('data-staff')&&!isStaff())}
function route(){
 const {h,p}=hashParts();
 if(h==='od-lookup'){go('od/#od-lookup');return}
 let v=VIEWS.includes(h)?h:(TOKEN?'home':'sign-in');
 if(!TOKEN)v='sign-in';else if(v==='sign-in')v='home';
 if(v==='my-code'&&!isStaff())v='home';
 view=v;for(const x of VIEWS)$('#v-'+x).classList.toggle('on',x===v);for(const a of $$('#nav a'))a.classList.toggle('on',a.dataset.v===v);
 applyNav();
 if(v==='sign-in'){$('#siWhy').textContent=p.get('why')||(p.get('next')?'Sign in to open '+(PORTAL_NAME[p.get('next')]||'that portal')+'.':'');setTimeout(()=>$('#siPass').focus(),30)}
 if(v==='home')drawHome(p.get('denied'));
 if(v==='my-code')$('#mcNote').textContent=isOrg()?'Organisers can also change any code in Admin.':'Organisers can see your current code in Admin and can change it for you if you forget it.';
}
addEventListener('hashchange',route);
function drawHome(denied){
 $('#hoWho').textContent=`Signed in as ${ME.name} (${ROLE_NAME[ME.role]}).`+(isCoord()?' You will be asked for your name when you open a portal.':'');
 $('#hoDenied').textContent=denied?`Your code does not open ${PORTAL_NAME[denied]||'that portal'}.`:'';
 const mine=TILES.filter(t=>t.roles.includes(ME.role));
 H('#hoTiles',mine.map((t,i)=>`<a class="ptile" data-tile="${t.id}" href="${t.href}" style="--c:var(--tc${i%4})"><span class="pic" aria-hidden="true">${t.icon}</span><h3>${esc(t.name)}</h3><p>${esc(t.desc)}</p><span class="pgo">Open</span></a>`).join(''));
}
async function signIn(){
 const c=$('#siPass').value;if(!c){$('#siErr').textContent='Enter your code.';return}
 $('#siGo').disabled=true;$('#siErr').textContent='';
 try{const r=await rpc('rr_login',{p_code:c});if(r.error){$('#siErr').textContent=r.error;return}
  TOKEN=r.token;ls.set('rr_token',TOKEN);ME={role:r.role,name:r.name};$('#siPass').value='';showMe();setConn('on','Signed in');
  const nx=hashParts().p.get('next'),t=TILES.find(x=>x.id===nx);
  if(t&&t.roles.includes(ME.role)){go(t.href);return}
  location.hash='home';route();
 }catch(e){$('#siErr').textContent=e.message}finally{$('#siGo').disabled=false}
}
$('#siGo').addEventListener('click',signIn);$('#siPass').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();signIn()}});
$('#mcGo').addEventListener('click',async()=>{
 const o=$('#mcOld').value,n=$('#mcNew').value,n2=$('#mcNew2').value,m=$('#mcMsg');
 if(!o||!n){m.textContent='Fill in your current code and the new one.';return}
 if(n.length<(isOrg()?8:6)){m.textContent=`The new code needs at least ${isOrg()?8:6} characters.`;return}
 if(n!==n2){m.textContent='The two new codes are not the same.';return}
 $('#mcGo').disabled=true;
 try{const r=await rpc('rr_my_code',{p_token:TOKEN,p_old:o,p_new:n});if(r&&r.error){m.textContent=r.error;return}
  for(const x of ['#mcOld','#mcNew','#mcNew2'])$(x).value='';m.textContent='Code changed. Use the new code from now on; other laptops signed in with your old code are signed out.'}
 catch(e){m.textContent='Could not change it: '+e.message}finally{$('#mcGo').disabled=false}
});
function onSignedOut(msg){showMe();location.hash='sign-in';route();if(msg)$('#siErr').textContent=msg}
boot({anon:()=>{setConn('warn','Not signed in');route();return true},ready:()=>{setConn('on','Signed in');route()}}).catch(e=>{setConn('off','Error');dbBanner('Could not start: '+(e&&e.message||e))});
