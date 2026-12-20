// End-to-end: the built pages in jsdom, Supabase client replaced by a thin shim over a real local Postgres running db/schema.sql.
// Codes used here exist only in the throwaway test database (see reset-test-db.sh).
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { JSDOM, ResourceLoader } = require('jsdom');
const { Pool } = require('pg');
const ExcelJS = require('exceljs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pool = new Pool({ host: process.env.PGHOST || 'localhost', port: +(process.env.PGPORT || 5432), user: process.env.PGUSER || 'postgres', password: process.env.PGPASSWORD, database: process.env.PGDATABASE || 'od_test', max: 20 });
// one page holds every portal; the old folder names stand for '#<portal>:<view>'
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace('https://hadlkbepvyeuvbnhbpei.supabase.co', 'http://local.test');
const PORTAL_OF = { 'index.html': '', 'od/index.html': 'od', 'thanksgiving/index.html': 'tg', 'admin/index.html': 'admin', 'analytics/index.html': 'analytics' };
const LOCAL = { 'xlsx.full.min.js': path.join(__dirname, 'node_modules/xlsx/dist/xlsx.full.min.js'), 'exceljs.min.js': path.join(__dirname, 'node_modules/exceljs/dist/exceljs.min.js') };
class RL extends ResourceLoader { fetch(url) { const f = Object.keys(LOCAL).find(k => url.endsWith(k)); return Promise.resolve(f ? fs.readFileSync(LOCAL[f]) : Buffer.from('')); } }
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SIG = {};
async function rpc(role, fn, args) {
  if (!SIG[fn]) { const r = await pool.query(`select p.proargnames n, array(select format_type(t,null) from unnest(p.proargtypes) t) t from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.proname=$1`, [fn]); SIG[fn] = r.rows[0]; }
  const sig = SIG[fn]; if (!sig) return { data: null, error: { message: 'Could not find the function public.' + fn, code: 'PGRST202' } };
  const names = sig.n || []; const vals = [];
  const parts = names.map((n, i) => { const v = args[n]; vals.push(v === undefined ? null : (sig.t[i] === 'jsonb' ? JSON.stringify(v) : v)); return `${n} => $${i + 1}::${sig.t[i]}`; });
  const c = await pool.connect();
  try { await c.query(`set role ${role}`); const r = await c.query(`select to_jsonb(public.${fn}(${parts.join(',')})) as d`, vals); return { data: r.rows[0].d, error: null }; }
  catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
  finally { await c.query('reset role'); c.release(); }
}
const bus = []; // broadcast between windows
const saved = [];
// open the page on a portal; token = signed-in session in this window's storage; __went = every address the page moved to
function open(page, hash, token, store) {
  const p = PORTAL_OF[page]; if (p === undefined) throw new Error('no page ' + page);
  const dom = new JSDOM(HTML, { runScripts: 'dangerously', resources: new RL(), pretendToBeVisual: true, url: `https://rr.example/#${p ? p + ':' : ''}${hash || ''}`,
    beforeParse(w) {
      if (token) w.localStorage.setItem('rr_token', token);
      // jsdom shares localStorage between windows of one origin: a given store stands for another laptop's browser
      if (store) { for (const k of Object.keys(w.localStorage)) if (/^r27_/.test(k)) w.localStorage.removeItem(k); for (const [k, v] of Object.entries(store)) w.localStorage.setItem(k, v); }
      w.scrollTo = () => {};
      w.__reloads = 0; w.__rrReload = () => { w.__reloads++; };
      const ch = { on(t, f, cb) { this.cb = cb; return this; }, subscribe() { bus.push(this); return this; }, send(m) { for (const o of bus) if (o !== this && o.cb) setTimeout(() => o.cb(m), 5); } };
      w.supabase = { createClient: () => ({ rpc: (fn, args) => rpc('anon', fn, args || {}), channel: () => Object.create(ch) }) };
      w.__odSave = async o => { saved.push(o); return true; };
      w.__went = []; w.__rrGo = u => { w.__went.push(u); }; w.addEventListener('hashchange', () => w.__went.push(w.location.hash));
      w.HTMLElement.prototype.scrollIntoView = () => {};
      w.Blob.prototype.arrayBuffer = function () { return new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsArrayBuffer(this); }); };
      w.Blob.prototype.text = function () { return new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(fr.result); fr.readAsText(this); }); };
    } });
  return dom.window;
}
const $ = (w, s) => w.document.querySelector(s);
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(40); } return false; };
// what a person can read: page text without the scripts and the other portals' templates
const seen = w => { const c = w.document.body.cloneNode(true); c.querySelectorAll('script,template,style').forEach(n => n.remove()); return c.textContent; };
const txt = (w, s) => ($(w, s) ? $(w, s).textContent : '').replace(/\s+/g, ' ').trim();
const key = (w, el, k) => el.dispatchEvent(new w.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const setv = (w, id, v) => { const el = $(w, id); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
const btn = (w, re) => [...w.document.querySelectorAll('#mFt button')].find(b => re.test(b.textContent));
const navVis = w => [...w.document.querySelectorAll('#nav a')].filter(a => !a.hidden).map(a => a.dataset.v || a.getAttribute('href')).join(',');
async function pick(w, which, club) { const inp = $(w, `#${which}ClubIn`); inp.focus(); inp.value = club; inp.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(20); key(w, inp, 'Enter'); await sleep(80); }
async function scan(w, which, reg) { const el = $(w, `#${which}In`); el.value = reg; key(w, el, 'Enter'); }
const q = async (sql, a) => (await pool.query(sql, a)).rows;
const blobBuf = (w, b) => new Promise(r => { const fr = new w.FileReader(); fr.onload = () => r(Buffer.from(fr.result)); fr.readAsArrayBuffer(b); });
const login = async code => (await rpc('anon', 'rr_login', { p_code: code })).data.token;
async function typeName(w, name) { await until(() => $(w, '#gateName')); setv(w, '#gateName', name); await sleep(400); btn(w, /Continue/).click(); await sleep(60); }
const lastLog = async () => (await q('select * from odp.log order by id desc limit 1'))[0];

let SHEET = [['Event Name', 'Club Name', 'x', 'POC Name', 'POC number', 'POC Registration no.', 'OD NAME', 'OD REG'], ['REFERENCE', 'REFERENCE'], ['Event 1', 'Club A', '', 'Asha', '9876543210', '23BCE1234'], ['Event 2', 'Club A', '', 'Bala', '', '23BCE2222'], ['Event 1', 'Club B', '', 'Chitra', '', '23BIT0001'], ['Quiz', 'Club C', '', 'Esha', '', 'ABC12', 'Farah', '22BCE7777'], ['Mystery', 'Club C', '', '', '', '']];
const csvOf = rows => rows.map(r => r.map(x => '"' + (x || '') + '"').join(',')).join('\n');

(async () => {
  // ---------------- hub: sign-in and tiles ----------------
  const Hb = open('index.html', '');
  await sleep(400);
  ok($(Hb, '#v-sign-in').classList.contains('on'), 'hub: not signed in -> sign in');
  ok(!$(Hb, '.rlogo') && !/Riviera|Enter your Era/i.test(seen(Hb)) && txt(Hb, '#edTitle') === 'Registration and Reception', 'hub: no Riviera logo or wording; header reads Registration and Reception');
  setv(Hb, '#siPass', 'wrong'); $(Hb, '#siGo').click(); await until(() => /Wrong code/.test(txt(Hb, '#siErr')));
  ok(/Wrong code/.test(txt(Hb, '#siErr')), 'hub: wrong code rejected');
  ok((await lastLog()).action === 'sign-in failed', 'failed sign-in is logged');
  setv(Hb, '#siPass', 'organiser1'); $(Hb, '#siGo').click(); await until(() => Hb.location.hash === '#home');
  ok(/Organiser · Kavin/.test(txt(Hb, '#roleT')), 'hub: organiser signed in by name: ' + txt(Hb, '#roleT'));
  const tiles = w => [...w.document.querySelectorAll('#hoTiles .ptile')].map(a => a.dataset.tile).join(',');
  ok(tiles(Hb) === 'analytics,od,tg,admin', 'organiser sees 4 tiles: ' + tiles(Hb));
  const ORG = Hb.localStorage.getItem('rr_token');
  const MGR = await login('manager1'), COO = await login('counter1'), ORG2 = await login('organiser2');
  const Hm = open('index.html', 'home', MGR); await until(() => tiles(Hm)); ok(tiles(Hm) === 'analytics,od,tg', 'manager sees Analytics, EXPO OD, Thanksgiving: ' + tiles(Hm));
  const Hc = open('index.html', 'home', COO); await until(() => tiles(Hc)); ok(tiles(Hc) === 'od,tg', 'coordinator sees EXPO OD and Thanksgiving: ' + tiles(Hc));
  ok(!navVis(Hc).includes('my-code') && navVis(Hm).includes('my-code'), 'My code only for managers/organisers');
  const Hn = open('index.html', 'sign-in?next=od'); await sleep(300); setv(Hn, '#siPass', 'counter1'); $(Hn, '#siGo').click();
  ok(await until(() => Hn.__went.includes('#od:') && Hn.document.body.dataset.page === 'od'), 'sign-in with ?next=od goes straight to EXPO OD: ' + Hn.__went.join(' '));
  // one page: a tile switches portal in place, with the same header; leaving a portal stops its work
  const Hs = open('index.html', 'home', MGR); await until(() => tiles(Hs));
  const hdr = w => [...w.document.querySelectorAll('header .op > *')].map(e => e.id || e.className).join(',');
  const hubHdr = hdr(Hs); let doms = 0; Hs.addEventListener('DOMContentLoaded', () => doms++);
  Hs.document.querySelector('#hoTiles .ptile[data-tile=tg]').click(); await until(() => Hs.document.body.dataset.page === 'tg' && $(Hs, '#v-dashboard'));
  ok(Hs.document.body.dataset.page === 'tg' && txt(Hs, '#rrLab') === 'R&R · Thanksgiving Portal' && txt(Hs, '#rrFootBig') === 'THANKS' && !$(Hs, '#homeBtn').hidden, 'tile opens Thanksgiving in the same page');
  ok(hdr(Hs) === hubHdr, 'the header row is the same in every portal: ' + hdr(Hs));
  Hs.location.hash = 'od:records'; await until(() => Hs.document.body.dataset.page === 'od' && $(Hs, '#v-records'));
  ok(Hs.location.hash === '#records' && !$(Hs, '#v-log') && $(Hs, '#opx #sconn'), "'#od:records' opens EXPO OD records; Thanksgiving is gone; the POC badge sits in the menu row");
  $(Hs, '#homeBtn').click(); await until(() => Hs.document.body.dataset.page === 'hub');
  ok(Hs.location.hash === '#home' && tiles(Hs) === 'analytics,od,tg' && doms === 0, 'Home goes back to the tiles without loading a page');
  // manager changes own code; organiser sees it
  Hm.location.hash = 'my-code'; await sleep(100);
  setv(Hm, '#mcOld', 'manager1'); setv(Hm, '#mcNew', 'organiser2'); setv(Hm, '#mcNew2', 'organiser2'); $(Hm, '#mcGo').click();
  ok(await until(() => /different code/.test(txt(Hm, '#mcMsg'))), 'manager cannot take a code someone else uses: ' + txt(Hm, '#mcMsg'));
  setv(Hm, '#mcNew', 'aparna-77'); setv(Hm, '#mcNew2', 'aparna-77'); $(Hm, '#mcGo').click();
  ok(await until(() => /Code changed/.test(txt(Hm, '#mcMsg'))), 'manager changed own code');
  const ppl = (await rpc('anon', 'rr_people', { p_token: ORG })).data;
  ok(ppl.find(p => p.name === 'Aparna').code === 'aparna-77' && !('code' in ppl.find(p => p.name === 'Kavin') && ppl.find(p => p.name === 'Kavin').code), 'organiser sees the manager\'s new code; organiser codes never readable');
  ok((await rpc('anon', 'rr_people', { p_token: MGR })).error, 'managers cannot read codes');

  // ---------------- EXPO OD: organiser ----------------
  const A = open('od/index.html', 'dashboard', ORG);
  ok(await until(() => txt(A, '#connT') === 'Database live'), 'OD: organiser live');
  ok(navVis(A) === 'dashboard,scan-poc,scan-rep,records,setup,od-lookup', 'organiser OD tabs: ' + navVis(A));
  ok(!$(A, '#homeBtn').hidden && $(A, '#homeBtn').getAttribute('href') === '#hub:home', 'OD has a Home button back to the tiles');
  ok(!/Riviera'27|Enter your Era/.test(seen(A)) && !$(A, '#pcCounter'), 'OD: no Riviera wording, no old passcode card');
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='portal opened' and by='Kavin'"))[0].n >= 1), 'portal opened is logged');
  A.location.hash = 'setup'; await sleep(150);
  const f = new A.File([csvOf(SHEET)], 'POC list.csv', { type: 'text/csv' });
  const fi = $(A, '#upFile'); Object.defineProperty(fi, 'files', { value: [f], configurable: true }); fi.dispatchEvent(new A.Event('change'));
  ok(await until(() => $(A, '#srcUse')), 'excel previewed');
  $(A, '#srcUse').click();
  ok(await until(() => /Done: 5 events/.test(txt(A, '#srcMsg'))), 'uploaded: ' + txt(A, '#srcMsg'));
  ok((await q("select count(*)::int n from odp.assign where ed='r27' and active"))[0].n === 5, '5 events in Postgres');
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='upload' and by='Kavin'"))[0].n === 1), 'upload logged under the organiser\'s name');
  A.location.hash = 'dashboard'; await sleep(200); ok(/POC list uploaded/.test(txt(A, '#upTitle')) && /0\/5Event POC ODs issued/.test(txt(A, '#dashTiles')), 'dashboard upload bar + tiles: ' + txt(A, '#dashTiles'));
  A.location.hash = 'setup'; await sleep(150);
  const rf = w => [...w.document.querySelectorAll('input[name=rmode]')];
  rf(A).find(r => r.value === 'fixed').checked = true; rf(A)[0].dispatchEvent(new A.Event('change'));
  setv(A, '#repLimit', '3'); await sleep(50);
  ok(/5 POC ODs \+ 9 volunteer ODs = 14/.test(txt(A, '#limPrev')), 'n+m preview: ' + txt(A, '#limPrev'));
  rf(A).find(r => r.value === 'perEvent').checked = true; rf(A)[1].dispatchEvent(new A.Event('change')); await sleep(50);
  ok(/5 POC ODs \+ 15 volunteer ODs = 20/.test(txt(A, '#limPrev')), 'n+(n×m) preview: ' + txt(A, '#limPrev'));
  rf(A).find(r => r.value === 'fixed').checked = true; rf(A)[0].dispatchEvent(new A.Event('change'));
  $(A, '#limSave').click();
  ok(await until(async () => { const r = (await q("select rep_limit,rep_mode from odp.editions where id='r27'"))[0]; return r.rep_limit === 3 && r.rep_mode === 'fixed'; }), 'allotment saved (n + m, m=3)');
  ok(/volunteer allotment n \+ m, m = 2 → n \+ m, m = 3/.test((await lastLog()).msg), 'setting change logged old → new: ' + (await lastLog()).msg);

  // ---------------- EXPO OD: coordinator ----------------
  const B = open('od/index.html', '', COO);
  await typeName(B, 'Ravi');
  ok(await until(() => txt(B, '#connT') === 'Database live'), 'coordinator live after typing name');
  ok(/Coordinator · Ravi/.test(txt(B, '#roleT')), 'coordinator pill shows typed name');
  ok(navVis(B) === 'scan-poc,scan-rep,od-lookup', 'coordinator tabs: ' + navVis(B));
  ok(B.location.hash === '#scan-poc', 'coordinator lands on POC scanning');
  B.location.hash = 'records'; await sleep(80); ok($(B, '#v-scan-poc').classList.contains('on'), 'coordinator blocked from records');
  ok($(B, '#manBtn').hidden, 'coordinator has no Add manually button');
  // manager laptop too
  const M = open('od/index.html', 'scan-rep', MGR);
  ok(await until(() => txt(M, '#connT') === 'Database live'), 'manager live');
  ok(navVis(M) === 'dashboard,scan-poc,scan-rep,records,od-lookup', 'manager tabs (no Settings): ' + navVis(M));
  M.location.hash = 'setup'; await sleep(80); ok(!$(M, '#v-setup').classList.contains('on'), 'manager blocked from Settings');

  // rep allotment across two laptops
  for (const w of [A, B]) { w.location.hash = 'scan-rep'; await sleep(80); if ($(w, '#modal').classList.contains('on')) { const c = btn(w, /Continue/); if (c) c.click(); } await pick(w, 'rep', 'Club A'); }
  await scan(A, 'rep', '21BCE0001'); await until(() => /1\/3/.test(txt(A, '#repRes')));
  ok(await until(() => /1\/3/.test(txt(B, '#repPane')), 4000), 'other laptop sees it live');
  await Promise.all([scan(A, 'rep', '21BCE0002'), scan(B, 'rep', '21BCE0003')]);
  await until(() => /OD issued/.test(txt(A, '#repRes')) && /OD issued/.test(txt(B, '#repRes')));
  ok((await q("select by from odp.rep_od where reg='21BCE0003'"))[0].by === 'Ravi (coordinator)', 'coordinator scan recorded with typed name + (coordinator)');
  ok((await q("select by from odp.rep_od where reg='21BCE0002'"))[0].by === 'Kavin', 'organiser scan recorded with personal name');
  await scan(B, 'rep', '21BCE0004'); await until(() => $(B, '#modal').classList.contains('on'));
  ok(/Going over the allotted ODs for Club A/.test(txt(B, '#mHd')) && /3 of 3/.test(txt(B, '#mBd')), 'popup after 3');
  await sleep(400); btn(B, /^Confirm$/).click(); await until(() => /Additional OD issued/.test(txt(B, '#repRes')));
  ok((await q("select category from odp.rep_od where reg='21BCE0004'"))[0].category === 'Additional', 'Additional in Postgres');
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='confirm over allotment' and role='coordinator'"))[0].n === 1), 'confirm-over-allotment logged');

  // POC: coordinator not-in-list popup, manager manual add
  B.location.hash = 'scan-poc'; await sleep(100); await pick(B, 'poc', 'Club C');
  await scan(B, 'poc', '22BCE7777'); await until(() => /OD issued/.test(txt(B, '#pocRes')));
  ok(/Farah/.test(txt(B, '#pocRes')), 'OD person accepted');
  await sleep(2600); await scan(B, 'poc', 'ABC12'); await until(() => /Duplicate/.test(txt(B, '#pocRes')));
  ok(/Duplicate/.test(txt(B, '#pocRes')), 'POC blocked once event issued');
  await scan(B, 'poc', '24XYZ0042'); await until(() => $(B, '#modal').classList.contains('on'));
  ok(/Not in the POC list/.test(txt(B, '#mHd')) && /Ask a manager or an organiser to add this student manually/.test(txt(B, '#mBd')) && !btn(B, /Add manually/), 'coordinator: not in list popup, ask a manager');
  await sleep(400); btn(B, /OK/).click();
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='rejected' and reg='24XYZ0042' and by='Ravi (coordinator)'"))[0].n === 1), 'not-in-list scan logged');
  const cm = await rpc('anon', 'od_issue_manual', { p_token: COO, p_ed: 'r27', p_ek: 'x', p_ck: 'y', p_mid: 'z', p_club: 'Club C', p_event: 'Mystery', p_name: 'G', p_reg: '24XYZ0042', p_mobile: '', p_in_sheet: true, p_by: 'Ravi' });
  ok(cm.error && /only organisers and managers/.test(cm.error.message), 'database refuses manual POC from coordinator');
  M.location.hash = 'scan-poc'; await sleep(100); await pick(M, 'poc', 'Club C');
  await scan(M, 'poc', '24XYZ0042'); await until(() => $(M, '#modal').classList.contains('on'));
  ok(/Data not found/.test(txt(M, '#mHd')), 'manager: data not found popup offers manual add');
  await sleep(400); btn(M, /Add manually/).click(); await sleep(100);
  setv(M, '#mfEvent', 'mystery'); await sleep(40);
  setv(M, '#mfName', 'Gopal'); await sleep(400); btn(M, /Save/).click();
  await until(() => /Manual OD issued/.test(txt(M, '#pocRes')));
  ok((await q("select event,by from odp.poc_od where reg='24XYZ0042'"))[0].by === 'Aparna', 'manual saved under manager name');

  // lookup (public, signed out)
  const C = open('od/index.html', 'od-lookup'); await sleep(300);
  ok($(C, '#v-od-lookup').classList.contains('on') && !C.__went.length, 'student lookup opens without sign-in');
  setv(C, '#lkIn', '21bce0001'); $(C, '#lkGo').click();
  ok(await until(() => /1 OD recorded/.test(txt(C, '#lkRes'))), 'student lookup: ' + txt(C, '#lkRes').slice(0, 80));
  const H2 = open('index.html', 'od-lookup'); await sleep(300); ok(H2.document.body.dataset.page === 'od' && $(H2, '#v-od-lookup').classList.contains('on'), 'old link …/#od-lookup opens the lookup');
  const anonRead = await rpc('anon', 'od_state', { p_token: 'nope', p_ed: 'r27', p_since: 0 });
  ok(anonRead.error && /AUTH/.test(anonRead.error.message), 'registers need a sign-in session');

  // removal: coordinator blocked, manager allowed (with reason, copy in log)
  const cr = await rpc('anon', 'od_remove', { p_token: COO, p_ed: 'r27', p_kind: 'rep', p_key: 'x_y', p_reason: 'x', p_by: 'Ravi' });
  ok(cr.error && /ROLE/.test(cr.error.message), 'coordinator blocked from removing at database level');
  M.location.hash = 'records'; await sleep(200); M.document.querySelector('#rTabs [data-rt=rep]').click(); await sleep(50); setv(M, '#rcQ', '21bce0002'); await sleep(250);
  ok(M.document.querySelectorAll('#rcTbl [data-rm]').length === 1, 'manager records search finds the rep OD');
  $(M, '#rcTbl [data-rm]').click(); await sleep(50); setv(M, '#rmWhy', 'wrong card'); await sleep(400); btn(M, /^Remove$/).click();
  ok(await until(async () => (await q("select count(*)::int n from odp.rep_od where reg='21BCE0002'"))[0].n === 0), 'removed in Postgres');
  const rl = await lastLog(); ok(rl.action === 'removal' && rl.by === 'Aparna' && rl.extra && rl.extra.reg === '21BCE0002', 'removal logged with reason and the removed record');
  ok(await until(() => { B.location.hash = 'scan-rep'; return !/21BCE0002/.test(txt(B, '#repPane')); }, 5000), 'removal reaches other laptop');
  // log visibility inside OD
  setv(M, '#rcQ', ''); await sleep(200); M.document.querySelector('#rTabs [data-rt=log]').click(); await sleep(100);
  ok(await until(() => /Aparna/.test(txt(M, '#rcTbl')) && /Ravi \(coordinator\)/.test(txt(M, '#rcTbl'))) && !/Organiser/.test(txt(M, '#rcTbl')), 'manager OD log: manager + coordinator entries, no organiser entries: ' + txt(M, '#rcTbl').slice(0, 600));
  A.location.hash = 'records'; await sleep(200); A.document.querySelector('#rTabs [data-rt=log]').click(); await sleep(100);
  ok(await until(() => /Kavin/.test(txt(A, '#rcTbl')) && /Aparna/.test(txt(A, '#rcTbl'))), 'organiser OD log shows everyone');
  const st = (await rpc('anon', 'od_state', { p_token: COO, p_ed: 'r27', p_since: 0 })).data; ok(st.logs.length === 0, 'coordinators get no log');

  // export (manager allowed, logged)
  A.document.querySelector('#rTabs [data-rt=poc]').click(); setv(A, '#rcQ', ''); await sleep(200); $(A, '#exAll').click(); await until(() => saved.length === 1, 10000);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await blobBuf(A, saved[0].data));
  ok(wb.worksheets.map(s => s.name).join('|') === 'POC OD Register|Club Volunteer OD Register|Manual POC OD Register', 'export 3 sheets ' + saved[0].filename);
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='download'"))[0].n === 1), 'download logged');

  SHEET.push(['Hackfest', 'Club D', '', 'Ira', '9000000000', '24ABC1111']);
  A.location.hash = 'setup'; await sleep(100);
  const f2 = new A.File([csvOf(SHEET)], 'POC list v2.csv'); Object.defineProperty($(A, '#upFile'), 'files', { value: [f2], configurable: true }); $(A, '#upFile').dispatchEvent(new A.Event('change'));
  await until(() => $(A, '#srcUse')); $(A, '#srcUse').click(); await until(() => /Done: 6 events/.test(txt(A, '#srcMsg')));
  ok((await q("select count(*)::int n from odp.poc_od where reg='22BCE7777'"))[0].n === 1, 're-upload keeps issued ODs');
  // new expo from A; coordinator follows
  A.location.hash = 'setup'; await sleep(150); $(A, '#edNew').click(); await sleep(60); setv(A, '#neName', 'Expo 2028'); await sleep(400); btn(A, /Start new expo/).click();
  ok(await until(() => $(A, '#edName').value === 'Expo 2028'), 'new expo on organiser laptop');
  ok(await until(() => !/Club A/.test(txt(B, '#v-scan-poc')), 6000), 'coordinator laptop follows to new expo');
  ok((await lastLog()).action === 'new expo', 'new expo logged');
  A.location.hash = 'setup'; await sleep(200);
  [...A.document.querySelectorAll('[data-view-ed]')].find(b => /View/.test(b.textContent)).click();
  await until(() => /archived expo/.test(txt(A, '#bArch')));
  A.location.hash = 'records'; await sleep(100); A.document.querySelector('#rTabs [data-rt=rep]').click(); ok(await until(() => /21BCE0004/.test(txt(A, '#rcTbl'))), 'archived expo viewable');
  ok(!A.document.querySelector('#rcTbl [data-rm]'), 'no Remove in archived expo');
  const liveEd = (await q("select odp.current_ed() e"))[0].e;
  const nr = await rpc('anon', 'od_issue_rep', { p_token: COO, p_ed: liveEd, p_ck: 'zz1', p_club: 'Club Z', p_reg: '21BCE0001', p_name: null, p_confirm: true, p_by: 'Ravi' });
  ok(nr.data && nr.data.ok, 'OD issued in new expo');
  C.location.hash = 'x'; await sleep(50); C.location.hash = 'od-lookup'; await sleep(50); setv(C, '#lkIn', '21BCE0001'); $(C, '#lkGo').click();
  ok(await until(() => /2 ODs recorded/.test(txt(C, '#lkRes')) && /across 2 expos/.test(txt(C, '#lkRes'))), 'public lookup shows every expo: ' + txt(C, '#lkRes').slice(0, 160));
  M.location.hash = 'od-lookup'; await sleep(80); setv(M, '#lkIn', '21BCE0001'); $(M, '#lkGo').click();
  ok(await until(() => /2 ODs recorded/.test(txt(M, '#lkRes'))), 'manager lookup shows every expo');
  B.location.hash = 'od-lookup'; await sleep(80); setv(B, '#lkIn', '21BCE0001'); $(B, '#lkGo').click();
  ok(await until(() => /1 OD recorded/.test(txt(B, '#lkRes'))) && !/Riviera 2027/.test(txt(B, '#lkRes')), 'coordinator lookup shows only the live expo');

  // append-only log
  for (const sql of ["update odp.log set msg='x'", 'delete from odp.log', 'truncate odp.log']) { let e = null; try { await pool.query(sql); } catch (x) { e = x; } ok(e && /append-only/.test(e.message), 'log refuses: ' + sql); }

  // sign out
  $(B, '#signOut').click(); await sleep(150);
  ok(B.__went.some(u => /^#hub:sign-in/.test(u)) && !B.localStorage.getItem('rr_token'), 'sign out goes to hub sign-in: ' + B.__went.join(' '));
  ok((await q("select count(*)::int n from odp.sessions where token=$1", [COO]))[0].n === 0 && (await lastLog()).action === 'sign-out', 'session deleted and sign-out logged');

  global.T = { ORG, ORG2, MGR, open, ok, $, txt, setv, btn, until, q, rpc, login, typeName, scan, sleep, key, navVis, lastLog, saved, blobBuf, ExcelJS };
  for (const extra of ['e2e.admin.js', 'e2e.tg.js', 'e2e.an.js']) { const p = path.join(__dirname, extra); if (fs.existsSync(p)) await require(p)(global.T); }

  console.log(fails ? `\n${fails} FAILED` : '\nALL PASSED'); await pool.end(); process.exit(fails ? 1 : 0);
})().catch(async e => { console.error(e); process.exit(2); });
process.on('exit', () => { if (fails) process.exitCode = 1; });
module.exports = { get fails() { return fails; } };
