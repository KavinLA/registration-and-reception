# Plan: the R&R core portal

Agreed with the owner (Kavin) on 20 Dec 2026. Status: steps 1 to 8 of section 10 are built and tested on branch `claude/charming-brahmagupta-2c8ccs` against a local database. Not live yet: the database migration, the organisers' codes and the push to `main` wait for the owner's go. Where something is still marked OPEN, ask the owner first. Do not assume.

## 1. What it is

One common portal for the R&R (Registration & Reception) committee. Not tied to Riviera or Gravitas: no fest logo, no fest names in the shell.

- Address: https://kavinla.github.io/registration-and-reception/ (this repo, renamed from `rr-expo-od-portal`). The old `.../rr-expo-od-portal/` links stop working.
- Hosting: GitHub Pages only, never Netlify.
- Backend: the existing Supabase project `riviera-od-desk` (ref `hadlkbepvyeuvbnhbpei`) for everything, including analytics and Thanksgiving.
- Header text on every portal: "Registration and Reception" (owner, 20 Dec), with the portal's name as the small label (e.g. "R&R · EXPO OD Portal").
- Look: keep the current neon look (fonts, colours, 3D disco-ball background, rings, buttons, motion) but remove the Riviera'27 logo, the "Enter your Era" tagline and other Riviera wording. Owner may send changes later.

## 2. Flow

1. Sign in with a code (as now).
2. A home screen of tiles. Each person sees only the tiles their code allows:
   - R&R Analytics
   - EXPO OD
   - Thanksgiving
   - Admin (organisers only)
3. Clicking a tile opens that portal. Every portal has a Home button back to the tiles.
4. Coordinator code: every time they open a portal they must type their name before they can do anything. Not remembered between openings.

Suggested structure (Claude Code may choose, but explain the choice to the owner): one site, shared sign-in session and shared theme, each portal its own page or route so the OD counter does not load analytics code. All pages are under the same github.io origin, so one stored session works for all of them.

## 3. People and codes

| Role | Who | Code |
|---|---|---|
| Organiser | Kavin, Biyantish | one personal code each |
| Manager | Athiyamaan, Aparna, Thejaswini, Maitreya, Febin, Haneesh | one personal code each |
| Coordinator | any coordinator | one shared code; must type their name each time a portal is opened |

- Personal codes record the person's name on everything they do automatically.
- Codes are set and changed by organisers in Admin. Never write codes into files, commits or chat.
- The current two codes (organiser + "counter/manager") are replaced by this scheme. Migrate the existing `admin_hash` / `counter_hash` settings to a proper people/codes table; keep bcrypt hashing, 30-day sessions and wrong-attempt rate limiting.
- Organisers can switch off one person's code without affecting anyone else.
- Decided (owner, 20 Dec 2026): managers can change their own code (hub, "Change my code"); organisers can see a manager's current code in Admin and change it. Once a code is changed the old one stops working and that person's sessions end.
- Built: organiser codes are kept only as bcrypt hashes. Manager and coordinator codes also keep an encrypted copy so organisers can view them in Admin; viewing is logged. Minimum length 8 for organisers, 6 for others.

## 4. Who can do what

| | Organiser | Manager | Coordinator |
|---|---|---|---|
| **Analytics** | everything incl. uploads | everything except uploads | no access |
| **EXPO OD: scanning (POC + volunteer)** | yes | yes | yes |
| EXPO OD: type a volunteer reg. no. by hand | yes | yes | yes |
| EXPO OD: add a POC manually | yes | yes | no |
| EXPO OD: dashboard, records, club details (read) | yes | yes | no (scanning screens only) |
| EXPO OD: remove a wrong scan (with reason) | yes | yes | no |
| EXPO OD: download Excel registers | yes | yes | no |
| EXPO OD: student lookup | all expos | all expos | live expo only |
| EXPO OD: upload POC Excel, settings, allotment formula, new expo | yes | no | no |
| **Thanksgiving: scanning** | yes | yes | yes |
| Thanksgiving: dashboard, records (read), remove wrong scan, download | yes | yes | no |
| Thanksgiving: upload list, start a new meal | yes | no | no |
| **Admin** (codes, full log) | yes | no | no |

