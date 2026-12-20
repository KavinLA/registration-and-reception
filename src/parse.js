// Shared by the website (file/paste import) and the Edge Function (Google Sheet sync).
export const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();
export const lkey = s => norm(s).toLowerCase();
export function h53(str) { let h1 = 0xdeadbeef, h2 = 0x41c6ce57; for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677) } h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909); h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909); return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36) }
export const clubKey = n => 'c' + h53(lkey(n));
export const eventKey = (c, e) => 'a' + h53(lkey(c) + '|' + lkey(e));
export const regOf = s => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const cleanMob = m => { let s = String(m ?? '').replace(/[^\d+]/g, ''); s = s.replace(/^\+?91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, ''); return s };
export const FIELDS = [['club', 'Club name', 1], ['event', 'Event name', 1], ['name', 'POC name', 1], ['reg', 'POC registration no.', 1], ['mobile', 'POC mobile number', 0], ['odName', 'OD name (if different person)', 0], ['odReg', 'OD registration no. (if different person)', 0]];
const PATS = { club: [/^club name$/, /^club$/, /club/], event: [/^event name$/, /^event$/, /^event/], name: [/^poc name$/, /poc.*name/, /^name$/, /student name/], reg: [/^poc registration no\.?$/, /poc.*reg/, /^reg/, /registration/], mobile: [/^poc number$/, /poc.*(mobile|phone|number)/, /mob|phone|contact/], odName: [/^od name$/], odReg: [/^od reg/] };
export function autoMap(hdr) { const h = hdr.map(lkey), m = {}, used = new Set(); for (const [f] of FIELDS) { for (const re of PATS[f]) { const i = h.findIndex((x, j) => !used.has(j) && x && re.test(x)); if (i >= 0) { m[f] = i; used.add(i); break } } } return m }
export function findHeader(rows) { let best = 0, bn = -1; for (let r = 0; r < Math.min(10, rows.length); r++) { const n = Object.keys(autoMap(rows[r] || [])).length; if (n > bn) { bn = n; best = r } } return best }
export function resolveMap(hdr, saved) { const auto = autoMap(hdr), h = hdr.map(lkey), m = {}; for (const [f] of FIELDS) { if (saved && saved[f] !== undefined) { if (saved[f] === '') continue; const i = h.indexOf(lkey(saved[f])); if (i >= 0) { m[f] = i; continue } } if (auto[f] != null) m[f] = auto[f] } return m }
export function parseRows(values, hi, col) {
  const miss = FIELDS.filter(([f, , req]) => req && col[f] == null).map(x => x[1]);
  if (miss.length) throw new Error('Choose a column for: ' + miss.join(', '));
  const g = (r, f) => col[f] == null ? '' : norm(r[col[f]]);
  const docs = new Map(), ignored = [], missing = [];
  for (let i = hi + 1; i < values.length; i++) {
    const r = (values[i] || []).map(v => v == null ? '' : String(v)); if (!r.some(v => norm(v))) continue; const row = i + 1;
    const club = g(r, 'club'), event = g(r, 'event');
    if (lkey(event) === 'reference' || lkey(club) === 'reference') { ignored.push({ row, why: 'Reference row', club, event }); continue }
    if (!club || !event) { ignored.push({ row, why: !club ? 'No club name' : 'No event name', club, event }); continue }
    const reg = regOf(g(r, 'reg')), odReg = regOf(g(r, 'odReg'));
    const regs = [...new Set([reg, odReg].filter(Boolean))];
    const ek = eventKey(club, event); let id = ek;
    if (docs.has(id)) {
      const o = docs.get(id);
      if (!regs.length || (reg && o.reg === reg) || (!reg && regs.every(x => o.regs.includes(x)))) { ignored.push({ row, why: `Duplicate of row ${o.row}`, club, event }); continue }
      if (!o.regs.length) { ignored.push({ row: o.row, why: `Replaced by row ${row}, which has the registration number`, club, event }); docs.delete(id); const mi = missing.findIndex(m => m.row === o.row); if (mi >= 0) missing.splice(mi, 1) }
      else id = ek + '_' + h53(reg || odReg)
    }
    const d = { id, ek, ck: clubKey(club), club, event, name: g(r, 'name'), reg, mobile: cleanMob(g(r, 'mobile')), odName: g(r, 'odName'), odReg, regs, row };
    if (!regs.length) missing.push({ row, club, event, name: d.name });
    docs.set(id, d);
  }
  const cn = new Map(); for (const d of docs.values()) { if (!cn.has(d.ck)) cn.set(d.ck, d.club); d.club = cn.get(d.ck) }
  return { docs, ignored, missing };
}
