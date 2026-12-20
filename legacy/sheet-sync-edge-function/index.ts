// Edge Function "sheet": reads the POC Google Sheet (read only) with a Google service account.
// Actions: tabs / values (organiser token, for Setup preview), sync (organiser token or the database's cron key).
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { findHeader, resolveMap, parseRows } from "./parse.js";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, x-cron-key, authorization, apikey, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

let tokenCache: { t: string; exp: number } | null = null;
function b64url(buf: ArrayBuffer | Uint8Array) { const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
async function googleToken(): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 60000) return tokenCache.t;
  const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT");
  if (!raw) throw new Error("The Google service account is not set up yet (secret GOOGLE_SERVICE_ACCOUNT is missing).");
  let sa: { client_email: string; private_key: string };
  try { sa = JSON.parse(raw); } catch { throw new Error("The GOOGLE_SERVICE_ACCOUNT secret is not valid JSON. Paste the whole downloaded key file."); }
  const now = Math.floor(Date.now() / 1000);
  const enc = new TextEncoder();
  const head = b64url(enc.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const claim = b64url(enc.encode(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(head + "." + claim));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64url(sig)}` }) });
  const j = await r.json();
  if (!r.ok) throw new Error("Google sign-in failed: " + (j.error_description || j.error || r.status));
  tokenCache = { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return tokenCache.t;
}
async function gget(url: string) {
  const r = await fetch(url, { headers: { Authorization: "Bearer " + await googleToken() } });
  const j = await r.json();
  if (!r.ok) {
    const m = j?.error?.message || String(r.status);
    if (r.status === 403 || r.status === 404) throw new Error(`Google refused (${m}). Share the sheet with the service account email as Viewer.`);
    throw new Error("Google Sheets error: " + m);
  }
  return j;
}
const saEmail = () => { try { return JSON.parse(Deno.env.get("GOOGLE_SERVICE_ACCOUNT") || "{}").client_email || null; } catch { return null; } };
async function tabs(id: string) { const j = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}?fields=properties.title,sheets.properties(sheetId,title)`); return { title: j.properties?.title, tabs: (j.sheets || []).map((s: any) => ({ gid: s.properties.sheetId, title: s.properties.title })) }; }
async function values(id: string, tab: string) { const range = `'${String(tab).replace(/'/g, "''")}'!A1:AZ5000`; const j = await gget(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}?majorDimension=ROWS`); return (j.values || []) as string[][]; }

async function role(token: string) { if (!token) return null; const { data } = await sb.rpc("od_whoami", { p_token: token }); return data as string | null; }

async function sync(by: string) {
  const { data: st, error } = await sb.rpc("od_svc_source");
  if (error) throw new Error(error.message);
  if (!st || !st.edition) return { skipped: "no edition" };
  const src = st.source || {};
  if (src.type !== "sheet") return { skipped: "source is not a Google Sheet" };
  try {
    const v = await values(src.sheetId, src.tab);
    const hi = findHeader(v); const col = resolveMap(v[hi] || [], src.map);
    const p = parseRows(v, hi, col);
    const docs = [...p.docs.values()];
    const { data, error: e2 } = await sb.rpc("od_svc_apply", { p_ed: st.edition, p_docs: docs, p_meta: { src: "synced from Google Sheet", rows: v.length - hi - 1, missing: p.missing.slice(0, 400), ignored: p.ignored.slice(0, 200), by } });
    if (e2) throw new Error(e2.message);
    return data;
  } catch (e) {
    await sb.rpc("od_svc_error", { p_ed: st.edition, p_err: String((e as Error).message || e).slice(0, 300) });
    throw e;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const body = await req.json().catch(() => ({}));
    const action = body.action || "sync";
    if (action === "sync" && req.headers.get("x-cron-key")) {
      const { data: k } = await sb.rpc("od_svc_cron_key");
      if (!k || req.headers.get("x-cron-key") !== k) return json({ error: "forbidden" }, 403);
      return json(await sync("Sheet sync (every minute)"));
    }
    const r = await role(body.token);
    if (r !== "admin") return json({ error: "Only organisers can do this. Sign in again with the organiser passcode." }, 403);
    if (action === "info") return json({ email: saEmail() });
    if (action === "tabs") return json(await tabs(body.sheetId));
    if (action === "values") return json({ values: await values(body.sheetId, body.tab) });
    if (action === "sync") return json(await sync(String(body.by || "Organiser").slice(0, 60)));
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
