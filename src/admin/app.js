/* ===== Admin (organisers only): people and codes, full activity log ===== */
const VIEWS=['people','log'];
let view='people',PEOPLE=[],LOGV=null;
function route(){const h=location.hash.slice(1).split('?')[0];view=VIEWS.includes(h)?h:'people';
 for(const v of VIEWS)$('#v-'+v).classList.toggle('on',v===view);for(const a of $$('#nav a'))a.classList.toggle('on',a.dataset.v===view);
 if(view==='people')loadPeople();if(view==='log'){if(!LOGV)LOGV=logViewer($('#lgBox'),{},{full:true});LOGV.load()}}
addEventListener('hashchange',route);
async function loadPeople(){try{PEOPLE=await rpc('rr_people',{p_token:TOKEN});drawPeople();setConn('on','Database live')}catch(e){$('#ppMsg').textContent='Could not load: '+e.message}}
const shown=new Set();
function drawPeople(){
 H('#ppTbl tbody',PEOPLE.map(p=>{const code=p.role==='organiser'?(p.hasCode?'<span class="mute">set (hidden)</span>':'<span class="chip bad">no code</span>'):p.code?(shown.has(p.id)?`<b class="mono">${esc(p.code)}</b> <button class="sm ghost" data-hide="${p.id}">Hide</button>`:`<span class="mono">••••••</span> <button class="sm ghost" data-show="${p.id}">Show</button>`):'<span class="chip bad">no code</span>';
  return `<tr><td><b>${esc(p.name)}</b>${p.me?' <span class="chip ok">you</span>':''}</td><td>${esc(ROLE_NAME[p.role])}</td><td>${code}</td><td>${p.active?'<span class="chip ok">On</span>':'<span class="chip bad">Switched off</span>'}</td><td class="small">${p.codeSetAt?esc(fmt(p.codeSetAt))+'<div class="mute">by '+esc(p.codeSetBy||'')+'</div>':'—'}</td><td class="mono">${p.sessions}</td><td><button class="sm ghost" data-edit="${p.id}">Change</button></td></tr>`}).join(''));
}
$('#ppTbl').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;
 if(b.dataset.show){shown.add(+b.dataset.show);drawPeople();const p=PEOPLE.find(x=>x.id===+b.dataset.show);rrLog('code viewed',`Viewed the code of ${p.name}`)}
 else if(b.dataset.hide){shown.delete(+b.dataset.hide);drawPeople()}
 else if(b.dataset.edit)editPerson(PEOPLE.find(x=>x.id===+b.dataset.edit))});
$('#ppAdd').addEventListener('click',()=>editPerson(null));
function genCode(){const w='abcdefghjkmnpqrstuvwxyz23456789';let s='';const a=new Uint32Array(8);crypto.getRandomValues(a);for(const x of a)s+=w[x%w.length];return s.slice(0,4)+'-'+s.slice(4)}
function editPerson(p){
 const me=p&&p.me;
 openModal({title:p?'Change '+p.name:'Add a person',cls:'neu',
  body:`<label for="peName">Name</label><input id="peName" maxlength="60" value="${esc(p?p.name:'')}" data-autofocus>
  <label for="peRole">Role</label><select id="peRole" ${me?'disabled':''}>${['organiser','manager','coordinator'].map(r=>`<option value="${r}" ${(p?p.role:'manager')===r?'selected':''}>${ROLE_NAME[r]}${r==='coordinator'?' (shared code)':''}</option>`).join('')}</select>
  <label for="peCode">${p&&p.hasCode?'New code (leave empty to keep the current one)':'Code'}</label>
  <div style="display:flex;gap:8px"><input id="peCode" class="mono" autocomplete="off" style="text-transform:none"><button class="ghost sm" id="peGen" type="button">Suggest</button></div>
  <p class="small mute" id="peHint"></p>
  <label style="display:flex;gap:8px;align-items:center;text-transform:none;letter-spacing:0"><input type="checkbox" id="peOn" ${!p||p.active?'checked':''} ${me?'disabled':''}>Code switched on (can sign in)</label>
  <p class="ferr" id="peErr"></p>`,
  buttons:[{label:'Cancel',onClick:closeModal},{label:'Save',cls:'pri',onClick:async btn=>{
   const d={name:nrm($('#peName').value),role:$('#peRole').value,code:$('#peCode').value,active:$('#peOn').checked};if(p)d.id=p.id;
   const min=d.role==='organiser'?8:6;
   if(!d.name)return $('#peErr').textContent='Enter a name.';
   if(d.code&&d.code.length<min)return $('#peErr').textContent=`Codes need at least ${min} characters.`;
   if(p&&p.role!==d.role&&!d.code)return $('#peErr').textContent='Changing the role needs a new code too.';
   btn.disabled=true;
   try{const r=await rpc('rr_person_save',{p_token:TOKEN,p:d});closeModal();toast(p?(r.changes&&r.changes.length?'Saved: '+r.changes.join('; '):'Nothing changed'):'Added '+d.name);loadPeople()}
   catch(e){btn.disabled=false;$('#peErr').textContent=e.message}}}]});
 const hint=()=>{const r=$('#peRole').value;$('#peHint').textContent=r==='organiser'?'At least 8 characters. Organiser codes are not shown again after saving: tell the person now.':'At least 6 characters. Managers can change their own code; you will still see it here.'};
 $('#peRole').addEventListener('change',hint);hint();$('#peGen').onclick=()=>{$('#peCode').value=genCode()};
}
boot({ready:()=>{setConn('on','Signed in');route()}}).catch(e=>{setConn('off','Error');dbBanner('Could not start: '+(e&&e.message||e))});