Coordinator scanning in EXPO OD: if a scanned POC is not in the list, show a popup saying the person is not in the list and to ask a manager or organiser to add them manually.

## 5. Activity log (every portal)

Must miss nothing and stay easy to read.

- Log every: sign-in (success and failed attempt), sign-out, portal opened, scan, duplicate/rejected scan, "not in list" scan, confirm-over-allotment, manual add, removal (with reason and the removed record), upload, setting change (old value to new value), code created/changed/disabled, new expo, new meal, download/export.
- Each entry: when, who (name; coordinators by the name they typed + "coordinator"), role, portal, action, details.
- Append-only: nobody, organisers included, can edit or delete entries. Enforce in the database (no update/delete grants on the log table; writes only through security-definer functions).
- Visibility:
  - Organisers: everything.
  - Managers: coordinator and manager entries only (not organiser entries).
  - Coordinators: no log access.
- Organisers view and filter the full log in Admin and can download it as Excel. Managers get a Log view inside the portals they use (place it where it is easy to find).

## 6. EXPO OD portal

The current app in `src/` (see CLAUDE.md), moved under the hub with the role changes in section 4 and the branding changes in section 1. Keep everything else working exactly as now: expos, n + m / n + (n x m) volunteer allotment with popup + Confirm, one OD per event POC, Excel upload by organisers, exports, student lookup, auto-fitting dashboard numbers. Rename the "Riviera'27 Expo 1" data only if the owner asks; it is organiser-entered data, not branding.

## 7. Thanksgiving portal (new)

- Purpose: meal verification. Organisers upload a list of everyone eligible (organisers, managers, coordinators if allowed, POCs) with veg / non-veg. At the meal, each person's VIT ID is scanned for their reg. no.
- Until a list is uploaded, opening the portal shows: "Thanksgiving data is not here yet. Contact an organiser or manager to get it uploaded."
- Scan result: show the person's name, role and a big clear VEG / NON-VEG.
- One scan per person per meal; a second scan is refused with a clear duplicate warning (who scanned them and when).
- Not in the list: popup telling them to ask an organiser or manager (same as EXPO OD; confirm with the owner).
- Meals work like expos: one meal now, plus a "Start a new meal" option for organisers; earlier meals stay read-only and viewable.
- Dashboard (suggested, confirm with the owner): served vs expected, veg vs non-veg counts.
- Upload format (from the owner): ONE Excel workbook with several sheets, for example one for SO/SM (organisers and managers), one for POCs, one for SC (coordinators, if they are allowed), one for faculties (if any), and possibly more. Read EVERY sheet. On every sheet: column A = Name, B = Reg. no., C = Position, D = Veg / Non-veg. Scanning matches on the reg. no. (column B), across all sheets. Keep which sheet each person came from (show it on the scan result and in the records).
- Column D is written as "Vegetarian" or "Non-Vegetarian" (owner, 20 Dec). Show it on the scan result as a big VEG / NON-VEG; match case-insensitively and ignore extra spaces.
- Faculty (no VIT reg. no.): they are not scanned. Staff add them by hand at the counter: a short description of who they are (name / designation / department as typed) plus Vegetarian or Non-Vegetarian. Each manual entry counts as served for that meal and is logged with who added it.
- Same reg. no. on two sheets: should not happen; if it does, the person is served only once per meal (one record, keep both sheet names for reference).
- Header rows (decided): don't rely on a fixed layout. On each sheet, find the first row whose column B looks like a reg. no. and read from there; skip any title/heading rows above it (e.g. "Name | Reg. no. | ..."), blank rows and rows without a reg. no. Show the organiser a per-sheet count (people read, rows skipped) after upload so a wrong file is obvious.
- Faculty manual entry (decided for now, owner can change): organisers and managers, like manual POC entry in EXPO OD; coordinators ask a manager.

