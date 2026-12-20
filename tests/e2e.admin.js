// Admin: people and codes, full activity log (run from e2e.test.js after the EXPO OD part)
module.exports = async T => {
  const { ORG, MGR, open, ok, $, txt, setv, btn, until, q, rpc, login, sleep, navVis, saved, blobBuf, ExcelJS } = T;
  const Mg = open('admin/index.html', 'people', MGR); await sleep(400);
  ok(Mg.__went.some(u => /^#hub:home\?denied=admin/.test(u)), 'manager sent back to the tiles from Admin: ' + Mg.__went.join(' '));
  const D = open('admin/index.html', 'people', ORG);
  ok(await until(() => /Aparna/.test(txt(D, '#ppTbl'))), 'Admin lists people');
  ok(navVis(D) === 'people,log', 'Admin tabs: ' + navVis(D));
  const row = name => [...D.document.querySelectorAll('#ppTbl tbody tr')].find(r => r.cells[0].textContent.includes(name));
  ok(!/aparna-77/.test(txt(D, '#ppTbl')), 'codes hidden until Show is clicked');
  row('Aparna').querySelector('[data-show]').click(); await sleep(50);
  ok(/aparna-77/.test(row('Aparna').textContent), 'organiser sees the manager\'s current code');
  ok(/set \(hidden\)/.test(row('Biyantish').textContent), 'organiser codes are never shown');
  ok(await until(async () => (await q("select count(*)::int n from odp.log where action='code viewed'"))[0].n === 1), 'viewing a code is logged');
  // organiser changes a manager's code: their laptops are signed out
  row('Aparna').querySelector('[data-edit]').click(); await sleep(60);
  setv(D, '#peCode', 'aparna-88'); await sleep(400); btn(D, /^Save$/).click();
  ok(await until(async () => (await q("select count(*)::int n from odp.sessions s join odp.people p on p.id=s.person_id where p.name='Aparna'"))[0].n === 0), 'changing a code signs that person out');
  ok((await rpc('anon', 'rr_whoami', { p_token: MGR })).data === null, 'old manager session no longer works');
  ok((await rpc('anon', 'rr_login', { p_code: 'aparna-77' })).data.error && (await rpc('anon', 'rr_login', { p_code: 'aparna-88' })).data.role === 'manager', 'old code stops, new code works');
  // add a manager, then switch off one person without affecting others
  $(D, '#ppAdd').click(); await sleep(60); setv(D, '#peName', 'Test Manager'); D.document.querySelector('#peRole').value = 'manager'; setv(D, '#peCode', 'tm-1234'); await sleep(400); btn(D, /^Save$/).click();
  ok(await until(async () => (await q("select count(*)::int n from odp.people where name='Test Manager'"))[0].n === 1), 'person added');
  const tm = await login('tm-1234'); const fb = await login('manager2');
  await until(() => row('Test Manager')); row('Test Manager').querySelector('[data-edit]').click(); await sleep(60);
  $(D, '#peOn').checked = false; await sleep(400); btn(D, /^Save$/).click();
  ok(await until(async () => (await rpc('anon', 'rr_whoami', { p_token: tm })).data === null), 'switched-off code signs out and stops working');
  ok((await rpc('anon', 'rr_login', { p_code: 'tm-1234' })).data.error && (await rpc('anon', 'rr_whoami', { p_token: fb })).data.name === 'Febin', 'other people are not affected');
  const lg = (await q("select action from odp.log where portal='admin' order by id")).map(r => r.action).join(',');
  ok(/code changed/.test(lg) && /code created/.test(lg) && /code disabled/.test(lg), 'code changes logged: ' + lg);
  ok(!(await q("select msg from odp.log where msg ilike '%aparna-88%' or msg ilike '%tm-1234%'")).length, 'codes never written into the log');
  const self = (await rpc('anon', 'rr_person_save', { p_token: ORG, p: { id: (await q("select id from odp.people where name='Kavin'"))[0].id, name: 'Kavin', role: 'organiser', active: false } }));
  ok(self.error && /own organiser code/.test(self.error.message), 'an organiser cannot switch off their own code');
  // full log with filters and Excel download
  D.location.hash = 'log'; await sleep(100);
  ok(await until(() => /Ravi \(coordinator\)/.test(txt(D, '#lgBox')) && /Kavin/.test(txt(D, '#lgBox')) && /sign-in failed/.test(txt(D, '#lgBox'))), 'full log shows every role, failed sign-ins too');
  D.document.querySelector('[data-lf=portal]').value = 'od'; D.document.querySelector('[data-lf=portal]').dispatchEvent(new D.Event('input', { bubbles: true }));
  D.document.querySelector('[data-lf=role]').value = 'coordinator'; D.document.querySelector('[data-lf=role]').dispatchEvent(new D.Event('input', { bubbles: true }));
  ok(await until(() => { const rows = [...D.document.querySelectorAll('.lgtbl tbody tr')]; return rows.length > 2 && rows.every(r => /Coordinator/.test(r.textContent) && /EXPO OD/.test(r.textContent)); }), 'filter by portal + role');
  const n0 = saved.length; D.document.querySelector('[data-lx]').click(); await until(() => saved.length > n0, 10000);
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(await blobBuf(D, saved[saved.length - 1].data));
  const ws = wb.worksheets[0]; ok(ws.name === 'Activity log' && ws.rowCount > 3 && [...Array(ws.rowCount - 1)].every((_, i) => ws.getRow(i + 2).getCell(5).value === 'Coordinator'), 'log Excel download follows the filters (' + (ws.rowCount - 1) + ' rows)');
};
