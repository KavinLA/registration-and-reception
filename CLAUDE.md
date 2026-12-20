# R&R EXPO OD Portal

On-duty (OD) issuing portal for the R&R (Registration & Reception) committee's expos at Riviera'27, VIT Vellore.
Owner: L A Kavin (GitHub KavinLA). Repo: KavinLA/registration-and-reception (renamed from rr-expo-od-portal). Live: https://kavinla.github.io/registration-and-reception/ (student lookup: `#od-lookup`).

**Next big piece of work: `PLAN.md`** - turning this into the common R&R core portal (sign-in, tiles for Analytics / EXPO OD / Thanksgiving / Admin, personal codes, append-only activity log, Riviera branding removed). Read it before starting, and ask the owner about anything marked OPEN.

## Working rules (from the owner)
- **Host and publish only on GitHub Pages. Never use Netlify** for this or anything else built for this owner (free limits too low). The old site riviera-od-desk.netlify.app is frozen on an old version; do not deploy there.
- **If anything is unclear, ask; do not assume.** Ask before big design or behaviour changes; small bug fixes are fine.
- The Google Sheet "AUdit 1 Riviera'27" must never be edited. POC data now comes only from the organiser's Excel upload.
- The portal is becoming common to R&R (see PLAN.md): the Riviera'27 logo and Riviera wording are to be removed while keeping the same look. Every portal's header reads "Registration and Reception" with the portal name as the small label above it. Use "club volunteer", never "club representative", in anything visible.
- Never commit passcodes, Supabase service keys or other secrets. The anon key in `build.py` is public by design.

## How it is built
Single static page. `python3 build.py` (repo root) joins `src/` into `index.html`, which is what GitHub Pages serves:
- `src/head.html` - markup (header, nav, all views, footer).
- `src/theme.css` - look and feel, styled after riviera.vit.ac.in: deep purple, neon cyan/pink/lime/yellow/orange, fonts Syne / Chakra Petch / Share Tech Mono, dark default + light mode.
- `src/client.js` - all app logic (Supabase RPC calls, polling, rendering, scanning, uploads, exports, settings).
- `src/parse.js` - Excel/sheet row parsing shared by the client (and the legacy edge function).
- `src/fx.js` - visuals only (ES module): three.js background (mirror-tile disco ball, light blades, sparkles, synthwave sun, wireframe mountains, grid floor), "3D on/off" toggle, Lenis smooth scroll, scroll reveal, floating decorations, mouse/click effects, heading gradients and eyebrow labels. Nothing in it is needed for the app to work.
- `riviera-logo.png` - header logo.
- `analytics/index.html` - the R&R Registration Analytics app (separate, self-contained page; not built by build.py). See PLAN.md section 8.

**Publishing:** edit `src/`, run `python3 build.py`, commit `index.html` together with the `src/` changes, push to `main`. Pages redeploys in about a minute. Always commit the rebuilt `index.html`; the site serves it, not `src/`.

## Backend: Supabase
- Project `riviera-od-desk`, ref `hadlkbepvyeuvbnhbpei`, region ap-south-1, URL https://hadlkbepvyeuvbnhbpei.supabase.co. (The owner's other Supabase project `rr-radio` is unrelated; don't touch it.)
- `db/schema.sql` is the full, idempotent definition and matches the live database. To change the backend: edit it, then apply only the changed parts with a migration, and keep the file in sync.
- Private schema `odp` (tables: settings, editions, assign, poc_od, rep_od, log, tomb, sync_status, sessions, attempts) with RLS on; the browser only calls `public.od_*` security-definer functions.
- Two passcode roles: organiser (`admin`) and coordinator/manager (`counter`). Hashes (bcrypt via pgcrypto) live in `odp.settings`; sessions last 30 days; wrong attempts are rate-limited. Codes are changed from Settings or with SQL; never write them into files.
- Organiser-only functions: od_remove, od_settings, od_new_edition, od_set_passcodes, od_import. `od_lookup` is public (students). `od_svc_*` are service-only and must stay revoked from anon/authenticated.
- An "edition" in the database is shown as an **expo** in the UI (each expo in Riviera'27 is a fresh batch; earlier expos stay read-only). Current expo: "Riviera'27 Expo 1" (id `r27`).
- Volunteer allotment: one formula for all clubs, `editions.rep_mode`: `fixed` = n + m, `perEvent` = n + (n x m); n = events the club has in the uploaded Excel (including events with no reg. no.), m = `rep_limit`. Past the allotment the counter gets a popup and must Confirm (issued as Additional). One OD per event POC (`poc_od` primary key).
- Student lookup shows every expo to students and organisers; coordinators see only the live expo.
- Legacy: `legacy/sheet-sync-edge-function/` is the old Google Sheets sync edge function ("sheet"). It is deployed but unused (its cron job was removed); the Sheets path was replaced by Excel upload.

## Tests
`tests/e2e.test.js` loads the built `index.html` in jsdom, replaces the Supabase client with a thin shim over a **local** Postgres loaded from `db/schema.sql`, and drives two "laptops" (organiser + coordinator) through upload, scanning, limits, concurrency, records, exports, expos and lookup.
```
cd tests && npm install
PGHOST=localhost PGUSER=postgres ./reset-test-db.sh   # throwaway DB "od_test"; never point it at Supabase
PGHOST=localhost PGUSER=postgres node e2e.test.js     # expect "ALL PASSED"
```
Rebuild `index.html` before running. Update the assertions when visible text changes.

## Known small items
- When nobody is signed in, an empty pink role pill shows beside "Not signed in" (`#roleT`). The owner has seen it and not asked for a fix yet.