## 8. R&R Analytics portal (move in)

- Update (owner's choice, "One file, libraries lazy"): every portal, Analytics included, is now one `index.html`. Analytics lives in `src/analytics/` (`app.js`, `app.css`, `body.html`, `bridge.js`), wears the same header as the other portals, and loads SheetJS and ExcelJS from the CDN only when it opens. The notes below describe the earlier separate page.
- The app is now in this repo at `analytics/index.html` (live at .../registration-and-reception/analytics/). It is the owner's Registration Analytics app, restyled to the OD portal look: theme override CSS appended after its original stylesheet, a `<script type="module">` with the shared 3D/visual effects at the end, the credits page (names + reg. nos) removed, header wording changed to R&R. Its logic is untouched and it still runs fully in the browser (data stays on each device). The original two bundled libraries (SheetJS, ExcelJS) are inline in the file, which is why it is ~1.9 MB.
- The Chrome-extension plan (auto-fetch from the VIT portal, Drive archive) is dropped for now.
- Today the app stores uploads in one browser. In the hub, uploaded files and derived data must be stored centrally in Supabase so managers see what organisers uploaded. Registration exports contain personal data; keep it behind the codes (RLS on, access only through security-definer functions that check the session role), never in the repo.
- Uploads are organiser-only (only organisers have VIT portal access); managers use every other feature.
- Business rules to keep (from the committee's notes; the app already implements them, do not change them):
  1. Paid count per event = sum of Number of Participants where Payment Status = Paid.
  2. Free event (every row Amount = 0): count every registered participant, whatever the Payment Status.
  3. Internal and External counted separately from their own files; Total Paid = Internal + External (blank side = 0).
  4. An event missing from a file shows blank, not 0, for that file.
  5. Event list = union of both registration files and the master sheets, so zero-registration events still appear.
  6. Category = "Pre-Events" if the event is in the premium master list, else "Events"; no premium list means leave category blank.
  7. Total Allotted from the master sheets (normal master: Participants; premium master: Proposed Participant Count; in both, take the larger and flag the overlap).
  8. Daily report file `<DD.MM.YY>_Report.xlsx`, columns EVENT CATEGORY | EVENT NAME | INTERNAL PAID | EXTERNAL PAID | TOTAL PAID | TOTAL ALLOTTED, row fill by Total Paid: 0-29 FFD6D6, 30-49 FFE3C2, 50-89 FFF3C4, 90+ D7F2D3.
  9. Files may be .xlsx or .csv with the same columns; identify internal vs external by content, not filename.
  10. The Amount column includes 18% GST; show revenue with and without GST side by side.
  11. Cancelled events are excluded everywhere; merged/aliased event names count as one event.
  12. Show a "data as of" time on the dashboard.
- Remove Riviera/Gravitas-specific wording from the shell; event data itself stays as uploaded.

## 9. Admin (organisers only)

- People and codes: list of organisers, managers and the coordinator code; set, change or switch off each code.
- Full activity log with filters (person, role, portal, action, date) and Excel download.

## 10. Order of work (suggested)

1. Rename done; update links in README/CLAUDE.md (done with this plan).
2. People/codes table, roles, sessions, append-only log in the database (+ tests).
3. Hub: sign-in, tiles, Home button, coordinator name prompt, branding changes.
4. Move EXPO OD under the hub with the new permissions.
5. Admin: codes + log.
6. Thanksgiving portal: empty-state message, upload of the multi-sheet workbook, scanning, faculty manual entry, meals.
7. Analytics portal: join `analytics/index.html` into the hub (central data, roles, logging).
8. Update the end-to-end tests for each step; keep `ALL PASSED`.

## OPEN questions (ask the owner)

- Any new look changes after the Riviera logo is removed.
