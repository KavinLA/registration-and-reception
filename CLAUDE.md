# R&R Portal

Common portal of the R&R (Registration and Reception) committee, VIT Vellore: one sign-in, then tiles for R&R Analytics, EXPO OD (on-duty records for the expos), Thanksgiving (meal verification) and Admin.
Owner: L A Kavin (GitHub KavinLA). Repo: KavinLA/registration-and-reception (renamed from rr-expo-od-portal). Live: https://kavinla.github.io/registration-and-reception/ (student lookup: `#od-lookup`; the old `od/#od-lookup` link redirects).

`PLAN.md` holds the plan and the owner's decisions for the core portal. Read it before larger changes, and ask the owner about anything marked OPEN.

## Working rules (from the owner)
- **Host and publish only on GitHub Pages. Never use Netlify** for this or anything else built for this owner (free limits too low). The old site riviera-od-desk.netlify.app is frozen on an old version; do not deploy there.
- **If anything is unclear, ask; do not assume.** Ask before big design or behaviour changes; small bug fixes are fine.
- The Google Sheet "AUdit 1 Riviera'27" must never be edited. POC data now comes only from the organiser's Excel upload.
- The portal is becoming common to R&R (see PLAN.md): the Riviera'27 logo and Riviera wording are to be removed while keeping the same look. Every portal's header reads "Registration and Reception" with the portal name as the small label above it. Use "club volunteer", never "club representative", in anything visible.
- Never commit passcodes, Supabase service keys or other secrets. The anon key in `build.py` is public by design.

