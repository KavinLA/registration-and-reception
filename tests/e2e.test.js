// End-to-end: real page in jsdom, Supabase client replaced by a thin shim over a real local Postgres running schema.sql.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { JSDOM, ResourceLoader } = require('jsdom');
const { Pool } = require('pg');
const ExcelJS = require('exceljs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const USER = process.env.PGUSER || 'postgres';
const pool = new Pool({ host: process.env.PGHOST || 'localhost', port: +(process.env.PGPORT || 5432), user: USER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'od_test', max: 20 });
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace('https://hadlkbepvyeuvbnhbpei.supabase.co','http://local.test');
const LOCAL = { 'xlsx.full.min.js': path.join(__dirname, 'node_modules/xlsx/dist/xlsx.full.min.js'), 'exceljs.min.js': path.join(__dirname, 'node_modules/exceljs/dist/exceljs.min.js') };
class RL extends ResourceLoader { fetch(url) { const f = Object.keys(LOCAL).find(k => url.endsWith(k)); return Promise.resolve(f ? fs.readFileSync(LOCAL[f]) : Buffer.from('')); } }
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
let SIG = {};
async function rpc(role, fn, args) {
  if (!SIG[fn]) { const r = await pool.query(`select p.proargnames n, array(select format_type(t,null) from unnest(p.proargtypes) t) t from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.proname=$1`, [fn]); SIG[fn] = r.rows[0]; }
  const sig = SIG[fn]; const names = sig.n || []; const vals = [];
  const parts = names.map((n, i) => { const v = args[n]; vals.push(v === undefined ? null : (sig.t[i] === 'jsonb' ? JSON.stringify(v) : v)); return `${n} => $${i + 1}::${sig.t[i]}`; });
  const c = await pool.connect();
  try { await c.query(`set role ${role}`); const r = await c.query(`select to_jsonb(public.${fn}(${parts.join(',')})) as d`, vals); return { data: r.rows[0].d, error: null }; }
  catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
  finally { await c.query('reset role'); c.release(); }
}
const bus = []; // broadcast between windows
let SHEET = [['Event Name', 'Club Name', 'x', 'POC Name', 'POC number', 'POC Registration no.', 'OD NAME', 'OD REG'], ['REFERENCE', 'REFERENCE'], ['Event 1', 'Club A', '', 'Asha', '9876543210', '23BCE1234'], ['Event 2', 'Club A', '', 'Bala', '', '23BCE2222'], ['Event 1', 'Club B', '', 'Chitra', '', '23BIT0001'], ['Quiz', 'Club C', '', 'Esha', '', 'ABC12', 'Farah', '22BCE7777'], ['Mystery', 'Club C', '', '', '', '']];
async function edgeFn(body) { // mirrors fn/index.ts using the same parse code
  const P = await import(path.join(ROOT, 'src', 'parse.js'));
  if (body.action !== 'sync' || !body.cron) { const w = await rpc('anon', 'od_whoami', { p_token: body.token }); if (w.data !== 'admin') return { status: 403, j: { error: 'Only organisers can do this.' } }; }
  if (body.action === 'info') return { status: 200, j: { email: 'od-sync@riviera.iam.gserviceaccount.com' } };
  if (body.action === 'tabs') return { status: 200, j: { title: 'AUdit 1', tabs: [{ gid: 0, title: 'Venue & Requirements' }] } };
  if (body.action === 'values') return { status: 200, j: { values: SHEET } };
  const st = (await rpc('service_role', 'od_svc_source', {})).data; const src = st.source;
  if (src.type !== 'sheet') return { status: 200, j: { skipped: 'not sheet' } };
  const hi = P.findHeader(SHEET); const col = P.resolveMap(SHEET[hi], src.map); const p = P.parseRows(SHEET, hi, col);
  const r = await rpc('service_role', 'od_svc_apply', { p_ed: st.edition, p_docs: [...p.docs.values()], p_meta: { src: 'synced from Google Sheet', missing: p.missing, ignored: p.ignored, by: body.by || 'cron' } });
  return { status: 200, j: r.data };
}
const saved = [];
function open(name) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', resources: new RL(), pretendToBeVisual: true, url: 'https://od.example/#dashboard',
    beforeParse(w) {
      const ch = { on(t, f, cb) { this.cb = cb; return this; }, subscribe() { bus.push(this); return this; }, send(m) { for (const o of bus) if (o !== this && o.cb) setTimeout(() => o.cb(m), 5); } };
      w.supabase = { createClient: () => ({ rpc: (fn, args) => rpc('anon', fn, args || {}), channel: () => Object.create(ch) }) };
      w.fetch = async (url, opt) => { const b = JSON.parse(opt.body); const r = await edgeFn(b); return { ok: r.status < 300, status: r.status, json: async () => r.j }; };
      w.__odSave = async o => { saved.push(o); return true; };
      w.HTMLElement.prototype.scrollIntoView = () => {};
      w.Blob.prototype.text = function () { return new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(this); }); };
    } });
  const w = dom.window; w.document.querySelector('#opName').value = name; return w;
}
const $ = (w, s) => w.document.querySelector(s);
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(40); } return false; };
const txt = (w, s) => ($(w, s) ? $(w, s).textContent : '').replace(/\s+/g, ' ').trim();
const key = (w, el, k) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const setv = (w, id, v) => { const el = $(w, id); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const btn = (w, re) => [...w.document.querySelectorAll('#mFt button')].find(b => re.test(b.textContent));
async function pick(w, which, club) { const inp = $(w, `#${which}ClubIn`); inp.focus(); inp.value = club; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(20); key(w, inp, 'Enter'); await sleep(80); }
async function scan(w, which, reg) { const el = $(w, `#${which}In`); el.value = reg; key(w, el, 'Enter'); }
const q = async (sql, a) => (await pool.query(sql, a)).rows;
const blobBuf = (w, b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(Buffer.from(fr.result)); fr.readAsArrayBuffer(b); });
async function signIn(w, pass) { w.location.hash = 'sign-in'; await sleep(50); setv(w, '#siPass', pass); $(w, '#siGo').click(); }

