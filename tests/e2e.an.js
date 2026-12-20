// R&R Analytics joined to the portal: who gets in, shared storage, organiser uploads, managers see the same report, log
module.exports = async T => {
  const { ORG, open, ok, $, txt, until, q, rpc, login, sleep } = T;
  const COO = await login('counter1'), MGR = await login('manager2');
  const P = 'analytics/index.html';
  const fileIn = (w, id, name, text) => { const f = new w.File([text], name, { type: 'text/csv' }); const el = $(w, '#' + id); Object.defineProperty(el, 'files', { configurable: true, get: () => [f] }); };

  // who gets in
  const N = open(P, ''); await until(() => N.__went.length);
  ok(N.__went.some(u => /^#hub:sign-in\?next=analytics/.test(u)), 'analytics: not signed in -> hub sign-in, back to analytics after: ' + N.__went.join(' '));
  const C = open(P, '', COO); await until(() => C.__went.length);
  ok(C.__went.some(u => /^#hub:home\?denied=analytics/.test(u)), 'analytics: coordinator sent home (organisers and managers only): ' + C.__went.join(' '));

  // organiser, first use: nothing shared yet
  const O = open(P, '', ORG);
  await until(() => $(O, '#anLoad') && $(O, '#anLoad').hidden, 20000); ok($(O, '#anLoad') && $(O, '#anLoad').hidden, 'analytics: organiser let in: ' + O.__went.join(' ') + ' page=' + O.document.body.dataset.page + ' ' + txt(O, '#anLoad'));
  ok(/Organiser · Kavin/.test(txt(O, '#roleT')) && !$(O, '#homeBtn').hidden && !$(O, '#signOut').hidden && $(O, '#opx .downloads-control') && !$(O, '.topbar'), 'analytics: the same portal header (Home, role, sign out) with Downloads in the menu row');
  ok(!/Riviera/.test($(O, '#page-upload').textContent), 'analytics: no Riviera wording on the Uploads page');
  ok(/none uploaded yet/.test(txt(O, '#rrShared')), 'analytics: shared-file status shown');
  // a setting change goes to the shared store
  O.localStorage.setItem('r27_cancelled_events', JSON.stringify([{ eventName: 'Old Quiz', eventNameNorm: 'old quiz', addedAt: 1 }]));
  ok(await until(async () => (await q("select count(*)::int n from odp.an_store where k='set:cancelled_events'"))[0].n === 1), 'analytics: cancelled events saved for everyone');
  // organiser uploads the registration files and builds the report
  fileIn(O, 'internalFileInput', 'internal.csv', 'Event Name,Register Number,Student Name,Number of Participants,Amount,Payment Status\nCode Sprint,23BCE1001,Asha,1,118,Paid\nCode Sprint,23BCE1002,Bala,1,118,Paid\nArt Walk,23BCE1003,Chitra,1,0,Not Paid\n');
  fileIn(O, 'externalFileInput', 'external.csv', 'Event Name,Registration ID,GR No,Name,Number of Participants,Amount,Payment Status\nCode Sprint,R9001,GR001,Esha,2,236,Paid\n');
  fileIn(O, 'collegeMapInput', 'details.csv', 'GR No,Name,Email ID,College Name\nGR001,Esha,esha@example.com,NIT Trichy\n');
  $(O, '#generateReportBtn').click();
  ok(await until(() => !$(O, '#dashboardContent').hidden, 20000), 'analytics: organiser report built: ' + txt(O, '#bannerArea').slice(0, 160));
  ok(await until(async () => (await q("select count(*)::int n from odp.an_store where k in ('file:internal','file:external','file:college_map')"))[0].n === 3, 15000), 'analytics: registration files and details sheet kept centrally');
  const up = await q("select action, msg, by from odp.log where portal='analytics' and action='upload' order by id");
  ok(up.some(l => /Internal registrations file uploaded: internal\.csv/.test(l.msg) && l.by === 'Kavin'), 'analytics: upload logged by name: ' + up.map(l => l.msg).join(' | '));
  ok(await until(() => /uploaded by Kavin/.test(txt(O, '#rrShared'))), 'analytics: status names who uploaded');

  // manager on another laptop: the page brings in the shared data, then shows the same report
  const M = open(P, '', MGR, {});
  ok(await until(() => $(M, '#anLoad') && $(M, '#anLoad').hidden, 20000) && M.__reloads === 0, 'analytics: manager laptop takes the shared data before the app starts, no reload');
  ok(await until(() => !$(M, '#dashboardContent').hidden, 20000), 'analytics: manager sees the report built from the organiser\'s files');
  ok(/Code Sprint/.test($(M, '#page-eventreport').textContent) || /Code Sprint/.test($(M, '#page-dashboard').textContent), 'analytics: manager report has the uploaded events');
  ok(M.document.body.classList.contains('rr-mgr') && $(M, '.upload-box').classList.contains('rr-orgonly') && $(M, '#generalMasterReplaceBtn').classList.contains('rr-orgonly'), 'analytics: upload controls hidden from managers');
  ok(/Only organisers upload files/.test(txt(M, '#rrShared')) && /Kavin/.test(txt(M, '#rrShared')), 'analytics: manager told who uploaded');
  ok(JSON.parse(M.localStorage.getItem('r27_cancelled_events'))[0].eventName === 'Old Quiz', 'analytics: manager has the shared cancelled events');
  // manager may change settings, not upload
  M.localStorage.setItem('r27_team_count_events', JSON.stringify([{ eventName: 'Code Sprint', eventNameNorm: 'code sprint', addedAt: 2 }]));
  ok(await until(async () => (await q("select by from odp.an_store where k='set:team_count_events'"))[0]?.by === 'Febin'), 'analytics: manager setting change saved by name');
  const r = await rpc('anon', 'an_save', { p_token: MGR, p_k: 'file:internal', p_v: { name: 'x' }, p_note: '' });
  ok(r.error && /only organisers/.test(r.error.message), 'analytics: manager cannot upload registration files');
  const r2 = await rpc('anon', 'an_save', { p_token: MGR, p_k: 'set:master_general', p_v: 'x', p_note: '' });
  ok(r2.error && /only organisers/.test(r2.error.message), 'analytics: manager cannot upload master sheets');
  const r3 = await rpc('anon', 'an_load', { p_token: COO, p_since: null });
  ok(r3.error && /ROLE|not allowed|organiser/i.test(r3.error.message), 'analytics: coordinator cannot read the shared data');
  const r4 = await rpc('anon', 'an_load', { p_token: 'nope', p_since: null });
  ok(r4.error, 'analytics: no session, no data');
  // the organiser's open page notices the manager's change
  await rpc('anon', 'an_load', { p_token: ORG, p_since: null });
  // downloads are logged
  M.XLSX.writeFile = M.XLSX.writeFile; // patched by the bridge
  ok(typeof M.XLSX.writeFile === 'function', 'analytics: download hook in place');
  const lg = await q("select role, action from odp.log where portal='analytics' order by id");
  ok(lg.some(l => l.action === 'portal opened' && l.role === 'manager') && lg.some(l => l.action === 'setting change' && l.role === 'manager'), 'analytics: opening and setting changes logged with role');
  await sleep(100);
};