## How it is built
One page on GitHub Pages. `python3 build.py` (repo root) builds `index.html` from `src/`; it holds every portal, and switching portal loads no new page.
- Portals: hub (sign-in, portal tiles, change my code) from `src/hub/`; EXPO OD from `src/od/` (`app.js`, `parse.js` for Excel rows); Thanksgiving from `src/tg/`; Admin (people and codes, full activity log) from `src/admin/`; R&R Analytics from `src/analytics/`. Each folder has `nav.html`, `body.html`, the portal's code and, if it has one, `opx.html` (badges or buttons at the right end of the menu row: the OD POC-data badge, the Analytics Downloads menu). The `PORTALS` list in build.py sets each portal's title, small label, footer word and allowed roles.
- Addresses: `#view` is a view in the portal on screen; `#portal:view` switches portal (`#od:setup`, `#tg:`, `#hub:sign-in?next=od`). `sign-in`, `home` and `my-code` mean the hub, `od-lookup` means EXPO OD. The portal on screen is remembered for the tab, so a reload comes back to it. `od/`, `thanksgiving/`, `admin/` and `analytics/` hold only small redirects so old links keep working.
- `src/shared/`: `top.html` (one header for every portal: "Registration and Reception" with the portal name as the small label, R&R text mark, connection, role, Home, theme, 3D, sign out), `base.css` + `theme.css` (look: deep purple, neon cyan/pink/lime/yellow/orange, Syne / Chakra Petch / Share Tech Mono, dark + light), `core.js` (Supabase calls, shared session, coordinator name prompt, modal, log viewer, Excel helpers, `loadLib` for the spreadsheet libraries), `shell.js` (mounts one portal at a time, sizes the footer word to the page width), `end.html` (footer, modal, toast) and `fx.js` (visuals only: three.js background, 3D toggle, effects; scrolling is the browser's own, no smooth-scroll library, because its easing made scrolling lag).
- Each portal's code runs inside `MOUNT.<id>(__S)`. build.py points its timers, window / document listeners, live channels and database calls at `__S`, so leaving a portal stops all of them. Code inside a portal can keep using `setTimeout`, `addEventListener`, `rpc` and `sb.channel` as before.
- R&R Analytics (`src/analytics/`): `app.js` and `app.css` are the owner's app, unchanged in logic. build.py fences its CSS to `#anRoot` and drops its own top bar, drawer and footer, so it wears the shared header. `bridge.js` wraps it: SheetJS and ExcelJS load from the CDN only when Analytics opens; before the app starts it brings this browser's `r27_*` localStorage items in line with the shared copy in Supabase (`an_save` / `an_load`), keeps the registration files an organiser used and rebuilds the same report on every laptop, hides uploads from managers and logs uploads, setting changes and downloads.
- All portals share one session in localStorage (`rr_token`).
- Look: every panel behind text is frosted glass (end of `theme.css`, Analytics in `bridge.css`): outer panels blur what is behind them (`--gl`, `--gb`), panels inside them are only see-through (`--gl-in`), dropdown lists are solid. Table frames (`.scroll`) and the upload bars are tinted glass with no blur: blurring them cost the most frames. `html.glass-lite` keeps the look without any blur; `fx.js` sets it for the tab when frames stay slow (with 3D on, after the 3D quality is already at its lowest; with 3D off, by watching frames while the page scrolls or the mouse moves). Its `--gb:none` must outrank `:root[data-theme=dark]`, so it is written `html.glass-lite[data-theme]`.
- Retro look: turning 3D off switches the whole page to the retro look (end of `theme.css`, Analytics at the end of `bridge.css`): paper, ink and brown, Libre Baskerville and Courier Prime (loaded only then), flat panels with a hard ink shadow, no glow, blur, decorations, tilt or click effects. Light = cream paper, dark = near-black. Statuses stay muted olive / ochre / rust / brown. `fx.js` sets `html.retro`; the head script sets it before first paint from `od_fx`. Turning 3D on restores the neon look.
- Keep text short: descriptions say what a control does in one or two plain sentences.
- Keep it smooth: never measure table rows or list items one by one (the rise-into-view effect in `fx.js` only takes panels and measures them once per frame); rebuild big tables only when the data changed, not on every poll; debounce text search boxes; no per-frame `getBoundingClientRect` in animation loops; no blur filters on things that animate.

**Publishing:** edit `src/`, run `python3 build.py`, commit the built pages together with the `src/` changes, push to `main`. Pages redeploys in about a minute. Always commit the rebuilt pages; the site serves them, not `src/`.

## Backend: Supabase
- Project `riviera-od-desk`, ref `hadlkbepvyeuvbnhbpei`, region ap-south-1, URL https://hadlkbepvyeuvbnhbpei.supabase.co. (The owner's other Supabase project `rr-radio` is unrelated; don't touch it.)
- `db/schema.sql` is the full, idempotent definition (safe to run twice). To change the backend: edit it, then apply only the changed parts with a migration, and keep the file in sync.
- Private schema `odp` with RLS on: settings, people, sessions, attempts, editions, assign, poc_od, rep_od, tomb, sync_status, log, tg_meals, tg_people, tg_served, an_store. The browser only calls `public.od_*`, `rr_*`, `tg_*` and `an_*` security-definer functions; `od_svc_*` are service-only and must stay revoked from anon/authenticated.
- People and roles (`odp.people`): organisers (Kavin, Biyantish), managers (Athiyamaan, Aparna, Thejaswini, Maitreya, Febin, Haneesh), and one shared coordinator code. Personal codes put the person's name on everything; coordinators type their name each time a portal opens (`odp.act` refuses a coordinator action without it). Codes are bcrypt hashes; manager and coordinator codes also have a pgp-encrypted copy (key in `odp.settings` `code_key`) so organisers can view them in Admin. Organisers set and change codes in Admin; managers can change their own. A changed or switched-off code ends that person's sessions. Sessions last 30 days; sign-in attempts are rate-limited. Never write codes into files, commits or chat; set real codes only through Admin or with SQL run by hand (execute_sql, never a migration file).
- Who can do what: Analytics for organisers and managers (uploads organisers only); EXPO OD and Thanksgiving for everyone (coordinators scan only; manual add and removal for organisers and managers; uploads, settings, new expo / new meal for organisers); Admin for organisers.
- Activity log (`odp.log`) is append-only (triggers refuse update, delete and truncate). Every entry has portal, role, action and who. Organisers see everything; managers see manager and coordinator entries; coordinators see none. Read with `rr_log_read` / `rr_log_facets`.
- An "edition" in the database is shown as an **expo** in the UI (each expo is a fresh batch; earlier expos stay read-only). Current expo: "Riviera'27 Expo 1" (id `r27`).
- Volunteer allotment: one formula for all clubs, `editions.rep_mode`: `fixed` = n + m, `perEvent` = n + (n x m); n = events the club has in the uploaded Excel (including events with no reg. no.), m = `rep_limit`. Past the allotment the counter gets a popup and must Confirm (issued as Additional). One OD per event POC (`poc_od` primary key).
- Student lookup (`#od-lookup`, no sign-in) shows every expo; coordinators signed in see only the live expo.
- Thanksgiving: `tg_meals` (one list per meal), `tg_people` (from the organiser's multi-sheet workbook: reg. no. in column B, veg / non-veg), `tg_served` (one serving per person per meal; faculty added by hand get an id starting with `f`).
- Legacy: `legacy/sheet-sync-edge-function/` is the old Google Sheets sync edge function. It is deployed but unused.

## Tests
`tests/e2e.test.js` loads the built page in jsdom, replaces the Supabase client with a thin shim over a **local** Postgres loaded from `db/schema.sql`, and drives several "laptops" through the hub, EXPO OD (organiser, manager, coordinator), Admin (`e2e.admin.js`), Thanksgiving (`e2e.tg.js`) and R&R Analytics (`e2e.an.js`).
```
cd tests && npm install
PGHOST=localhost PGUSER=postgres ./reset-test-db.sh   # throwaway DB "od_test" with test-only codes; never point it at Supabase
PGHOST=localhost PGUSER=postgres node e2e.test.js     # expect "ALL PASSED"
```
Rebuild the pages before running, and reset the test database before every run. Update the assertions when visible text changes.

## Known small items
- `an_load` sends every shared registration file each time Analytics opens. bridge.js already keeps a copy in IndexedDB; a version of `an_load` that takes `p_have` (file times this browser holds) and answers `{cached:true}` for those would skip the download. Not applied: it needs a live database change.
- R&R Analytics still uses its own fest settings (`EVENT_CONFIG` in `src/analytics/app.js`: event name "Riviera'27" in outgoing mail drafts, file prefix `Riviera27`). That is fest data, not the shell; change it when the next fest's details are confirmed.