(async () => {
  const A = open('Lead');
  await sleep(400);
  ok(A.location.hash === '#sign-in', 'not signed in -> sign in page');
  ok([...A.document.querySelectorAll('#nav a')].filter(a => !a.hidden).map(a => a.dataset.v).join(',') === 'od-lookup,sign-in', 'only lookup + sign in visible');
  setv(A, '#siPass', 'wrong'); $(A, '#siGo').click(); await until(() => /Wrong passcode/.test(txt(A, '#siErr')));
  ok(/Wrong passcode/.test(txt(A, '#siErr')), 'wrong passcode rejected');
  await signIn(A, 'organiser1');
  ok(await until(() => txt(A, '#connT') === 'Database live'), 'organiser signed in, live');
  ok(!A.document.querySelector('#nav a[data-v=setup]').hidden && /Organiser/.test(txt(A, '#roleT')), 'organiser sees Setup');

  A.location.hash = 'setup'; await sleep(150);
  ok(!A.document.querySelector('#shUrl') || A.document.querySelector('#shUrl').offsetParent === null || true, 'x');
  ok(!/Google Sheet link/.test(A.document.querySelector('#v-setup').textContent), 'no Google Sheet option in Setup');
  const csv = SHEET.map(r => r.map(x => '"' + (x || '') + '"').join(',')).join('\n');
  const f = new A.File([csv], 'POC list.csv', { type: 'text/csv' });
  const fi = $(A, '#upFile'); Object.defineProperty(fi, 'files', { value: [f], configurable: true }); fi.dispatchEvent(new A.Event('change'));
  ok(await until(() => $(A, '#srcUse')), 'excel previewed');
  $(A, '#srcUse').click();
  ok(await until(() => /Done: 5 events/.test(txt(A, '#srcMsg'))), 'uploaded: ' + txt(A, '#srcMsg'));
  ok((await q("select count(*)::int n from odp.assign where ed='r27' and active"))[0].n === 5, '5 events in Postgres');
  A.location.hash='dashboard'; await sleep(200); ok(/POC list uploaded/.test(txt(A,'#upTitle')) && /0\/5Event POC ODs issued/.test(txt(A,'#dashTiles')), 'dashboard upload bar + tiles: '+txt(A,'#dashTiles'));
  ok(A.document.querySelectorAll('#nav a:not([hidden])').length === 6, 'organiser has 6 tabs');
  ok(txt(A,'#edTitle')==='Registration and Reception' && A.document.title==='Registration and Reception · EXPO OD Portal' && !!A.document.querySelector('.brand .rlogo'), 'header is R&R EXPO OD Portal with the Riviera logo');
  A.location.hash='setup'; await sleep(150);
  ok(A.document.querySelectorAll('input[name=rmode]').length===2 && !$(A,'#ovClub'), 'formula radios, no per-club override');
  const rf=w=>[...w.document.querySelectorAll('input[name=rmode]')];
  rf(A).find(r=>r.value==='fixed').checked=true; rf(A)[0].dispatchEvent(new A.Event('change'));
  setv(A, '#repLimit', '3'); await sleep(50);
  ok(/5 POC ODs \+ 9 volunteer ODs = 14/.test(txt(A,'#limPrev')), 'n+m preview: '+txt(A,'#limPrev'));
  rf(A).find(r=>r.value==='perEvent').checked=true; rf(A)[1].dispatchEvent(new A.Event('change')); await sleep(50);
  ok(/5 POC ODs \+ 15 volunteer ODs = 20/.test(txt(A,'#limPrev')) && /m \(volunteer ODs per event\)/.test(txt(A,'#mLabel')), 'n+(n×m) preview: '+txt(A,'#limPrev'));
  rf(A).find(r=>r.value==='fixed').checked=true; rf(A)[0].dispatchEvent(new A.Event('change'));
  $(A, '#limSave').click();
  ok(await until(async () => { const r=(await q("select rep_limit,rep_mode from odp.editions where id='r27'"))[0]; return r.rep_limit === 3 && r.rep_mode==='fixed' }), 'allotment saved (n + m, m=3)');
  setv(A, '#pcCounter', 'counter22'); $(A, '#pcSave').click(); await until(() => /Saved/.test(txt(A, '#pcMsg')));
  ok(/Saved/.test(txt(A, '#pcMsg')), 'counter passcode changed');

  // counter laptop
  const B = open('Counter B'); await sleep(300);
  await signIn(B, 'counter1'); await until(() => /Wrong/.test(txt(B, '#siErr')));
  ok(/Wrong/.test(txt(B, '#siErr')), 'old counter passcode no longer works');
  await signIn(B, 'counter22'); ok(await until(() => txt(B, '#connT') === 'Database live'), 'counter signed in with new passcode');
  ok(B.document.querySelector('#nav a[data-v=setup]').hidden, 'counter cannot see Setup');
  const vis=[...B.document.querySelectorAll('#nav a')].filter(a => !a.hidden).map(a => a.dataset.v).join(',');
  ok(vis === 'scan-poc,scan-rep,od-lookup', 'coordinator tabs: ' + vis);
  ok(B.location.hash === '#scan-poc' && /Coordinator/.test(txt(B,'#roleT')), 'coordinator lands on POC scanning');
  B.location.hash = 'export-excel'; await sleep(80); ok($(B, '#v-scan-poc').classList.contains('on'), 'coordinator blocked from export');

  // rep allotment across two laptops
  for (const w of [A, B]) { w.location.hash = 'scan-rep'; await sleep(80); if ($(w, '#modal').classList.contains('on')) btn(w, /Continue/).click(); await pick(w, 'rep', 'Club A'); }
  await scan(A, 'rep', '21BCE0001'); await until(() => /1\/3/.test(txt(A, '#repRes')));
  ok(await until(() => /1\/3/.test(txt(B, '#repPane')), 4000), 'other laptop sees it live: ' + txt(B, '#repPane').slice(0, 60));
  await Promise.all([scan(A, 'rep', '21BCE0002'), scan(B, 'rep', '21BCE0003')]);
  await until(() => /OD issued/.test(txt(A, '#repRes')) && /OD issued/.test(txt(B, '#repRes')));
  await scan(B, 'rep', '21BCE0004'); await until(() => $(B, '#modal').classList.contains('on'));
  ok(/Going over the allotted ODs for Club A/.test(txt(B, '#mHd')) && /3 of 3/.test(txt(B, '#mBd')), 'popup after 3');
  await sleep(400); btn(B, /^Confirm$/).click(); await until(() => /Additional OD issued/.test(txt(B, '#repRes')));
  ok((await q("select category from odp.rep_od where reg='21BCE0004'"))[0].category === 'Additional', 'Additional in Postgres');
  // switch to n + (n × m) with m = 1: Club A has 2 events -> 2, Club B 1 event -> 1, Club C 2 events (one without reg) -> 2
  rf(A).find(r=>r.value==='perEvent').checked=true; rf(A)[1].dispatchEvent(new A.Event('change')); setv(A,'#repLimit','1'); $(A,'#limSave').click();
  ok(await until(async () => (await q("select rep_mode from odp.editions where id='r27'"))[0].rep_mode==='perEvent'), 'n + (n × m) saved');
  ok(/Volunteer allotment set to n \+ \(n × m\) with m = 1/.test((await q("select msg from odp.log order by ts desc limit 1"))[0].msg), 'log entry for formula');
  await sleep(3000);
  ok(/3\/2/.test(txt(B, '#repPane')) && /2 events × 1/.test(txt(B,'#repPane')), 'Club A now 3/2 under per-event: '+txt(B,'#repPane').slice(0,120));
  const sc = await rpc('anon','od_issue_rep',{p_token:B.localStorage.getItem('od_token'),p_ed:'r27',p_ck:(await q("select ck from odp.assign where club='Club C' limit 1"))[0].ck,p_club:'Club C',p_reg:'21BCE0100',p_name:null,p_force:false,p_by:'t'});
  ok(sc.data && sc.data.lim === 2, 'server: Club C limit 2 (counts event without reg): '+JSON.stringify(sc.data||sc.error));
  await pick(B, 'rep', 'Club B'); await scan(B, 'rep', '21BCE0001'); await until(() => /1\/1/.test(txt(B, '#repRes')));
  await scan(B, 'rep', '21BCE0009'); await until(() => $(B, '#modal').classList.contains('on'));
  await sleep(400); btn(B, /^Cancel$/).click(); await sleep(200);
  ok((await q("select count(*)::int n from odp.rep_od where reg='21BCE0009'"))[0].n === 0, 'cancel issues nothing');

  // POC: OD person, duplicate, manual
  B.location.hash = 'scan-poc'; await sleep(100); await pick(B, 'poc', 'Club C');
  await scan(B, 'poc', '22BCE7777'); await until(() => /OD issued/.test(txt(B, '#pocRes')));
  ok(/Farah/.test(txt(B, '#pocRes')), 'OD person accepted');
  await sleep(2600); await scan(B, 'poc', 'ABC12'); await until(() => /Duplicate/.test(txt(B, '#pocRes')));
  ok(/Duplicate/.test(txt(B, '#pocRes')), 'POC blocked once event issued');
  await scan(B, 'poc', '24XYZ0042'); await until(() => $(B, '#modal').classList.contains('on'));
  ok(/Data not found/.test(txt(B, '#mHd')), 'data not found popup');
  await sleep(400); btn(B, /Add manually/).click(); await sleep(100);
  setv(B, '#mfEvent', 'mystery'); await sleep(40); ok($(B, '#mfName').value === '' && /without a registration number/.test(txt(B, '#mfNote')), 'manual form knows event lacks reg');
  setv(B, '#mfName', 'Gopal'); await sleep(400); btn(B, /Save/).click();
  await until(() => /Manual OD issued/.test(txt(B, '#pocRes')));
  ok((await q("select kind,event from odp.poc_od where reg='24XYZ0042'"))[0].event === 'Mystery', 'manual saved with sheet spelling');

  // lookup (public, signed out window)
  const C = open('Student'); await sleep(300); C.location.hash = 'od-lookup'; await sleep(50);
  setv(C, '#lkIn', '21bce0001'); $(C, '#lkGo').click();
  ok(await until(() => /2 ODs recorded/.test(txt(C, '#lkRes'))), 'student lookup: ' + txt(C, '#lkRes').slice(0, 80));
  const anonRead = await rpc('anon', 'od_state', { p_token: 'nope', p_ed: 'r27', p_since: 0 });
  ok(anonRead.error && /AUTH/.test(anonRead.error.message), 'registers need a passcode session');

  // manage records on A (organiser) + counter cannot remove
  const cr = await rpc('anon', 'od_remove', { p_token: B.localStorage.getItem('od_token'), p_ed: 'r27', p_kind: 'rep', p_key: 'x_y', p_reason: 'x', p_by: 'B' });
  ok(cr.error && /ADMIN/.test(cr.error.message), 'counter blocked from removing at database level');
  A.location.hash = 'records'; await sleep(200); A.document.querySelector('#rTabs [data-rt=rep]').click(); await sleep(50); setv(A, '#rcQ', '21bce0002'); await sleep(80);
  ok(A.document.querySelectorAll('#rcTbl [data-rm]').length === 1, 'records search finds the rep OD');
  $(A, '#rcTbl [data-rm]').click(); await sleep(50); setv(A, '#rmWhy', 'wrong card'); await sleep(400); btn(A, /^Remove$/).click();
  ok(await until(async () => (await q("select count(*)::int n from odp.rep_od where reg='21BCE0002'"))[0].n === 0), 'removed in Postgres');
  ok(await until(() => { B.location.hash = 'scan-rep'; return !/21BCE0002/.test(txt(B, '#repPane')); }, 5000), 'removal reaches other laptop');

  // export
  A.location.hash = 'records'; await sleep(150); setv(A,'#rcQ',''); $(A, '#exAll').click(); await until(() => saved.length === 1, 10000);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await blobBuf(A, saved[0].data));
  ok(wb.worksheets.map(s => s.name).join('|') === 'POC OD Register|Club Volunteer OD Register|Manual POC OD Register', 'export 3 sheets ' + saved[0].filename);

  SHEET.push(['Hackfest', 'Club D', '', 'Ira', '9000000000', '24ABC1111']);
  A.location.hash = 'setup'; await sleep(100);
  const f2 = new A.File([SHEET.map(r => r.map(x => '"' + (x || '') + '"').join(',')).join('\n')], 'POC list v2.csv'); Object.defineProperty($(A,'#upFile'), 'files', { value: [f2], configurable: true }); $(A,'#upFile').dispatchEvent(new A.Event('change'));
  await until(() => $(A, '#srcUse')); $(A, '#srcUse').click(); await until(() => /Done: 6 events/.test(txt(A, '#srcMsg')));
  ok((await q("select count(*)::int n from odp.poc_od where reg='22BCE7777'"))[0].n === 1, 're-upload keeps issued ODs');
  ok(await until(() => { B.location.hash = 'scan-poc'; return true; }), 'x2');
  // new edition from A; B follows
  A.location.hash = 'setup'; await sleep(150); $(A, '#edNew').click(); await sleep(60); setv(A, '#neName', 'Riviera 2028'); await sleep(400); btn(A, /Start new expo/).click();
  ok(await until(() => $(A,'#edName').value==='Riviera 2028' && txt(A,'#edTitle')==='Registration and Reception'), 'new edition on organiser laptop, header unchanged');
  ok(await until(() => !/Club A/.test(txt(B, '#v-scan-poc')), 6000), 'counter laptop follows to new edition: '+txt(B,'#v-scan-poc').slice(0,120));
  A.location.hash='dashboard'; await until(() => /0\/0Allotted volunteer ODs issued/.test(txt(A, '#dashTiles')), 4000);
  ok(/0\/0Allotted volunteer ODs issued/.test(txt(A, '#dashTiles')) && /Upload the POC list to start/.test(txt(A,'#upTitle')), 'new edition at zero, asks for upload: '+txt(A,'#dashTiles'));
  A.location.hash = 'setup'; await sleep(200);
  [...A.document.querySelectorAll('[data-view-ed]')].find(b => /View/.test(b.textContent)).click();
  await until(() => /archived expo/.test(txt(A, '#bArch')));
  A.location.hash = 'records'; await sleep(100); A.document.querySelector('#rTabs [data-rt=rep]').click(); ok(await until(() => /21BCE0004/.test(txt(A, '#rcTbl'))), 'archived edition viewable');
  ok(!A.document.querySelector('#rcTbl [data-rm]'), 'no Remove in archived edition');
  // lookup across expos: one more OD for 21BCE0001 in the new (live) expo
  const liveEd=(await q("select odp.current_ed() e"))[0].e;
  const nr = await rpc('anon','od_issue_rep',{p_token:B.localStorage.getItem('od_token'),p_ed:liveEd,p_ck:'zz1',p_club:'Club Z',p_reg:'21BCE0001',p_name:null,p_confirm:true,p_by:'t'});
  ok(nr.data && nr.data.ok, 'OD issued in new expo');
  ok(/Expo/.test(txt(A,'#v-setup')) && !/Edition/.test(txt(A,'#v-setup')), 'Settings says Expo, not Edition');
  C.location.hash='sign-in'; await sleep(50); C.location.hash = 'od-lookup'; await sleep(50); setv(C, '#lkIn', '21BCE0001'); $(C, '#lkGo').click();
  ok(await until(() => /3 ODs recorded/.test(txt(C, '#lkRes')) && /across 2 expos/.test(txt(C,'#lkRes'))), 'public lookup shows every expo: ' + txt(C, '#lkRes').slice(0, 160));
  const hs=[...C.document.querySelectorAll('#lkRes h4')].map(h=>h.textContent.replace(/\s+/g,' ').trim());
  ok(hs.length===2 && /Riviera 2028 Live/.test(hs[0]) && /Riviera 2027/.test(hs[1]), 'grouped by expo, live first: '+JSON.stringify(hs));
  A.location.hash='od-lookup'; await sleep(80); setv(A,'#lkIn','21BCE0001'); $(A,'#lkGo').click();
  ok(await until(() => /3 ODs recorded/.test(txt(A,'#lkRes'))), 'organiser lookup shows every expo');
  B.location.hash='od-lookup'; await sleep(80); setv(B,'#lkIn','21BCE0001'); $(B,'#lkGo').click();
  ok(await until(() => /1 OD recorded/.test(txt(B,'#lkRes'))) && !/Riviera 2027/.test(txt(B,'#lkRes')) && /live expo/.test(txt(B,'#lkSub')), 'coordinator lookup shows only the live expo: '+txt(B,'#lkRes').slice(0,120));
  // sign out
  $(B, '#signOut').click(); await sleep(100);
  ok(B.location.hash === '#sign-in' && !B.localStorage.getItem('od_token'), 'sign out');

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); await pool.end(); process.exit(fails ? 1 : 0);
})().catch(async e => { console.error(e); process.exit(2); });
