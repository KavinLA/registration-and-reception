/* ==========================================================================
   R&R Analytics (Registration and Reception) · application logic.

   Parsing, joining and math all happen in this browser. In the R&R portal the saved items and the
   registration files an organiser used are also kept in Supabase (see bridge.js) so every signed-in
   laptop sees the same data. Excel/CSV parsing is done with the
   bundled SheetJS library; styled exports use the bundled ExcelJS.

   REUSING THIS FOR A FUTURE FEST: everything that changes from one fest to
   the next lives in EVENT_CONFIG, immediately below. Nothing else in this
   file names a fest.
   ========================================================================== */

(function () {
  "use strict";

  /* ------------------------------------------------------------------ *
   * 0. EVENT CONFIG — the only block to edit when the fest changes
   *
   *    Everything here is specific to one fest: its name, its forms, its
   *    offers, its tax treatment. The rest of the app reads these values,
   *    so re-pointing the portal at the next fest is an edit to this block
   *    and nothing else.
   *
   *    Anything left blank below is treated as NOT YET CONFIRMED: the app
   *    says so plainly in the interface and in the drafts it writes, rather
   *    than quietly carrying the previous fest's promise forward. Fill a
   *    value in and the placeholder disappears on the next reload.
   * ------------------------------------------------------------------ */

  const EVENT_CONFIG = {
    // Display name, used in the title bar, every generated email and every
    // report footnote. Keep the apostrophe style consistent.
    eventName: "Riviera'27",

    // The committee this portal belongs to.
    teamName: "Registrations & Receptions",
    teamShortName: "R&R",

    // The host institution, as it should read in outgoing mail.
    institute: "VIT",

    // Prefix for every generated .xlsx filename. Keep it filename-safe: no
    // spaces, slashes, colons or apostrophes.
    filePrefix: "Riviera27",

    // --- IIT/NIT outreach -------------------------------------------------
    // The IIT/NIT page writes eight ready-to-send drafts. The REPORT itself
    // (who is an IIT/NIT student, what they have paid for) is pure data work
    // and needs no configuration. The OFFER those drafts describe is fest
    // policy — and the previous fest's policy is not evidence of this one's.
    //
    // Leave a field as "" until the R&R team has confirmed it for this fest.
    // While it is blank, the drafts carry a clearly marked
    // "[TO BE CONFIRMED ...]" line in its place, and the IIT/NIT page shows
    // a warning naming exactly what is still unset — so nothing unverified
    // can go out in the team's name by accident.
    iitNit: {
      // Per-institute Google Form, collecting participation and
      // accommodation details. A previous fest's form must never be reused:
      // responses would land in last year's sheet. Blank = the drafts leave
      // the Google Form paragraph out entirely.
      gformIit: "",
      gformNit: "",

      // The headline offer — e.g. what a student gets for paying for two or
      // more events. One complete sentence; "{INSTITUTE}" is substituted
      // with IIT or NIT as appropriate.
      paidEventOffer: "",

      // The accommodation commitment, if there is one this fest. One
      // complete sentence, same {INSTITUTE} substitution.
      accommodationOffer: "",
    },

    // --- Money ------------------------------------------------------------
    // Whether the Amount column in the registration exports is GST-inclusive,
    // and at what rate. On the previous fest's exports Amount was verified as
    // fee x participants x 1.18, which is why the portal reports both the
    // collected figure and its ex-GST equivalent. If this fest's portal
    // records ex-GST amounts instead, set amountIncludesGst to false and the
    // second figure is suppressed rather than being quietly wrong.
    amountIncludesGst: true,
    gstRate: 0.18,
  };

  // "[TO BE CONFIRMED]" filler for an unset EVENT_CONFIG field, worded so it
  // is unmissable in a pasted draft that a human still has to finish.
  function pendingConfig(what) {
    return "[" + EVENT_CONFIG.eventName + " " + what + " — TO BE CONFIRMED BY " +
      EVENT_CONFIG.teamShortName + ": set it in EVENT_CONFIG at the top of this file]";
  }

  // One configured sentence for a given institute, or its placeholder when
  // the field hasn't been filled in yet.
  function offerLine(field, institute, label) {
    const raw = (EVENT_CONFIG.iitNit[field] || "").trim();
    if (!raw) return pendingConfig(label);
    return raw.replace(/\{INSTITUTE\}/g, institute);
  }

  // Every event-specific field still blank, for the warning the IIT/NIT page
  // shows before anyone copies a draft.
  function unconfiguredIitNitFields() {
    const missing = [];
    if (!(EVENT_CONFIG.iitNit.gformIit || "").trim()) missing.push("IIT Google Form link");
    if (!(EVENT_CONFIG.iitNit.gformNit || "").trim()) missing.push("NIT Google Form link");
    if (!(EVENT_CONFIG.iitNit.paidEventOffer || "").trim()) missing.push("paid-event offer wording");
    if (!(EVENT_CONFIG.iitNit.accommodationOffer || "").trim()) missing.push("accommodation wording");
    return missing;
  }

  /* ------------------------------------------------------------------ *
   * 1. CONFIG
   *    Tune these constants to change behaviour without touching logic.
   * ------------------------------------------------------------------ */

  const CONFIG = {
    // Browser-storage keys. Everything that holds EVENT DATA is namespaced
    // per fest ("r27_"), because the previous fest's saved master sheets,
    // cancelled events, merges and count adjustments would silently distort
    // this fest's reports if they were still loaded — an event cancelled in
    // graVITas'26 is not cancelled in Riviera'27. The old "ra_*" entries are
    // left untouched on disk rather than deleted (see noteLegacyStorage: the
    // Uploads page offers to clear them once, on the user's say-so).
    //
    // The theme preference is the deliberate exception: it is a personal UI
    // choice, not event data, so a previous "ra_theme" value is migrated
    // across on first load instead of being thrown away.
    storageKeys: {
      masterGeneral: "r27_master_general",
      masterPremium: "r27_master_premium",
      masterEsports: "r27_master_esports",
      theme: "r27_theme",
      cancelledEvents: "r27_cancelled_events",
      teamCountEvents: "r27_team_count_events",
      eventMerges: "r27_event_merges",
      countAdjustments: "r27_count_adjustments",
      collegeMap: "r27_college_map",
    },

    // Keys written by the graVITas'26 build of this portal. Used only to
    // detect that previous-fest data is sitting in this browser, and to
    // clear it if the user asks.
    legacyStorageKeys: [
      "ra_master_general", "ra_master_premium", "ra_master_esports",
      "ra_cancelled_events", "ra_team_count_events", "ra_event_merges",
      "ra_count_adjustments", "ra_count_adjustments_seeded", "ra_college_map",
    ],
    legacyThemeKey: "ra_theme",

    // Total-Regs "health" tiers — a flat headcount bucket, not a percentage
    // of allotment. Adjust freely.
    regsTiers: [
      { max: 30, cls: "tier-red", label: "regs-red" },
      { max: 50, cls: "tier-yellow", label: "regs-yellow" },
      { max: 90, cls: "tier-orange", label: "regs-orange" },
      { max: Infinity, cls: "tier-green", label: "regs-green" },
    ],

    // Row-color tiers for the "Other Committees" export, keyed off Total
    // Paid (not Total Regs — a different metric from the tiers above, and a
    // different set of thresholds/colors). ARGB hex, as Excel expects.
    // This exact scheme (thresholds + colors) is the one already in use for
    // the shared committee report format, so it's kept consistent here.
    committeeTiers: [
      { max: 29, argb: "FFFFD6D6" },
      { max: 49, argb: "FFFFE3C2" },
      { max: 89, argb: "FFFFF3C4" },
      { max: Infinity, argb: "FFD7F2D3" },
    ],

    // Columns rendered in the event-wise table, in order.
    // key = internal field name, label = header text, numeric = right-align/sort-as-number
    eventTableColumns: [
      { key: "eventName", label: "Event Name" },
      { key: "category", label: "Category" },
      { key: "typeOfEvent", label: "Type of Event" },
      { key: "totalAllotted", label: "Total Allotted", numeric: true },
      { key: "internalPaid", label: "Internal Paid", numeric: true },
      { key: "internalRegs", label: "Internal Regs", numeric: true },
      { key: "externalPaid", label: "External Paid", numeric: true },
      { key: "externalRegs", label: "External Regs", numeric: true },
      { key: "totalPaid", label: "Total Paid", numeric: true },
      { key: "totalRegs", label: "Total Regs", numeric: true },
      { key: "amountExclGst", label: "Amount (Excl. GST)", numeric: true },
      { key: "revenueGenerated", label: "Revenue Generated", numeric: true },
      { key: "revenueExclGst", label: "Revenue (Excl. GST)", numeric: true },
    ],

    // Columns written by the Overall Report download when its "Full event
    // details" checkbox is ON — this REPLACES the normal column set above
    // (rather than adding to it) with just the live reg counts plus the
    // exact master-sheet fields requested, in this order. `fromDetail: true`
    // means the value lives on the event row's `.detail` object (parsed
    // from whichever master sheet had it — see DETAIL_FIELD_MATCHERS);
    // everything else already lives directly on the event row.
    detailedOverallColumns: [
      { key: "eventName", label: "Event Name" },
      { key: "internalPaid", label: "Internal Paid" },
      { key: "internalRegs", label: "Internal Regs" },
      { key: "externalPaid", label: "External Paid" },
      { key: "externalRegs", label: "External Regs" },
      { key: "totalPaid", label: "Total Paid" },
      { key: "totalRegs", label: "Total Regs" },
      { key: "eventId", label: "EVENT ID", fromDetail: true },
      { key: "associationName", label: "Association Name" },
      { key: "subCategory", label: "Sub Category" },
      { key: "totalAllotted", label: "Participants" },
      { key: "amountExclGst", label: "Registration Fee (Excluding GST) (INR)" },
      { key: "individualOrTeam", label: "Individual or Team Registering", fromDetail: true },
      { key: "pocName", label: "POC Name", fromDetail: true },
      { key: "pocNo", label: "POC No", fromDetail: true },
      { key: "startDate", label: "Start Date", fromDetail: true },
      { key: "endDate", label: "End Date", fromDetail: true },
      { key: "venue", label: "Venue Alloted", fromDetail: true },
      { key: "isOvernightEvent", label: "Is Overnight Event", fromDetail: true },
      { key: "numberOfDays", label: "Number of Days", fromDetail: true },
      { key: "slotStart", label: "Slot Start", fromDetail: true },
      { key: "slotEnd", label: "Slot End", fromDetail: true },
      { key: "day1Start", label: "Day 1 Start", fromDetail: true },
      { key: "day1End", label: "Day 1 end", fromDetail: true },
      { key: "day2Start", label: "Day 2 Start", fromDetail: true },
      { key: "day2End", label: "Day 2 End", fromDetail: true },
      { key: "day3Start", label: "Day 3 Start", fromDetail: true },
      { key: "day3End", label: "Day 3 End", fromDetail: true },
      { key: "prizeDistribution", label: "prize_distribution", fromDetail: true },
    ],
  };

  // The ex-GST revenue column only means something when the fest's Amount
  // column is GST-inclusive. When it isn't, the column is dropped from the
  // on-screen table here, once, so every reader of CONFIG.eventTableColumns
  // (header, rows, sorting, empty-state colspan) agrees without each needing
  // its own special case.
  if (!EVENT_CONFIG.amountIncludesGst) {
    CONFIG.eventTableColumns = CONFIG.eventTableColumns.filter((c) => c.key !== "revenueExclGst");
  }

  /* ------------------------------------------------------------------ *
   * 2. GENERIC UTILITIES
   * ------------------------------------------------------------------ */

  function normalizeHeader(h) {
    return String(h || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function normalizeEventName(name) {
    return String(name || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  }

  // Known event renames: an event sometimes gets renamed in the master
  // sheet before the Internal/External registration sheets catch up, so a
  // registration row still carries the OLD name while the master sheet only
  // has the NEW one. Left alone, that's a silent mismatch — the event shows
  // up with no capacity/date/category, since master-sheet lookups are keyed
  // by exact normalized name. Add an entry here (normalized old name ->
  // normalized new name) whenever you learn of a rename, and every join
  // against the master catalog (Overall Report, Other Committees Report,
  // etc.) resolves it automatically. The registration row's own event name
  // is still shown as-is everywhere — only the invisible master-catalog
  // lookup is redirected.
  // Starts empty for a new fest. The previous fest's entry
  // ("f1 esports championship" -> "f1 championship") was data about THAT
  // fest's events and has been removed: carrying it forward would merge two
  // Riviera'27 events that merely happened to be named similarly.
  //
  // This list is only for renames hard-coded by a maintainer. Day-to-day
  // renames don't belong here at all — the Merged Events page lets the R&R
  // team link two spellings themselves, with no code change, and it suggests
  // the likely ones it can see in the uploaded data.
  const EVENT_NAME_ALIASES = {};

  // Looks up a registration-side event's master-catalog entry, following
  // EVENT_NAME_ALIASES when the exact normalized name isn't found directly.
  // An event name with punctuation, spacing and case thrown away — used only
  // to recognise the SAME event spelled slightly differently in a master
  // sheet and a registration file ("Neon Smash (MEN)" vs "Neon Smash(MEN)",
  // "VIT RunFest 2026 (MEN)" vs "VIT RUNFEST 2026 MEN", "Hydro Clash
  // (Women)" vs "HYDRO CLASH WOMEN"). In the live files those five pairs
  // alone left 2,859 registrations filed under the wrong category with no
  // capacity, next to five phantom rows showing zero.
  function looseEventKey(eventNameNorm) {
    return String(eventNameNorm || "").replace(/[^a-z0-9]/g, "");
  }

  // Tries every spelling this event is known by — the built-in alias list,
  // the user's own Merged Events, and finally a punctuation-blind match — so
  // a renamed or re-punctuated event still finds its capacity, fee, category
  // and dates under whichever name the master sheet happens to use.
  function lookupMasterEntry(masterCatalog, eventNameNorm) {
    if (masterCatalog[eventNameNorm]) return masterCatalog[eventNameNorm];
    let found = null;
    eventNameAliasSet(eventNameNorm).forEach((n) => {
      if (!found && masterCatalog[n]) found = masterCatalog[n];
    });
    if (found) return found;
    const loose = looseEventKey(eventNameNorm);
    if (!loose) return null;
    Object.keys(masterCatalog).forEach((n) => {
      if (!found && looseEventKey(n) === loose) found = masterCatalog[n];
    });
    return found;
  }

  function toNumber(val) {
    if (val === null || val === undefined || val === "") return { value: 0, ok: true };
    if (typeof val === "number" && !isNaN(val)) return { value: val, ok: true };
    const cleaned = String(val).replace(/,/g, "").trim();
    if (cleaned === "") return { value: 0, ok: true };
    const n = Number(cleaned);
    if (isNaN(n)) return { value: 0, ok: false };
    return { value: n, ok: true };
  }

  // Money actually collected -> the same money net of GST. Rounded to whole
  // rupees, like every other figure in this app.
  function exclGst(amountInclGst) {
    return Math.round((Number(amountInclGst) || 0) / (1 + EVENT_CONFIG.gstRate));
  }

  // Whether to report the second, ex-GST revenue figure at all. True when the
  // fest's Amount column is GST-inclusive (see EVENT_CONFIG.amountIncludesGst):
  // if a fest records ex-GST amounts instead, dividing again would invent a
  // number, so the figure is dropped rather than shown wrong.
  function showsExclGst() {
    return !!EVENT_CONFIG.amountIncludesGst;
  }

  function indianFormat(num) {
    const n = Math.round(Number(num) || 0);
    return n.toLocaleString("en-IN");
  }

  // DD_MM_YY, zero-padded — matches the committee report file-naming convention.
  // Both downloads now name their file after the Report Date (see state.reportDate)
  // rather than the system clock, so re-running a past day's report produces a
  // correctly-dated file name.
  function formatDDMMYY(d) {
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${pad2(d.getDate())}_${pad2(d.getMonth() + 1)}_${pad2(d.getFullYear() % 100)}`;
  }

  // dd/mm/yyyy — the display format used everywhere a date/timestamp is
  // shown directly in the portal's own UI (upload timestamps, "Marked
  // Cancelled" dates, "Generated ..." export footnotes). Written by hand
  // rather than via toLocaleDateString() so it never depends on the
  // browser's own locale guess (which could just as easily show
  // mm/dd/yyyy) — this app always presents dates day-first, matching the
  // DD_MM_YY convention already used in its file names. Note this is
  // separate from formatMasterCell's own en-GB formatting just below (that
  // one already renders dd/mm/yyyy too, coincidentally, since "en-GB" is a
  // day-first locale) and from formatLongDate's spelled-out "26th August
  // 2026" used only inside the Other Committees Report's mail text, which
  // matches a specific reference email format and is left as-is.
  function formatDisplayDate(d) {
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  }
  function formatDisplayDateTime(d) {
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${formatDisplayDate(d)}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function todayISODate() {
    const d = new Date();
    const pad2 = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  // English ordinal suffix (1st, 2nd, 3rd, 4th, 11th-13th, ...) — used for the
  // "PFA updated until {day}{suffix} {Month} {Year}." committee mail text.
  function ordinalSuffix(n) {
    const v = n % 100;
    if (v >= 11 && v <= 13) return "th";
    switch (n % 10) {
      case 1: return "st";
      case 2: return "nd";
      case 3: return "rd";
      default: return "th";
    }
  }

  function formatLongDate(d) {
    const day = d.getDate();
    const month = d.toLocaleString("en-US", { month: "long" });
    const year = d.getFullYear();
    return `${day}${ordinalSuffix(day)} ${month} ${year}`;
  }

  // Excel stores a date as a number of days since 1899-12-30 (its epoch,
  // offset by the well-known 1900 leap-year bug). This converts one to a real
  // Date *without any timezone arithmetic*: the whole-day part is applied
  // through the local Y/M/D constructor, which lands on local midnight in
  // every timezone, and only the within-day remainder is added as elapsed
  // milliseconds.
  //
  // Doing it here rather than letting SheetJS do it (via cellDates) is not
  // pedantry — SheetJS 0.18.5 reconstructs the epoch using the zone's
  // *historical* offset, and India's pre-1942 offset (+05:21:10) carries a
  // sub-minute component that its arithmetic truncates. The result was that
  // in Asia/Kolkata — this fest's own timezone, so every real user — every
  // date cell came back as the *previous* day at 23:59:50: a 30-Aug event
  // read as 29-Aug, which both printed the wrong date in the exported report
  // and made "remove finished events" drop each event a calendar day early.
  // The same code is correct in UTC, which is exactly why it survived
  // testing for so long. See normalizeWorkbookDates below for where this is
  // applied to a freshly-read workbook.
  function excelSerialToDate(serial) {
    if (typeof serial !== "number" || !isFinite(serial)) return null;
    const wholeDays = Math.floor(serial);
    const secondsInDay = Math.round((serial - wholeDays) * 86400);
    const d = new Date(1899, 11, 30);
    d.setDate(d.getDate() + wholeDays);
    const out = new Date(d.getTime() + secondsInDay * 1000);
    return isNaN(out.getTime()) ? null : out;
  }

  // Best-effort conversion of a raw cell value into a real Date, used for the
  // "remove finished events" cutoff. Handles a proper Date (the normal case,
  // once normalizeWorkbookDates has run on the workbook below), an Excel
  // serial number, or a date typed as plain text — including a date string
  // that has survived a JSON round-trip through localStorage, which is how
  // saved master sheets come back on every visit after the one they were
  // uploaded in.
  //
  // The plain-text case needs its own day-first parsing, not JS's native
  // Date(): this app's own file names and every other date shown in it use
  // DD_MM_YY / dd/mm/yyyy order (see formatDDMMYY), matching how the master
  // sheets' own dates get typed when a cell isn't a real Excel date. Native
  // Date() assumes US month-first order instead, which either silently
  // misreads a day-first date (e.g. "05/09/2026" meaning 5 September comes
  // back as 9 May) or rejects it outright once the day exceeds 12 (e.g.
  // "20/08/2026" becomes Invalid Date, and this function's caller then
  // treats the event's end date as unknown and never filters it out even
  // once it's long over) — either way, a text End Date was silently
  // defeating the "remove finished events" checkbox.
  function toDateOrNull(val) {
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    if (typeof val === "number" && !isNaN(val)) {
      return excelSerialToDate(val);
    }
    if (typeof val === "string" && val.trim()) {
      const s = val.trim();

      // Day-first numeric date: DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY,
      // optionally followed by a time ("07/09/2026 10:00", "7-9-2026
      // 09:30:00"). The trailing time is matched and discarded rather than
      // left to fall through to native Date() below: a date+time string is
      // exactly as day-first-ambiguous as a bare one, and letting the native
      // parser have it re-introduced the very month-first misreading this
      // function exists to prevent (e.g. "7/9/2026 10:00" coming back as
      // 9 July, and "20/08/2026 10:00" as Invalid Date). Real master sheets
      // do carry date+time text in the slot columns, so this path is live.
      const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})(?:[\s,]+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?[Mm]\.?)?)?$/);
      if (dmy) {
        const day = Number(dmy[1]), month = Number(dmy[2]), year = Number(dmy[3]);
        if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
          const d = new Date(year, month - 1, day);
          // Guards against a day that doesn't exist in that month (e.g.
          // "31/04/2026") silently rolling over into the next month.
          if (!isNaN(d.getTime()) && d.getMonth() === month - 1) return d;
        }
      }

      // Year-first numeric date: YYYY-MM-DD or YYYY/MM/DD — unambiguous,
      // and what native Date() already parses correctly, but matched
      // explicitly so it's never accidentally caught by the day-first rule
      // above.
      const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[\sT,]+\d{1,2}:\d{2}(?::\d{2})?)?$/);
      if (ymd) {
        const year = Number(ymd[1]), month = Number(ymd[2]), day = Number(ymd[3]);
        const d = new Date(year, month - 1, day);
        if (!isNaN(d.getTime())) return d;
      }

      // Anything else (e.g. "20 Aug 2026", "Aug 20, 2026") has a month name
      // and so is unambiguous — safe to hand to the native parser.
      const d = new Date(s);
      return isNaN(d.getTime()) ? null : d;
    }
    return null;
  }

  // Display formatting for a master-sheet "detail" cell (POC name, venue,
  // dates, day-wise slots, ...): a Date cell becomes a plain dd/mm/yyyy string
  // (or a time-of-day string for a cell that's really just a time, which
  // SheetJS represents as a Date on 30 Dec 1899), everything else becomes
  // trimmed text. This is a display string only — the real Date used for the
  // finished-event cutoff is kept separately (see endDateRaw).
  function formatMasterCell(val) {
    if (val instanceof Date && !isNaN(val.getTime())) {
      // A cell that's really just a time-of-day (no meaningful date part)
      // lands on SheetJS's epoch (30 Dec 1899) — show only the time.
      if (val.getFullYear() <= 1900) {
        return val.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      }
      const timeStr = val.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      // A real calendar date with a non-midnight time (common for per-day
      // slot columns, which often combine both) keeps the time alongside
      // the date rather than silently dropping it.
      const hasTime = val.getHours() !== 0 || val.getMinutes() !== 0;
      return hasTime ? `${val.toLocaleDateString("en-GB")} ${timeStr}` : val.toLocaleDateString("en-GB");
    }
    if (val === null || val === undefined) return "";
    return String(val).trim();
  }

  function fileExtension(fileName) {
    const parts = String(fileName || "").split(".");
    return parts.length > 1 ? parts.pop().toLowerCase() : "";
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* ------------------------------------------------------------------ *
   * 3. LOCAL STORAGE
   * ------------------------------------------------------------------ */

  const Store = {
    get(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw);
      } catch (e) {
        return fallback;
      }
    },
    getText(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        return raw === null ? fallback : raw;
      } catch (e) {
        return fallback;
      }
    },
    set(key, value) {
      try {
        localStorage.setItem(
          key,
          typeof value === "string" ? value : JSON.stringify(value)
        );
        return true;
      } catch (e) {
        return false;
      }
    },
  };

  /* ------------------------------------------------------------------ *
   * 4. COLUMN MATCHING
   *    Finds a column in a parsed sheet by *meaning*, not by exact text
   *    or position — so reordered / slightly renamed headers in future
   *    exports keep working without code changes.
   * ------------------------------------------------------------------ */

  // Each matcher is tried in order; first one that matches a header wins.
  function findHeaderKey(headers, matchers) {
    const normalized = headers.map((h) => ({ raw: h, norm: normalizeHeader(h) }));
    for (const matcher of matchers) {
      for (const h of normalized) {
        if (matcher(h.norm)) return h.raw;
      }
    }
    return null;
  }

  const M = {
    exact: (s) => (norm) => norm === s,
    all: (...subs) => (norm) => subs.every((s) => norm.includes(s)),
    allNot: (subs, nots) => (norm) =>
      subs.every((s) => norm.includes(s)) && !nots.some((n) => norm.includes(n)),
  };

  const REGISTRATION_FIELD_MATCHERS = {
    eventName: [M.exact("event name"), M.all("event", "name")],
    category: [M.exact("category")],
    participationType: [M.exact("event type"), M.all("event", "type")],
    idNumber: [
      M.exact("register number"),
      M.exact("registration id"),
      M.all("register", "number"),
      M.all("registration", "id"),
      M.exact("reg number"),
      M.exact("reg no"),
      M.all("reg", "no"),
    ],
    name: [
      M.exact("student name"),
      M.exact("candidate name"),
      M.exact("participant name"),
      M.exact("name"),
      // Broader fallback for wording this app hasn't seen yet in a real
      // export but is common elsewhere — "Full Name", "Candidate's Name"
      // (the apostrophe normalizes to a space, breaking the exact matches
      // above), "Registrant Name", etc. Two-token combos only, never bare
      // "name" alone, so this can't accidentally grab an unrelated *-Name
      // column (Event Name, College Name, Team Name — each already has its
      // own dedicated field/matcher).
      M.all("full", "name"),
      M.all("candidate", "name"),
      M.all("student", "name"),
      M.all("participant", "name"),
      M.all("registrant", "name"),
    ],
    gender: [M.exact("gender")],
    numParticipants: [
      M.all("number", "participants"),
      M.all("no", "participants"),
      M.exact("participants"),
      M.all("headcount"),
      M.all("team", "size"),
    ],
    amount: [
      M.exact("amount"),
      // Broader fallback for suffixed/prefixed variants ("Amount Paid",
      // "Amount (INR)", "Total Amount", "Fee Amount") that the exact match
      // above misses.
      M.all("amount"),
    ],
    registeredBy: [M.all("registered", "by")],
    invoiceNumber: [M.all("invoice", "number")],
    paymentStatus: [M.all("payment", "status")],
    paymentMode: [M.all("payment", "mode")],
    timestamp: [M.all("registered", "timestamp"), M.exact("timestamp")],
    // Optional — only used by the Participant Mail page's Excel export.
    // Missing on a given file simply means that column is left blank in the
    // export (never a validation error), since not every registration file
    // carries all of these.
    teamName: [M.exact("team name"), M.all("team", "name")],
    teamRegNos: [
      M.all("team", "reg", "no"),
      M.all("team", "reg", "number"),
      M.all("team", "register", "number"),
      M.all("team", "registration", "number"),
      M.all("team", "member", "reg"),
    ],
    grNo: [
      M.exact("gr no"), M.exact("grno"), M.exact("gr number"),
      M.all("gr", "no"), M.all("gr", "number"),
      // Some External registration exports don't carry a separate "GR No"
      // column at all — the "Registration ID" / "Register Number" column
      // (already captured above as idNumber) IS the GR Number, confirmed to
      // be the identical identifier used everywhere else in this app (same
      // as the College Mapping file's header — see COLLEGE_MAP_MATCHERS).
      // Kept after the explicit "gr no"-style patterns above so a dedicated
      // GR No column, when one is present, still takes priority.
      M.exact("registration id"), M.exact("register number"), M.exact("reg number"),
      M.all("registration", "id"), M.all("register", "number"),
      M.exact("reg no"), M.all("reg", "no"),
    ],
    emailId: [
      M.exact("email id"), M.exact("email"), M.all("email"),
      // Broader fallback: some exports label this column "E-Mail", "E Mail
      // ID", "Mail ID", etc. — normalizing hyphens/extra words to spaces
      // breaks the contiguous "email" match above ("e mail" doesn't contain
      // "email"), but "mail" alone still catches every variant seen in
      // practice without risk of colliding with an unrelated column in a
      // registration file.
      M.all("mail"),
      // Confirmed directly by the user: on the External registration sheet
      // this fest actually uses, the participant's email lives under a
      // column literally headed "Registered ID" (distinct from "Registration
      // ID", which is the idNumber/GR No field above) — no "email"/"mail" in
      // the name at all, so it needs its own explicit pattern here.
      M.exact("registered id"), M.all("registered", "id"),
    ],
    teamGrNos: [M.all("team", "gr"), M.all("team", "member", "gr")],
  };

  const REQUIRED_REGISTRATION_FIELDS = [
    "eventName",
    "idNumber",
    "name",
    "numParticipants",
    "amount",
    "paymentStatus",
  ];

  const GENERAL_MASTER_MATCHERS = {
    eventName: [M.exact("event name"), M.all("event", "name")],
    subCategory: [M.all("sub", "categ")],
    associationName: [M.exact("association name"), M.all("association", "name")],
    totalAllotted: [
      M.exact("participants"),
      M.allNot(["participant"], ["proposed"]),
    ],
    fee: [M.all("fee", "exclud"), M.exact("amount")],
  };

  const PREMIUM_MASTER_MATCHERS = {
    eventName: [M.exact("event name"), M.all("event", "name")],
    subCategory: [M.all("sub", "categ")],
    associationName: [M.exact("association name"), M.all("association", "name")],
    registrationLimit: [M.all("registration", "limit")],
    proposedParticipantCount: [M.all("proposed", "participant")],
    registrationType: [M.exact("registration type")],
    fee: [M.all("fee", "exclud"), M.all("reg", "fee")],
  };

  // The Esports Master Sheet is a *category* signal, not a capacity source — per
  // the fest team, it typically lists nothing but event names. Everything
  // beyond Event Name is picked up only as a bonus if it happens to be
  // present (no validation requires it, unlike the Normal/Premium masters).
  const ESPORTS_MASTER_MATCHERS = {
    eventName: [M.exact("event name"), M.all("event", "name")],
    subCategory: [M.all("sub", "categ")],
    associationName: [M.exact("association name"), M.all("association", "name")],
    totalAllotted: [
      M.exact("participants"),
      M.allNot(["participant"], ["proposed"]),
      M.all("registration", "limit"),
    ],
    fee: [M.all("fee", "exclud"), M.exact("amount"), M.all("reg", "fee")],
  };

  // Extra master-sheet fields surfaced only by the Overall Report's "Full
  // event details" checkbox. Tried against whichever sheet (Normal/Premium/
  // Esports) is being parsed, so the same canonical keys work even though
  // the two real master sheets name several of these differently — e.g. the
  // Normal sheet's "Venue Alloted" vs. the Premium sheet's plain "Venue", or
  // "Day 1 Start" vs. "Day 1 Slot Start". A field simply comes back blank
  // for a sheet that has no equivalent column at all (e.g. the Esports
  // Gantt, or Premium's lack of a generic Slot Start/End outside its
  // per-day slots).
  const DETAIL_FIELD_MATCHERS = {
    eventId: [M.exact("event id"), M.all("event", "id")],
    pocName: [M.exact("poc name"), M.all("poc", "name")],
    pocNo: [M.exact("poc no"), M.all("poc", "no")],
    individualOrTeam: [M.all("individual", "team")],
    startDate: [M.exact("start date"), M.all("start", "date")],
    endDate: [M.exact("end date"), M.all("end", "date")],
    venue: [M.all("venue", "alloted"), M.exact("venue")],
    isOvernightEvent: [M.all("overnight")],
    numberOfDays: [M.all("number", "days"), M.all("no", "days")],
    slotStart: [M.allNot(["slot", "start"], ["day"])],
    slotEnd: [M.allNot(["slot", "end"], ["day"])],
    day1Start: [M.all("day", "1", "start")],
    day1End: [M.all("day", "1", "end")],
    day2Start: [M.all("day", "2", "start")],
    day2End: [M.all("day", "2", "end")],
    day3Start: [M.all("day", "3", "start")],
    day3End: [M.all("day", "3", "end")],
    prizeDistribution: [M.all("prize", "distribution")],
  };

  // Resolves each DETAIL_FIELD_MATCHERS field to an actual column in this
  // sheet's headers, once per file (not once per row).
  function buildDetailColMap(headers) {
    const colMap = {};
    Object.keys(DETAIL_FIELD_MATCHERS).forEach((field) => {
      colMap[field] = findHeaderKey(headers, DETAIL_FIELD_MATCHERS[field]);
    });
    return colMap;
  }

  // Extracts one master-sheet row's detail fields into a canonical `detail`
  // object (display strings), plus real Date objects for Start/End Date
  // (`startDateRaw`/`endDateRaw`) used by the finished-event cutoff — kept
  // separate from the display string since that's just text.
  function extractDetailFields(colMap, row) {
    const detail = {};
    Object.keys(colMap).forEach((field) => {
      const col = colMap[field];
      detail[field] = formatMasterCell(col ? row[col] : "");
    });
    detail.startDateRaw = colMap.startDate ? toDateOrNull(row[colMap.startDate]) : null;
    detail.endDateRaw = colMap.endDate ? toDateOrNull(row[colMap.endDate]) : null;
    return detail;
  }

  /* ------------------------------------------------------------------ *
   * 5. WORKBOOK READING (SheetJS)
   * ------------------------------------------------------------------ */

  // Turns every date/time-formatted numeric cell in a freshly-read workbook
  // into a real Date, using excelSerialToDate. This replaces SheetJS's own
  // cellDates option, whose conversion lands a full day early in India (see
  // excelSerialToDate for why). A cell is only converted when its number
  // format actually says it's a date, so a plain number that happens to look
  // like a serial ("Number of Days" = 1, a participant count, a fee) is left
  // strictly alone.
  function normalizeWorkbookDates(wb) {
    if (!wb || !Array.isArray(wb.SheetNames)) return;
    const isDateFormat = (z) => {
      if (z === undefined || z === null || z === "") return false;
      try {
        return !!(XLSX.SSF && XLSX.SSF.is_date && XLSX.SSF.is_date(String(z)));
      } catch (err) {
        return false;
      }
    };
    wb.SheetNames.forEach((sheetName) => {
      const ws = wb.Sheets[sheetName];
      if (!ws) return;
      Object.keys(ws).forEach((addr) => {
        if (addr.charCodeAt(0) === 33) return; // "!ref", "!margins", ... — not cells
        const cell = ws[addr];
        if (!cell || cell.t !== "n" || typeof cell.v !== "number") return;
        if (!isDateFormat(cell.z)) return;
        const d = excelSerialToDate(cell.v);
        if (!d) return;
        cell.t = "d";
        cell.v = d;
      });
    });
  }

  function readFileAsWorkbook(file) {
    return new Promise((resolve, reject) => {
      const ext = fileExtension(file.name);
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read the file. It may be corrupted."));
      reader.onload = (e) => {
        try {
          let wb;
          // cellDates is deliberately OFF, with cellNF on so every cell keeps
          // its number format: date cells are then converted to real Dates by
          // normalizeWorkbookDates below, using this app's own timezone-safe
          // arithmetic instead of SheetJS's (which is a day off in India — see
          // excelSerialToDate). Downstream code still sees Date objects for
          // date cells exactly as before.
          //
          // raw:true stops SheetJS guessing at a CSV text cell that merely
          // looks date-like (e.g. "05/09/2026") and silently turning it into
          // a JS Date using JS's own month-first reading of an ambiguous
          // slash-date — which mis-reads it as 9 May instead of 5 September
          // and bypasses this app's day-first parsing (toDateOrNull), since
          // by then it's no longer a string. With raw:true a plain CSV cell
          // stays exactly the text it was typed as (or a genuine number).
          if (ext === "csv") {
            wb = XLSX.read(e.target.result, { type: "string", cellDates: false, cellNF: true, raw: true });
          } else {
            wb = XLSX.read(e.target.result, { type: "array", cellDates: false, cellNF: true, raw: true });
          }
          normalizeWorkbookDates(wb);
          resolve(wb);
        } catch (err) {
          reject(new Error("This file could not be parsed as Excel/CSV. It may be corrupted or in an unsupported format."));
        }
      };
      if (ext === "csv") {
        reader.readAsText(file);
      } else {
        reader.readAsArrayBuffer(file);
      }
    });
  }

  // Returns the first sheet whose header row satisfies `headerTest(headers)`.
  // Returns null if none match.
  // A master sheet that parses to zero events is always a bug, never a
  // legitimate empty file — most often because the sheet's used range starts
  // on a blank row, which makes the header row this app detected disagree
  // with the keys SheetJS puts on each row object, so every lookup misses.
  // Failing loudly beats silently treating every event as "not in any master
  // sheet" (no capacity, no fee, no dates, category "Events").
  function assertMasterParsedSomething(events, file, match) {
    if (Object.keys(events).length) return;
    throw new Error(
      `"${file.name}" (sheet "${match.sheetName}") has the expected column headers but no readable event rows. ` +
      `If the sheet starts with a blank row above the headers, delete that row and re-upload.`
    );
  }

  function findMatchingSheet(workbook, headerTest) {
    for (const sheetName of workbook.SheetNames) {
      const ws = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", blankrows: false });
      if (!rows.length) continue;
      const headers = rows[0].map((h) => String(h || ""));
      if (headerTest(headers)) {
        return { sheetName, headers, ws };
      }
    }
    return null;
  }

  function sheetRowsAsObjects(ws) {
    return XLSX.utils.sheet_to_json(ws, { defval: "", raw: true });
  }

  // For team registrations, both the Internal and External export formats
  // append the team members' IDs as extra trailing columns beyond the named
  // header — never under a named "Team Reg Nos"/"Team GR Nos" column.
  // SheetJS's object-mode sheet_to_json (used by sheetRowsAsObjects above)
  // auto-keys those trailing cells "__EMPTY", "__EMPTY_1", "__EMPTY_2", ...
  // in column order. The full team (row's own ID included, once) is listed
  // here, in ascending ID order — NOT with the row's own ID reliably first;
  // confirmed against real production files, the row's own ID can land
  // anywhere in the list depending on how it compares to its teammates'
  // (caller is responsible for filtering out whichever value actually
  // equals the row's own ID, not just dropping the first entry). This pulls
  // the raw values out, in order, as plain trimmed strings.
  function extractTrailingRowValues(rawRow) {
    const keys = Object.keys(rawRow).filter((k) => /^__EMPTY(_\d+)?$/.test(k));
    keys.sort((a, b) => {
      const na = a === "__EMPTY" ? 0 : parseInt(a.slice("__EMPTY_".length), 10);
      const nb = b === "__EMPTY" ? 0 : parseInt(b.slice("__EMPTY_".length), 10);
      return na - nb;
    });
    return keys.map((k) => String(rawRow[k] ?? "").trim()).filter(Boolean);
  }

  /* ------------------------------------------------------------------ *
   * 6. PARSERS
   * ------------------------------------------------------------------ */

  function validateExtension(file) {
    const ext = fileExtension(file.name);
    if (!["xlsx", "xls", "csv"].includes(ext)) {
      throw new Error(
        `"${file.name}" is not a supported file type. Please upload an .xlsx, .xls, or .csv file.`
      );
    }
  }

  // Headcount for one registration row: a blank or unreadable cell means
  // "unknown", and a registration is at least one person, so it becomes 1;
  // an explicitly recorded 0 is left as 0 rather than being rounded up.
  function numParticipantsFor(rawValue, parsed) {
    const isBlank = rawValue === null || rawValue === undefined || String(rawValue).trim() === "";
    if (isBlank || !parsed.ok) return 1;
    return parsed.value;
  }

  async function parseRegistrationFile(file, sourceLabel) {
    validateExtension(file);
    const wb = await readFileAsWorkbook(file);

    // Minimal criterion for picking a sheet: it must have an Event Name
    // column. We then check exactly which required fields are missing so
    // the error message can name them precisely, instead of a vague
    // "couldn't find the right sheet" message.
    const match = findMatchingSheet(wb, (headers) => {
      return !!findHeaderKey(headers, REGISTRATION_FIELD_MATCHERS.eventName);
    });

    if (!match) {
      throw new Error(
        `Could not find any sheet in "${file.name}" with an "Event Name" column. ` +
        `Please check this is a registration export.`
      );
    }

    const headers = match.headers;
    const colMap = {};
    const missingLabels = {
      eventName: "Event Name",
      idNumber: "Register Number / Registration ID",
      name: "Student Name / Candidate Name",
      numParticipants: "Number of Participants",
      amount: "Amount",
      paymentStatus: "Payment Status",
    };
    const missing = [];
    for (const field of Object.keys(REGISTRATION_FIELD_MATCHERS)) {
      const key = findHeaderKey(headers, REGISTRATION_FIELD_MATCHERS[field]);
      colMap[field] = key;
      if (REQUIRED_REGISTRATION_FIELDS.includes(field) && !key) {
        missing.push(missingLabels[field] || field);
      }
    }
    if (missing.length) {
      throw new Error(
        `"${file.name}" (sheet "${match.sheetName}") is missing required column(s): ${missing.join(", ")}. ` +
        `Columns found in this sheet: ${headers.filter(Boolean).join(", ")}`
      );
    }

    const rawRows = sheetRowsAsObjects(match.ws);
    const rows = [];
    let numericWarnings = 0;

    rawRows.forEach((r, idx) => {
      const eventName = String(r[colMap.eventName] ?? "").trim();
      if (!eventName) return; // skip blank rows

      const numP = toNumber(r[colMap.numParticipants]);
      const amt = toNumber(r[colMap.amount]);
      if (!numP.ok || !amt.ok) numericWarnings++;

      // Named team-ID columns essentially never exist in real exports (see
      // extractTrailingRowValues above) — when there's no such column, fall
      // back to the trailing unnamed columns instead. Those columns list
      // every team member's ID (the row's own ID included, once) but NOT
      // reliably with the row's own ID first — confirmed against real
      // production files, they're just listed in ascending ID order, so the
      // row's own ID can land anywhere in the list depending on how it
      // compares to its teammates' IDs. Dropping index 0 unconditionally
      // (an earlier version of this logic) silently lost a real teammate
      // whenever the primary registrant wasn't the lowest-sorting ID in the
      // team. Filtering out whatever actually equals the row's own ID is
      // correct regardless of position. Which field the fallback feeds
      // depends on this file's source, matching how the named columns are
      // split (teamRegNos for Internal, teamGrNos for External).
      const namedTeamRegNos = colMap.teamRegNos ? String(r[colMap.teamRegNos] ?? "").trim() : "";
      const namedTeamGrNos = colMap.teamGrNos ? String(r[colMap.teamGrNos] ?? "").trim() : "";
      let fallbackTeamIdsStr = "";
      if (!namedTeamRegNos && !namedTeamGrNos) {
        // External's own identity for team purposes is its GR No (grNo) when
        // present, same field Participant Mail's team expansion keys off of
        // (expandTeamRows(external, "grNo", ...)) — falling back to idNumber
        // only if this file has no separate GR No column at all. Internal
        // always uses idNumber (Register Number).
        const ownIdRaw = sourceLabel === "external"
          ? String(r[colMap.grNo] ?? r[colMap.idNumber] ?? "").trim()
          : String(r[colMap.idNumber] ?? "").trim();
        const ownIdNorm = ownIdRaw.toUpperCase();
        const trailing = extractTrailingRowValues(r);
        const teammatesOnly = trailing.filter((v) => v.toUpperCase() !== ownIdNorm);
        fallbackTeamIdsStr = teammatesOnly.join(",");
      }

      rows.push({
        source: sourceLabel,
        rowIndex: idx,
        eventName,
        eventNameNorm: normalizeEventName(eventName),
        subCategory: colMap.category ? String(r[colMap.category] ?? "").trim() : "",
        participationType: colMap.participationType ? String(r[colMap.participationType] ?? "").trim() : "",
        idNumber: String(r[colMap.idNumber] ?? "").trim(),
        name: String(r[colMap.name] ?? "").trim(),
        gender: colMap.gender ? String(r[colMap.gender] ?? "").trim() : "",
        // A genuine 0 stays 0 — only a blank or unreadable count falls back
        // to 1 (a registration row represents at least one person). The old
        // `|| 1` also rewrote real zeros, inflating headcounts.
        numParticipants: numParticipantsFor(r[colMap.numParticipants], numP),
        amount: amt.value,
        registeredBy: colMap.registeredBy ? String(r[colMap.registeredBy] ?? "").trim() : "",
        invoiceNumber: colMap.invoiceNumber ? String(r[colMap.invoiceNumber] ?? "").trim() : "",
        paymentStatus: colMap.paymentStatus ? String(r[colMap.paymentStatus] ?? "").trim() : "",
        paymentMode: colMap.paymentMode ? String(r[colMap.paymentMode] ?? "").trim() : "",
        timestamp: colMap.timestamp ? String(r[colMap.timestamp] ?? "").trim() : "",
        teamName: colMap.teamName ? String(r[colMap.teamName] ?? "").trim() : "",
        teamRegNos: namedTeamRegNos || (sourceLabel === "internal" ? fallbackTeamIdsStr : ""),
        grNo: colMap.grNo ? String(r[colMap.grNo] ?? "").trim() : "",
        emailId: colMap.emailId ? String(r[colMap.emailId] ?? "").trim() : "",
        teamGrNos: namedTeamGrNos || (sourceLabel === "external" ? fallbackTeamIdsStr : ""),
      });
    });

    if (!rows.length) {
      throw new Error(`"${file.name}" was read successfully but contains no data rows.`);
    }

    const warnings = [];
    if (numericWarnings > 0) {
      warnings.push(
        `${numericWarnings} row(s) in "${file.name}" had a non-numeric Amount or Number of Participants value; they were treated as 0/1.`
      );
    }

    return { rows, warnings, sheetName: match.sheetName };
  }

  async function parseGeneralMasterFile(file) {
    validateExtension(file);
    const wb = await readFileAsWorkbook(file);
    const match = findMatchingSheet(wb, (headers) => {
      return !!findHeaderKey(headers, GENERAL_MASTER_MATCHERS.eventName);
    });
    if (!match) {
      throw new Error(
        `Could not find any sheet in "${file.name}" with an "Event Name" column.`
      );
    }
    const headers = match.headers;
    const colMap = {};
    for (const field of Object.keys(GENERAL_MASTER_MATCHERS)) {
      colMap[field] = findHeaderKey(headers, GENERAL_MASTER_MATCHERS[field]);
    }
    if (!colMap.totalAllotted && !colMap.fee) {
      throw new Error(
        `"${file.name}" (sheet "${match.sheetName}") has an Event Name column but no recognizable capacity ` +
        `("Participants") or fee ("...Fee (Excluding GST)...") column. Columns found: ${headers.filter(Boolean).join(", ")}`
      );
    }

    const detailColMap = buildDetailColMap(headers);
    const rawRows = sheetRowsAsObjects(match.ws);
    const events = {};
    let unreadableFees = 0;
    rawRows.forEach((r) => {
      const eventName = String(r[colMap.eventName] ?? "").trim();
      if (!eventName) return;
      const norm = normalizeEventName(eventName);
      const allotted = colMap.totalAllotted ? toNumber(r[colMap.totalAllotted]) : { value: null, ok: true };
      const fee = colMap.fee ? toNumber(r[colMap.fee]) : { value: null, ok: true };
      // A blank or unparseable fee cell is UNKNOWN, not ₹0 — toNumber
      // reports 0 with ok:false for "Rs. 250", "250/-" or an empty cell, and
      // taking that at face value labelled a ₹250 event as "Free" at ₹0.
      // Same for capacity: unknown stays null so it exports blank rather
      // than as a deliberate allotment of zero.
      const feeValue = colMap.fee && fee.ok ? fee.value : null;
      const allottedValue = colMap.totalAllotted && allotted.ok ? allotted.value : null;
      if (colMap.fee && !fee.ok) unreadableFees++;
      events[norm] = {
        eventName,
        subCategory: colMap.subCategory ? String(r[colMap.subCategory] ?? "").trim() : "",
        associationName: colMap.associationName ? String(r[colMap.associationName] ?? "").trim() : "",
        totalAllotted: allottedValue,
        fee: feeValue,
        registrationType: feeValue === 0 ? "Free" : feeValue > 0 ? "Paid" : null,
        source: "general",
        detail: extractDetailFields(detailColMap, r),
      };
    });

    assertMasterParsedSomething(events, file, match);

    return {
      meta: {
        fileName: file.name,
        uploadedAt: new Date().toISOString(),
        rowCount: Object.keys(events).length,
        sheetName: match.sheetName,
        unreadableFees,
      },
      events,
    };
  }

  async function parsePremiumMasterFile(file) {
    validateExtension(file);
    const wb = await readFileAsWorkbook(file);
    const match = findMatchingSheet(wb, (headers) => {
      return !!findHeaderKey(headers, PREMIUM_MASTER_MATCHERS.eventName);
    });
    if (!match) {
      throw new Error(
        `Could not find any sheet in "${file.name}" with an "Event Name" column. ` +
        `(This workbook may have several tabs — make sure one of them has an Event Name column.)`
      );
    }
    const headers = match.headers;
    const colMap = {};
    for (const field of Object.keys(PREMIUM_MASTER_MATCHERS)) {
      colMap[field] = findHeaderKey(headers, PREMIUM_MASTER_MATCHERS[field]);
    }
    if (!colMap.registrationLimit && !colMap.proposedParticipantCount && !colMap.registrationType && !colMap.fee) {
      throw new Error(
        `"${file.name}" (sheet "${match.sheetName}") has an Event Name column but none of Registration Limit / ` +
        `Proposed Participant Count / Registration Type / Fee (Excluding GST). Columns found: ${headers.filter(Boolean).join(", ")}`
      );
    }

    const detailColMap = buildDetailColMap(headers);
    const rawRows = sheetRowsAsObjects(match.ws);
    const events = {};
    rawRows.forEach((r) => {
      const eventName = String(r[colMap.eventName] ?? "").trim();
      if (!eventName) return;
      const norm = normalizeEventName(eventName);
      const limit = colMap.registrationLimit ? toNumber(r[colMap.registrationLimit]) : { value: null };
      const prop = colMap.proposedParticipantCount ? toNumber(r[colMap.proposedParticipantCount]) : { value: null };
      const fee = colMap.fee ? toNumber(r[colMap.fee]) : { value: null };
      let totalAllotted = null;
      if (limit.value !== null && limit.value !== 0 && !isNaN(limit.value)) totalAllotted = limit.value;
      else if (prop.value !== null && !isNaN(prop.value) && prop.value !== 0) totalAllotted = prop.value;

      events[norm] = {
        eventName,
        subCategory: colMap.subCategory ? String(r[colMap.subCategory] ?? "").trim() : "",
        associationName: colMap.associationName ? String(r[colMap.associationName] ?? "").trim() : "",
        totalAllotted,
        fee: colMap.fee ? fee.value : null,
        registrationType: colMap.registrationType ? String(r[colMap.registrationType] ?? "").trim() || null : null,
        source: "premium",
        detail: extractDetailFields(detailColMap, r),
      };
    });

    assertMasterParsedSomething(events, file, match);

    return {
      meta: {
        fileName: file.name,
        uploadedAt: new Date().toISOString(),
        rowCount: Object.keys(events).length,
        sheetName: match.sheetName,
      },
      events,
    };
  }

  // The Esports Master Sheet: just the list of events the Esports team is hosting.
  // Only an Event Name column is required — no capacity/fee validation,
  // since this file's whole job is naming which events count as "Esports",
  // not supplying numbers (those still come from the registration files,
  // same as every other event).
  async function parseEsportsMasterFile(file) {
    validateExtension(file);
    const wb = await readFileAsWorkbook(file);
    const match = findMatchingSheet(wb, (headers) => {
      return !!findHeaderKey(headers, ESPORTS_MASTER_MATCHERS.eventName);
    });
    if (!match) {
      throw new Error(
        `Could not find any sheet in "${file.name}" with an "Event Name" column. ` +
        `(This should just be the list of events the Esports team is hosting — an Event Name column is all it needs.)`
      );
    }
    const headers = match.headers;
    const colMap = {};
    for (const field of Object.keys(ESPORTS_MASTER_MATCHERS)) {
      colMap[field] = findHeaderKey(headers, ESPORTS_MASTER_MATCHERS[field]);
    }

    const detailColMap = buildDetailColMap(headers);
    const rawRows = sheetRowsAsObjects(match.ws);
    const events = {};
    rawRows.forEach((r) => {
      const eventName = String(r[colMap.eventName] ?? "").trim();
      if (!eventName) return;
      const norm = normalizeEventName(eventName);
      const allotted = colMap.totalAllotted ? toNumber(r[colMap.totalAllotted]) : { value: null, ok: true };
      const fee = colMap.fee ? toNumber(r[colMap.fee]) : { value: null, ok: true };
      events[norm] = {
        eventName,
        subCategory: colMap.subCategory ? String(r[colMap.subCategory] ?? "").trim() : "",
        associationName: colMap.associationName ? String(r[colMap.associationName] ?? "").trim() : "",
        totalAllotted: colMap.totalAllotted ? allotted.value : null,
        fee: colMap.fee ? fee.value : null,
        registrationType: fee.value === 0 ? "Free" : fee.value > 0 ? "Paid" : null,
        source: "esports",
        detail: extractDetailFields(detailColMap, r),
      };
    });

    if (!Object.keys(events).length) {
      throw new Error(
        `"${file.name}" (sheet "${match.sheetName}") was read successfully, but no event names were found in it.`
      );
    }

    return {
      meta: {
        fileName: file.name,
        uploadedAt: new Date().toISOString(),
        rowCount: Object.keys(events).length,
        sheetName: match.sheetName,
      },
      events,
    };
  }

  /* ------------------------------------------------------------------ *
   * 7. DUPLICATE DETECTION
   * ------------------------------------------------------------------ */

  function detectDuplicates(rows) {
    const exactSeen = new Map();
    const idSeen = new Map();
    let exactDuplicateCount = 0;
    const idDuplicateGroups = new Set();

    rows.forEach((r) => {
      const exactKey = [
        r.eventNameNorm, r.idNumber, r.name, r.numParticipants, r.amount, r.paymentStatus,
      ].join("||");
      exactSeen.set(exactKey, (exactSeen.get(exactKey) || 0) + 1);

      if (r.idNumber) {
        const idKey = r.eventNameNorm + "::" + r.idNumber.toLowerCase();
        idSeen.set(idKey, (idSeen.get(idKey) || 0) + 1);
      }
    });

    exactSeen.forEach((count) => {
      if (count > 1) exactDuplicateCount += count - 1;
    });
    let idDuplicateExtraRows = 0;
    idSeen.forEach((count, key) => {
      if (count > 1) {
        idDuplicateGroups.add(key);
        idDuplicateExtraRows += count - 1;
      }
    });

    return {
      exactDuplicateCount,
      idDuplicateGroupCount: idDuplicateGroups.size,
      idDuplicateExtraRows,
    };
  }

  /* ------------------------------------------------------------------ *
   * 8. COMPUTE — dashboards & event-wise report
   * ------------------------------------------------------------------ */

  // Total splits into exactly three non-overlapping buckets: free (nothing
  // to pay), paid (money actually received), and pending (owes money, hasn't
  // paid — including "Invoice Generated", which is a raised invoice, not a
  // payment). Free is tested FIRST: a ₹0 row marked "Paid" is a free
  // registration, not revenue. Previously paid and free were independent
  // tests, so such a row was counted in both and `pending` had to be clamped
  // at 0 to hide the resulting negative — which silently swallowed genuinely
  // pending registrations.
  function computeDashboard(rows) {
    let total = 0, paid = 0, free = 0, pending = 0, revenue = 0;
    rows.forEach((r) => {
      // countFor is the headcount normally, or 1 team for an event on the
      // Team-Count Events list. Revenue is always real money, never a count.
      const n = countFor(r);
      total += n;
      if (r.amount === 0) {
        free += n;
      } else if (r.paymentStatus.trim().toLowerCase() === "paid") {
        paid += n;
        revenue += r.amount;
      } else {
        pending += n;
      }
    });
    return { total, paid, free, pending, revenue };
  }

  // Merges one event's "detail" object from two sources: `overlay`'s
  // non-blank fields win, falling back to `base`'s value only when overlay
  // truly has nothing for that field (undefined, null, or ""). This is the
  // same "don't let a blank cell in one file hide a good value from the
  // other" rule already used for Association Name, generalized to every
  // detail field (Venue Alloted/Venue, Day N Start/Slot Start, etc.).
  function mergeDetail(base, overlay) {
    const keys = new Set([
      ...(base ? Object.keys(base) : []),
      ...(overlay ? Object.keys(overlay) : []),
    ]);
    const out = {};
    keys.forEach((k) => {
      const ov = overlay ? overlay[k] : undefined;
      const bv = base ? base[k] : undefined;
      const ovEmpty = ov === undefined || ov === null || ov === "";
      out[k] = ovEmpty ? bv : ov;
    });
    return out;
  }

  function buildMasterCatalog(generalEvents, premiumEvents, esportsEvents) {
    const catalog = {};
    Object.assign(catalog, generalEvents || {});
    // Premium master takes precedence for fee/registrationType/subCategory
    // when the same event appears in both. Total Allotted is a special
    // case: use whichever of the two values is larger (rather than blindly
    // preferring one file), since either master could be the stale one.
    Object.keys(premiumEvents || {}).forEach((k) => {
      const generalEntry = catalog[k];
      const premiumEntry = premiumEvents[k];
      let totalAllotted = premiumEntry.totalAllotted;
      if (generalEntry) {
        const g = generalEntry.totalAllotted;
        const p = premiumEntry.totalAllotted;
        if (g !== null && g !== undefined && p !== null && p !== undefined) {
          totalAllotted = Math.max(g, p);
        } else if (p === null || p === undefined) {
          totalAllotted = g;
        }
      }
      // Association Name: prefer whichever sheet actually has it filled in
      // (a blank cell in one master shouldn't blank out a good value from
      // the other), premium winning only when both are present.
      let associationName = premiumEntry.associationName;
      if (!associationName && generalEntry && generalEntry.associationName) {
        associationName = generalEntry.associationName;
      }
      const detail = mergeDetail(generalEntry && generalEntry.detail, premiumEntry.detail);
      catalog[k] = { ...premiumEntry, totalAllotted, associationName, detail };
    });

    // Esports Master Sheet is a *category* signal only — per the fest team, it
    // typically has nothing but event names, no capacity/fee columns — so
    // it's merged in last and only flips `source` to "esports" (Category
    // wins here over whatever Normal/Premium said), while keeping whatever
    // capacity/fee/association data those sheets already supplied. If an
    // event is in the Esports Master Sheet only, its own (likely blank) fields are
    // used as-is, same shape as the other two sources.
    Object.keys(esportsEvents || {}).forEach((k) => {
      const existing = catalog[k];
      const esportsEntry = esportsEvents[k];
      catalog[k] = existing ? { ...existing, source: "esports" } : { ...esportsEntry };
    });

    return catalog;
  }

  // Category is derived purely from which master sheet(s) the event was
  // found in — the Esports Master Sheet wins "Esports" over everything else, then
  // the Premium Events Master Sheet wins "Premium", and everything left
  // (found only in the Normal Events Master Sheet, or not found in any of
  // them) is "Normal". There is no manual override list.
  function classifyCategory(master) {
    if (master && master.source === "esports") return "Esports";
    if (master && master.source === "premium") return "Premium";
    return "Normal";
  }

  // Same 3-way split as classifyCategory, but using the Other Committees
  // report's own label convention ("Pre-Events" / "Events") for the two
  // categories that convention already covers, plus "Esports" as the new
  // third label — there's no established precedent for it in the reference
  // format, so it's spelled out plainly.
  // With no premium master uploaded there is no basis for calling anything
  // "Events" as opposed to "Pre-Events", so the cell is left blank rather
  // than defaulting to a label that would be wrong for every pre-event —
  // the standing rule is "no premium list → leave blank, never default to
  // 'Events'".
  function committeeCategoryLabel(master, hasPremiumList) {
    if (master && master.source === "esports") return "Esports";
    if (master && master.source === "premium") return "Pre-Events";
    if (!hasPremiumList) return "";
    return "Events";
  }

  function getRegsTier(totalRegs) {
    for (const tier of CONFIG.regsTiers) {
      if (totalRegs <= tier.max) return tier;
    }
    return CONFIG.regsTiers[CONFIG.regsTiers.length - 1];
  }

  // "Finished as of that day" — calendar-day comparison only (time of day is
  // ignored, so an event ending ON the Report Date still counts as ongoing
  // that day, not finished). An event whose End Date can't be determined at
  // all (not in any master sheet, or the sheet has no End Date for it) is
  // kept rather than guessed away — there's no evidence it's actually done.
  function isEventFinished(row, reportDate) {
    // endDateRaw is a real Date in the session the master sheet was uploaded
    // in, but a saved master sheet is persisted with JSON.stringify, which
    // turns every Date into an ISO *string*. Requiring `instanceof Date` here
    // therefore made this return false for every event on every later visit —
    // silently disabling "remove finished events" in exactly the normal daily
    // flow, where the master sheet is reused rather than re-uploaded. Parsing
    // through toDateOrNull accepts the Date, the revived string, and a raw
    // Excel serial alike.
    const end = toDateOrNull(row.endDateRaw);
    if (!end) return false;
    const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    const refDay = new Date(reportDate.getFullYear(), reportDate.getMonth(), reportDate.getDate());
    return endDay.getTime() < refDay.getTime();
  }

  // The event universe is the union of both registration files AND the
  // capacity source (the master sheets) — an event that exists in a master
  // sheet but has no registrations yet still gets a row, with blank paid
  // columns. Without this, the one event the committee most needs to see (a
  // scheduled event nobody has signed up for) is the one silently missing
  // from every report. Registration rows are added first, so an event that
  // does have registrations keeps its registration-file spelling as the
  // display name; only genuinely unregistered events come in under their
  // master-sheet name.
  function seedMasterOnlyEvents(byEvent, masterCatalog, ensure) {
    if (!masterCatalog) return;
    Object.keys(masterCatalog).forEach((norm) => {
      const master = masterCatalog[norm];
      if (!master) return;
      // An alias links the master-sheet spelling and the registration-file
      // spelling of the SAME event; seeding this one when the other is
      // already here would list one event twice. Checking only
      // EVENT_NAME_ALIASES[norm] caught just one direction of that link —
      // the alias list is keyed by the REGISTRATION-file spelling, so a
      // master name that is some registration name's alias target (e.g.
      // master "F1 Championship", registrations "F1 ESports Championship")
      // sailed straight past the guard and was seeded as a second,
      // 0-registration copy of an event that had 56 registrations, with the
      // same capacity counted twice. eventNameAliasSet covers every spelling
      // of the event in both directions.
      const names = eventNameAliasSet(norm);
      let alreadyPresent = false;
      names.forEach((n) => { if (byEvent[n]) alreadyPresent = true; });
      // Also skip when an event already here is the same name with different
      // punctuation, spacing or case — seeding it would add a phantom
      // zero-registration twin of an event that is already in the report
      // (which is exactly what the Esports sheet's spellings were doing to
      // VIT RunFest, Neon Smash and Hydro Clash). Only ever skips seeding a
      // master-sheet event that has no registrations of its own, so this can
      // never quietly combine two events that both have sign-ups — that
      // stays a decision for the Merged Events page.
      if (!alreadyPresent) {
        const loose = looseEventKey(norm);
        if (loose && Object.keys(byEvent).some((n) => looseEventKey(n) === loose)) alreadyPresent = true;
      }
      if (alreadyPresent) return;
      // A merged event is seeded under the name the user chose to keep, so
      // it can't come in a second time under one of its other spellings.
      ensure(canonicalNormFor(norm), canonicalNameFor(norm, master.eventName || norm));
    });
  }

  function buildEventWiseReport(internalRows, externalRows, masterCatalog) {
    const byEvent = {};

    function ensure(norm, displayName) {
      if (!byEvent[norm]) {
        byEvent[norm] = {
          eventNameNorm: norm,
          eventName: displayName,
          internal: [],
          external: [],
        };
      }
      return byEvent[norm];
    }

    // Registration rows are filed under the event's canonical name, so two
    // spellings the user has merged land on ONE row with their counts added
    // together, instead of two rows each holding half the event.
    internalRows.forEach((r) => {
      ensure(canonicalNormFor(r.eventNameNorm), canonicalNameFor(r.eventNameNorm, r.eventName)).internal.push(r);
    });
    externalRows.forEach((r) => {
      ensure(canonicalNormFor(r.eventNameNorm), canonicalNameFor(r.eventNameNorm, r.eventName)).external.push(r);
    });
    seedMasterOnlyEvents(byEvent, masterCatalog, ensure);

    const result = [];
    Object.values(byEvent).forEach((ev) => {
      const master = lookupMasterEntry(masterCatalog, ev.eventNameNorm);

      const internalDash = computeDashboard(ev.internal);
      const externalDash = computeDashboard(ev.external);

      // Internal/External Paid & Regs always stay the real, unadjusted
      // per-source numbers (see the Count Adjustments comment above
      // countFor) — only the combined Total Paid/Total Regs move for an
      // event with a manual Count Adjustment, so the two may legitimately
      // not add up for those events; countAdjustedFootnote() discloses it.
      const totalPaid = adjustedCount(ev.eventNameNorm, internalDash.paid + externalDash.paid);
      const totalRegs = adjustedCount(ev.eventNameNorm, internalDash.total + externalDash.total);

      const allRows = ev.internal.concat(ev.external);
      const revenueGenerated = allRows.reduce((sum, r) => {
        return sum + (r.paymentStatus.trim().toLowerCase() === "paid" ? r.amount : 0);
      }, 0);

      let typeOfEvent;
      if (master && master.registrationType) {
        typeOfEvent = master.registrationType;
      } else if (master && master.fee !== null && master.fee !== undefined) {
        typeOfEvent = master.fee > 0 ? "Paid" : "Free";
      } else {
        const anyPaidAmount = allRows.some((r) => r.amount > 0);
        typeOfEvent = allRows.length ? (anyPaidAmount ? "Paid" : "Free") : "Unknown";
      }

      // null (exported as a blank cell), never 0 — "we don't know this
      // event's capacity" and "this event has a capacity of zero" are
      // different facts, and the committee report already distinguishes
      // them. Exporting 0 here made 29 real events, one of them with 369
      // registrations, look deliberately allotted nothing.
      const totalAllotted = master && master.totalAllotted !== null && master.totalAllotted !== undefined
        ? master.totalAllotted
        : null;
      const amountExclGst = master && master.fee !== null && master.fee !== undefined
        ? master.fee
        : null;

      const tier = getRegsTier(totalRegs);

      result.push({
        eventName: ev.eventName,
        eventNameNorm: ev.eventNameNorm,
        associationName: master && master.associationName ? master.associationName : "",
        subCategory: master && master.subCategory ? master.subCategory : "",
        detail: (master && master.detail) || {},
        endDateRaw: (master && master.detail && master.detail.endDateRaw) || null,
        category: classifyCategory(master),
        typeOfEvent,
        totalAllotted,
        // Flags "capacity genuinely unknown" — true whether the event isn't
        // in any master sheet at all, or it is (e.g. only in the Esports
        // Gantt, which doesn't carry a capacity column) but no allotment
        // figure could be found for it.
        notInMaster: !(master && master.totalAllotted !== null && master.totalAllotted !== undefined),
        internalPaid: internalDash.paid,
        internalRegs: internalDash.total,
        externalPaid: externalDash.paid,
        externalRegs: externalDash.total,
        totalPaid,
        totalRegs,
        amountExclGst,
        revenueGenerated,
        revenueExclGst: exclGst(revenueGenerated),
        regsTierClass: tier.cls,
      });
    });

    result.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return result;
  }

  // Builds the simplified report shared with other committees: just
  // Category / Event Name / Internal Paid / External Paid / Total Paid /
  // Total Allotted — no fees, no revenue. Two rules make this different
  // from the full event-wise report above:
  //  1. A "Paid" cell is blank (not 0) when the event has no rows at all in
  //     that source file — 0 means "nobody paid", blank means "no data".
  //  2. For an event that is entirely free (Amount is 0 on every row of it,
  //     in that source), there's no one to mark "Paid" against, so the
  //     Not-Paid headcount is used instead as the attendance figure.
  function buildCommitteeReport(internalRows, externalRows, masterCatalog) {
    const byEvent = {};

    function ensure(norm, displayName) {
      if (!byEvent[norm]) {
        byEvent[norm] = { eventNameNorm: norm, eventName: displayName, internal: [], external: [] };
      }
      return byEvent[norm];
    }
    // Same canonical-name grouping as the Event-wise Report, so a merged
    // event is one row here too.
    internalRows.forEach((r) => {
      ensure(canonicalNormFor(r.eventNameNorm), canonicalNameFor(r.eventNameNorm, r.eventName)).internal.push(r);
    });
    externalRows.forEach((r) => {
      ensure(canonicalNormFor(r.eventNameNorm), canonicalNameFor(r.eventNameNorm, r.eventName)).external.push(r);
    });
    seedMasterOnlyEvents(byEvent, masterCatalog, ensure);

    function effectivePaid(rowsForSource) {
      if (!rowsForSource.length) return null; // event not present in this source at all
      const allFree = rowsForSource.every((r) => r.amount === 0);
      // A free event has nothing to mark "Paid" against, so everyone who
      // registered counts as attending. Previously this counted only rows
      // whose status was literally "Not Paid", which silently dropped
      // anyone on a free event whose status happened to be "Invoice
      // Generated" (233 such rows exist in the real exports) or "Paid"
      // with a ₹0 amount — registered people erased from the committee's
      // headcount, in the one case where no status can mean anything.
      if (allFree) {
        return rowsForSource.reduce((sum, r) => sum + countFor(r), 0);
      }
      return rowsForSource.reduce((sum, r) => {
        return sum + (r.paymentStatus.trim().toLowerCase() === "paid" ? countFor(r) : 0);
      }, 0);
    }

    // "Is there a premium master at all?" — decided from the uploaded file,
    // not from whether any event happens to be premium, so an uploaded-but-
    // all-non-premium list still yields "Events" rather than blanks.
    const hasPremiumList = !!(state.masterPremium && state.masterPremium.events);

    const result = [];
    Object.values(byEvent).forEach((ev) => {
      const master = lookupMasterEntry(masterCatalog, ev.eventNameNorm);
      const internalPaid = effectivePaid(ev.internal);
      const externalPaid = effectivePaid(ev.external);
      // Same rule as the Event-wise Report: Internal/External stay real;
      // only the combined Total Paid moves for a manually adjusted event.
      const totalPaid = adjustedCount(ev.eventNameNorm, (internalPaid || 0) + (externalPaid || 0));
      const totalAllotted = master && master.totalAllotted !== null && master.totalAllotted !== undefined
        ? master.totalAllotted
        : null;

      let tierArgb = CONFIG.committeeTiers[CONFIG.committeeTiers.length - 1].argb;
      for (const tier of CONFIG.committeeTiers) {
        if (totalPaid <= tier.max) {
          tierArgb = tier.argb;
          break;
        }
      }

      result.push({
        eventName: ev.eventName,
        eventNameNorm: ev.eventNameNorm,
        category: committeeCategoryLabel(master, hasPremiumList),
        internalPaid,
        externalPaid,
        totalPaid,
        totalAllotted,
        endDateRaw: (master && master.detail && master.detail.endDateRaw) || null,
        rowArgb: tierArgb,
      });
    });

    result.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return result;
  }

  // Case-insensitive, whitespace/dash-tolerant normalization for matching
  // club names — Excel data entry is inconsistent about double spaces and
  // which dash character gets used ("-" vs "–" vs "—"), and a name typed by
  // hand in the lookup box shouldn't have to match that exactly.
  function normalizeClubText(s) {
    return String(s || "")
      .replace(/[‐‑‒–—―−]/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // Paid/Total/Unpaid headcount for one event, split by Internal vs External
  // source and computed fresh from the raw registration rows (not from
  // state.eventRows) so this works even for an event that currently has zero
  // registrations — it should still show up for its club, as all-zero,
  // rather than silently vanishing. "Unpaid" per source is simply that
  // source's Total minus its Paid — everyone registered there who isn't
  // marked Paid (free, pending, or otherwise), same headcount convention
  // used everywhere else in this app.
  function eventSourceBreakdown(eventNameNorm) {
    // Match on every spelling of this event, not just the one that was
    // clicked: an aliased event is listed under its MASTER-sheet name here
    // while its registrations carry the registration-file name, so an exact
    // comparison produced a mail body full of zeros for an event that
    // actually had 56 registrations.
    const names = eventNameAliasSet(eventNameNorm);
    const internal = state.internalRows.filter((r) => names.has(r.eventNameNorm));
    const external = state.externalRows.filter((r) => names.has(r.eventNameNorm));
    const iDash = computeDashboard(internal);
    const eDash = computeDashboard(external);
    // Internal/External figures stay real; only the combined Total Paid /
    // Total Regs move for a manually adjusted event — same rule as every
    // other report (see the Count Adjustments comment above countFor).
    return {
      internalPaid: iDash.paid,
      internalTotal: iDash.total,
      internalUnpaid: Math.max(0, iDash.total - iDash.paid),
      externalPaid: eDash.paid,
      externalTotal: eDash.total,
      externalUnpaid: Math.max(0, eDash.total - eDash.paid),
      totalPaid: adjustedCount(eventNameNorm, iDash.paid + eDash.paid),
      totalRegs: adjustedCount(eventNameNorm, iDash.total + eDash.total),
    };
  }

  // Finds every event whose master-sheet Association Name contains the
  // typed club/committee name (case-insensitive, partial match — so typing
  // "Cubing" finds an association stored as "CUBING CLUB"). Sourced from
  // the full master catalog (every event in either master sheet), not just
  // the events that already have registrations, so a club's brand-new event
  // with 0 sign-ups so far still appears instead of being silently omitted.
  // Cancelled events are left out of Club Lookup entirely — see the
  // Cancelled Events page — so a club's checklist and a direct event search
  // never surface something that's been called off.
  function findClubEvents(query) {
    const q = normalizeClubText(query);
    if (!q) return [];
    const catalog = state.masterCatalog || {};
    const matches = [];
    Object.keys(catalog).forEach((norm) => {
      if (isEventCancelled(norm)) return;
      const entry = catalog[norm];
      const assoc = normalizeClubText(entry.associationName);
      if (assoc && assoc.includes(q)) {
        matches.push({ eventName: entry.eventName, eventNameNorm: norm });
      }
    });
    matches.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return matches;
  }

  // Finds every event whose name contains the typed text — the event-only
  // counterpart to findClubEvents, for looking up a single event's mail
  // block directly instead of going through its club.
  // Searches the master catalog AND the events that actually have
  // registrations. Master-only used to mean 29 real registered events —
  // including VIT RunFest 2026 (MEN) with 369 registrations — could not be
  // looked up at all, because they appear in no master sheet.
  function findEventMatches(query) {
    return findKnownEventMatches(query, isEventCancelled);
  }

  // Every distinct Association Name across both master sheets — powers the
  // lookup box's autocomplete list so the user can pick an exact, valid
  // spelling instead of typing a long club name by hand and risking a typo.
  function listKnownClubNames() {
    const set = new Set();
    Object.keys(state.masterCatalog || {}).forEach((norm) => {
      const entry = state.masterCatalog[norm];
      // A club whose every event is cancelled has nothing to look up, so
      // offering its name would only lead to an empty result.
      if (entry.associationName && !isEventCancelled(norm)) set.add(entry.associationName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  // Every event name that can actually be looked up — master catalog plus
  // registered events, minus cancelled ones. Offering a name the search
  // itself then refuses (every cancelled event used to stay in this list)
  // told the user they'd mistyped when the real reason was the cancellation.
  // One entry per event, never two — see listAllKnownEvents.
  function listKnownEventNames() {
    return listAllKnownEvents()
      .filter((e) => !isEventCancelled(e.eventNameNorm))
      .map((e) => e.eventName);
  }

  // Builds the exact copy-paste email text for a given list of events:
  // greeting + intro line (always included by default), one block per event
  // with the Internal/External Paid+Unpaid breakdown, then a sign-off.
  // No "Regards, Team RNR" sign-off here on purpose: that's already part of
  // the standard email signature/template this text gets pasted into, so
  // it's manually stripped out of this draft before sending anyway — this
  // just saves that step.
  function buildEmailBodyForEvents(eventList) {
    if (!eventList.length) return "";
    const lines = ["Dear CC,", "", "Please find the below updated registration status:", ""];
    eventList.forEach((ev) => {
      const b = eventSourceBreakdown(ev.eventNameNorm);
      lines.push(ev.eventName);
      lines.push(`INTERNAL PAID REGISTRATIONS: ${indianFormat(b.internalPaid)}`);
      lines.push(`INTERNAL UNPAID REGISTRATIONS: ${indianFormat(b.internalUnpaid)}`);
      lines.push(`EXTERNAL PAID REGISTRATIONS: ${indianFormat(b.externalPaid)}`);
      lines.push(`EXTERNAL UNPAID REGISTRATIONS: ${indianFormat(b.externalUnpaid)}`);
      lines.push(`TOTAL PAID REGISTRATIONS: ${indianFormat(b.totalPaid)}`);
      lines.push(`TOTAL REGISTRATIONS: ${indianFormat(b.totalRegs)}`);
      lines.push("");
    });
    while (lines.length && lines[lines.length - 1] === "") lines.pop();
    return lines.join("\n");
  }

  // A fixed subject line, reused for every day's committee mail — matching
  // the reference email supplied when this feature was built.
  const COMMITTEE_MAIL_SUBJECT = "Updated Requirements – Daily Event-wise Registration Report";

  // "PFA updated until {day}{suffix} {Month} {Year}." — the committee mail
  // format supplied as a reference, with the report's own Report Date
  // substituted in place of whatever the real email happened to say. No
  // "Thanks and Regards, Team RnR, ..." sign-off here on purpose: that's
  // already part of the standard email signature this gets pasted into, so
  // it would otherwise just get manually deleted before sending every time.
  function buildCommitteeMailText(reportDate) {
    return [
      `PFA updated until ${formatLongDate(reportDate)}.`,
    ].join("\n");
  }

  /* ------------------------------------------------------------------ *
   * 9. APPLICATION STATE
   * ------------------------------------------------------------------ */

  const state = {
    masterGeneral: Store.get(CONFIG.storageKeys.masterGeneral, null),
    masterPremium: Store.get(CONFIG.storageKeys.masterPremium, null),
    masterEsports: Store.get(CONFIG.storageKeys.masterEsports, null),
    internalRows: [],
    externalRows: [],
    eventRows: [],
    committeeRows: [],
    masterCatalog: {},
    hasGeneratedReport: false,
    sort: { key: "eventName", dir: "asc" },
    search: "",
    // yyyy-mm-dd, drives both "remove finished events" cutoffs and the
    // committee mail's "PFA updated until ..." date. Defaults to today;
    // editable via either Report Date field (Downloads panel + Committees
    // page), which stay mirrored to this single value.
    reportDate: todayISODate(),
    // Club/Event Email Lookup: the current set of matched events (from
    // either search box) and which of them are checked in the checklist.
    currentMatches: [],
    selectedEventNorms: new Set(),
    // Cancelled Events: persisted so a cancellation sticks across visits on
    // the same device, same as the master sheets. Each entry is
    // { eventName, eventNameNorm, addedAt }.
    cancelledEvents: Store.get(CONFIG.storageKeys.cancelledEvents, []),
    // Team-Count Events: events whose headline numbers should be the number
    // of TEAMS that registered rather than the number of people. Persisted
    // exactly like cancelledEvents. Each entry is
    // { eventName, eventNameNorm, addedAt }.
    teamCountEvents: Store.get(CONFIG.storageKeys.teamCountEvents, []),
    // Merged Events: two (or more) spellings of the SAME event, counted as
    // one everywhere. Needed because the master sheets get an event renamed
    // before the registration files catch up (or vice versa), which
    // otherwise lists it twice — once with the registrations and no
    // capacity, once with the capacity and zero registrations. Each entry is
    // { keepName, keepNorm, members: [{eventName, eventNameNorm}], addedAt }.
    eventMerges: Store.get(CONFIG.storageKeys.eventMerges, []),
    // Count Adjustments: manual per-event corrections to the combined Total
    // Regs / Total Paid figure — either a fixed value that always wins, or a
    // flat +/-N offset added to whatever the real registration data
    // computes. Persisted exactly like cancelledEvents/teamCountEvents. Each
    // entry is { eventName, eventNameNorm, mode: "fixed"|"offset", value, addedAt }.
    countAdjustments: Store.get(CONFIG.storageKeys.countAdjustments, []),
    // IIT/NIT report: the GR No -> College Name reference sheet, uploaded
    // separately from the Internal/External registration files. Persisted
    // the same way as the master sheets so it doesn't need re-uploading
    // every visit. { meta: {fileName, rowCount}, byGrNo: {normGrNo: collegeName} }
    collegeMap: Store.get(CONFIG.storageKeys.collegeMap, null),
    // False when the details sheet was restored from a previous visit rather
    // than uploaded today — surfaced in its status line so a stale export is
    // visible rather than silently assumed current.
    collegeMapIsFresh: false,
  };

  // --- Cancelled Events: shared helpers, used by every page/report below ---
  // Every name that refers to the SAME event as `eventNameNorm`: itself, the
  // master-sheet name it aliases to, and any registration-file name that
  // aliases to it. An event known under two spellings (see
  // EVENT_NAME_ALIASES) is offered under both in the Cancelled Events
  // autocomplete, so cancelling it by either name has to exclude it under
  // the other — otherwise the user cancels "F1 Championship", gets a
  // success banner, and the report still happily counts every "F1 ESports
  // Championship" registration.
  // Also folds in the user's own Merged Events (see the Merged Events page):
  // once two spellings are merged, every lookup in the app — cancellation,
  // team counting, count adjustments, master capacity, Participant Mail,
  // Club/Event lookup — treats them as one event, because they all resolve
  // names through this one function. Expanded to a fixed point so a chain
  // (A merged into B, B aliased to C) resolves fully in one go.
  function eventNameAliasSet(eventNameNorm) {
    const names = new Set([eventNameNorm]);
    let changed = true;
    while (changed) {
      changed = false;
      Array.from(names).forEach((n) => {
        const target = EVENT_NAME_ALIASES[n];
        if (target && !names.has(target)) { names.add(target); changed = true; }
        Object.keys(EVENT_NAME_ALIASES).forEach((from) => {
          if (EVENT_NAME_ALIASES[from] === n && !names.has(from)) { names.add(from); changed = true; }
        });
        const group = findMergeGroup(n);
        if (group) {
          [group.keepNorm].concat(group.members.map((m) => m.eventNameNorm)).forEach((mn) => {
            if (!names.has(mn)) { names.add(mn); changed = true; }
          });
        }
      });
    }
    return names;
  }

  // --- Merged Events: two spellings of one event, counted as one ---
  // A master sheet often renames an event before the registration files
  // catch up (or the other way round), which left the same event listed
  // twice — one row carrying the registrations with no capacity, another
  // carrying the capacity with zero registrations, and the fest's totals
  // spread across both. Merging them makes every page and every download
  // treat them as a single event under the name the user chooses to keep.
  function findMergeGroup(eventNameNorm) {
    return (state.eventMerges || []).find((g) => {
      return g.keepNorm === eventNameNorm ||
        (g.members || []).some((m) => m.eventNameNorm === eventNameNorm);
    }) || null;
  }
  // The one name every spelling of this event is reported under.
  function canonicalNormFor(eventNameNorm) {
    const group = findMergeGroup(eventNameNorm);
    return group ? group.keepNorm : eventNameNorm;
  }
  function canonicalNameFor(eventNameNorm, fallbackDisplayName) {
    const group = findMergeGroup(eventNameNorm);
    return group ? group.keepName : fallbackDisplayName;
  }
  function isMergedEvent(eventNameNorm) {
    return !!findMergeGroup(eventNameNorm);
  }
  // Merging B into A: A keeps its name and absorbs every spelling B already
  // stood for, so merging into an event that is itself already a group
  // flattens rather than nesting.
  function addEventMerge(keepName, mergeName) {
    const keepNorm = normalizeEventName(keepName);
    const mergeNorm = normalizeEventName(mergeName);
    if (!keepNorm || !mergeNorm || keepNorm === mergeNorm) return false;

    const mergeGroup = findMergeGroup(mergeNorm);
    const absorbed = [{ eventName: mergeName, eventNameNorm: mergeNorm }];
    if (mergeGroup) {
      absorbed.push({ eventName: mergeGroup.keepName, eventNameNorm: mergeGroup.keepNorm });
      mergeGroup.members.forEach((m) => absorbed.push(m));
      state.eventMerges = state.eventMerges.filter((g) => g !== mergeGroup);
    }

    let group = findMergeGroup(keepNorm);
    if (!group) {
      group = { keepName, keepNorm, members: [], addedAt: new Date().toISOString() };
      state.eventMerges.push(group);
    }
    absorbed.forEach((entry) => {
      if (entry.eventNameNorm === group.keepNorm) return;
      if (group.members.some((m) => m.eventNameNorm === entry.eventNameNorm)) return;
      group.members.push(entry);
    });
    group.members.sort((a, b) => a.eventName.localeCompare(b.eventName));
    state.eventMerges.sort((a, b) => a.keepName.localeCompare(b.keepName));
    return Store.set(CONFIG.storageKeys.eventMerges, state.eventMerges);
  }
  // Splits the whole group back apart (every spelling stands on its own
  // again), matching how the list presents it as one entry.
  function removeEventMerge(eventNameNorm) {
    const group = findMergeGroup(eventNameNorm);
    if (!group) return false;
    state.eventMerges = state.eventMerges.filter((g) => g !== group);
    return Store.set(CONFIG.storageKeys.eventMerges, state.eventMerges);
  }

  function isEventCancelled(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return (state.cancelledEvents || []).some((c) => names.has(c.eventNameNorm));
  }
  function findCancelledEntry(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return (state.cancelledEvents || []).find((c) => names.has(c.eventNameNorm)) || null;
  }
  function addCancelledEvent(eventName) {
    const norm = normalizeEventName(eventName);
    if (isEventCancelled(norm)) return false;
    state.cancelledEvents.push({ eventName, eventNameNorm: norm, addedAt: new Date().toISOString() });
    state.cancelledEvents.sort((a, b) => a.eventName.localeCompare(b.eventName));
    Store.set(CONFIG.storageKeys.cancelledEvents, state.cancelledEvents);
    return true;
  }
  // Un-cancelling by either spelling of an aliased event removes it, for the
  // same reason isEventCancelled matches on either.
  function removeCancelledEvent(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    state.cancelledEvents = state.cancelledEvents.filter((c) => !names.has(c.eventNameNorm));
    Store.set(CONFIG.storageKeys.cancelledEvents, state.cancelledEvents);
  }

  // --- Team-Count Events: count teams, not people ---
  // For a team event, one registration row IS one team (the row carries the
  // whole team's headcount in Number of Participants). Listing an event here
  // switches every count for it — on screen and in every download — from
  // "how many people registered" to "how many teams registered", for the
  // Internal and External files alike. Nothing else changes: revenue is
  // still real money, and Participant Mail still lists every individual
  // person, since that's a mailing list rather than a count.
  function isTeamCountEvent(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return (state.teamCountEvents || []).some((c) => names.has(c.eventNameNorm));
  }
  function findTeamCountEntry(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return (state.teamCountEvents || []).find((c) => names.has(c.eventNameNorm)) || null;
  }
  function addTeamCountEvent(eventName) {
    const norm = normalizeEventName(eventName);
    if (isTeamCountEvent(norm)) return false;
    state.teamCountEvents.push({ eventName, eventNameNorm: norm, addedAt: new Date().toISOString() });
    state.teamCountEvents.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return Store.set(CONFIG.storageKeys.teamCountEvents, state.teamCountEvents);
  }
  function removeTeamCountEvent(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    state.teamCountEvents = state.teamCountEvents.filter((c) => !names.has(c.eventNameNorm));
    Store.set(CONFIG.storageKeys.teamCountEvents, state.teamCountEvents);
  }

  // What one registration row contributes to a count: its headcount
  // normally, or 1 (the team it represents) for a team-counted event. Every
  // headcount total in the app goes through this.
  function countFor(row) {
    return isTeamCountEvent(row.eventNameNorm) ? 1 : row.numParticipants;
  }

  // --- Count Adjustments: manual per-event corrections to the combined total ---
  // Unlike Team-Count Events (a per-row rule that still adds up correctly
  // from the real data), a Count Adjustment is a manual override of the
  // headline number itself — "Solar Heist's registration is closed, the
  // count is 9, full stop" or "State Craft's real count is always +2".
  // There is no way to know which source (Internal/External) a manual
  // correction like that belongs to, so it is applied ONLY to the COMBINED
  // Total Regs / Total Paid figure, everywhere one is shown or exported —
  // the on-screen Dashboard, the Event-wise Report, the Other Committees
  // Report, the Club/Event Email Lookup, and every download. The Internal
  // and External breakdown columns always keep showing the real,
  // unadjusted per-source numbers, so for an adjusted event Internal +
  // External may legitimately not add up to Total — every export that can
  // show both discloses this via countAdjustedFootnote(). Revenue and
  // Participant Mail's individual listing are never touched, same
  // precedent as Team-Count Events.
  function findCountAdjustment(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return (state.countAdjustments || []).find((c) => names.has(c.eventNameNorm)) || null;
  }
  function isCountAdjusted(eventNameNorm) {
    return !!findCountAdjustment(eventNameNorm);
  }
  // Replaces any existing adjustment for the same event (by any of its
  // spellings) rather than stacking a second one, so editing an event's
  // adjustment is just "add it again with the new value".
  function addCountAdjustment(eventName, mode, value) {
    const norm = normalizeEventName(eventName);
    removeCountAdjustment(norm);
    state.countAdjustments.push({
      eventName, eventNameNorm: norm, mode, value, addedAt: new Date().toISOString(),
    });
    state.countAdjustments.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return Store.set(CONFIG.storageKeys.countAdjustments, state.countAdjustments);
  }
  function removeCountAdjustment(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    state.countAdjustments = (state.countAdjustments || []).filter((c) => !names.has(c.eventNameNorm));
    return Store.set(CONFIG.storageKeys.countAdjustments, state.countAdjustments);
  }

  // Applies one event's adjustment to a real combined-total number: "fixed"
  // replaces it outright, "offset" adds a flat +/-N on top. No adjustment
  // for this event just returns the real number unchanged.
  function adjustedCount(eventNameNorm, rawTotal) {
    const entry = findCountAdjustment(eventNameNorm);
    if (!entry) return rawTotal;
    return entry.mode === "fixed" ? entry.value : rawTotal + entry.value;
  }

  // Wraps an already-computed multi-event computeDashboard() result (e.g.
  // the whole-portal Dashboard, or a filtered Summary sheet's TOTAL block)
  // so any Count Adjustments in scope are folded in. `eventNorms` is every
  // event actually in scope for this dashboard — pass the Event-wise
  // Report's own rows (or a filtered subset of them), NOT just the raw
  // registration rows, because a fixed-count event can have ZERO real
  // registrations (e.g. Solar Heist, closed with no organic sign-ups but a
  // manually confirmed count of 9) and would otherwise be silently skipped
  // — its adjustment only shows up in `rows` grouping if it has at least
  // one real row. For each adjusted event in `eventNorms`, the delta
  // between its adjusted total and what `rows` really compute for it (0 if
  // none) is added to both `total` and `paid` — a manual correction is
  // treated as confirmed/settled headcount — while `free`, `pending`, and
  // `revenue` are left exactly as computed from the real rows. Never call
  // this on an Internal-only or External-only dashboard — see the comment
  // above countFor.
  function applyCountAdjustments(dash, rows, eventNorms) {
    if (!state.countAdjustments || !state.countAdjustments.length) return dash;
    const byEvent = new Map();
    rows.forEach((r) => {
      if (!byEvent.has(r.eventNameNorm)) byEvent.set(r.eventNameNorm, []);
      byEvent.get(r.eventNameNorm).push(r);
    });
    const norms = eventNorms || Array.from(byEvent.keys());
    let delta = 0;
    norms.forEach((norm) => {
      if (!isCountAdjusted(norm)) return;
      const groupRows = byEvent.get(norm) || [];
      const real = groupRows.reduce((sum, r) => sum + countFor(r), 0);
      delta += adjustedCount(norm, real) - real;
    });
    if (!delta) return dash;
    return { ...dash, total: dash.total + delta, paid: dash.paid + delta };
  }

  // NO SEEDED ADJUSTMENTS for a new fest. The graVITas'26 build shipped two
  // (Solar Heist fixed at 9, Statecraft: India 2050 always +2) because that
  // committee had asked for them against that fest's data. Seeding them here
  // would silently misreport two Riviera'27 events — or invent two events
  // that don't exist this year — so the list starts empty and the R&R team
  // adds whatever this fest actually needs on the Count Adjustments page.

  // The Report Date as a real Date (local midnight), parsed from the
  // yyyy-mm-dd string an <input type="date"> gives us.
  function getReportDate() {
    const iso = state.reportDate || todayISODate();
    const parts = iso.split("-").map(Number);
    if (parts.length !== 3 || parts.some((n) => isNaN(n))) return new Date();
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  /* ------------------------------------------------------------------ *
   * 10. RENDERING
   * ------------------------------------------------------------------ */

  const el = (id) => document.getElementById(id);

  function showBanner(message, type, details) {
    const area = el("bannerArea");
    const div = document.createElement("div");
    div.className = "banner banner-" + type;
    const textWrap = document.createElement("div");
    const p = document.createElement("p");
    p.style.margin = "0";
    p.textContent = message;
    textWrap.appendChild(p);
    if (details && details.length) {
      const ul = document.createElement("ul");
      details.forEach((d) => {
        const li = document.createElement("li");
        li.textContent = d;
        ul.appendChild(li);
      });
      textWrap.appendChild(ul);
    }
    const dismiss = document.createElement("button");
    dismiss.className = "banner-dismiss";
    dismiss.type = "button";
    dismiss.innerHTML = "&times;";
    dismiss.onclick = () => div.remove();
    div.appendChild(textWrap);
    div.appendChild(dismiss);
    area.appendChild(div);
    return div;
  }

  function clearBanners() {
    el("bannerArea").innerHTML = "";
  }

  function renderOneMasterStatus(data, statusElId, btnElId, emptyText) {
    const statusEl = el(statusElId);
    const btn = el(btnElId);
    if (data) {
      statusEl.textContent = `In use: ${data.meta.fileName} — ${data.meta.rowCount} events (loaded ${formatDisplayDateTime(new Date(data.meta.uploadedAt))}). You don't need to upload this again — it'll keep being used until you replace it.`;
      statusEl.classList.add("loaded");
      btn.textContent = "Replace File";
    } else {
      statusEl.textContent = emptyText;
      statusEl.classList.remove("loaded");
      btn.textContent = "Upload File";
    }
  }

  function renderMasterStatus() {
    renderOneMasterStatus(
      state.masterGeneral, "generalMasterStatus", "generalMasterReplaceBtn",
      "No file loaded yet — Total Allotted / fee will be blank for Normal events until you upload one."
    );
    renderOneMasterStatus(
      state.masterPremium, "premiumMasterStatus", "premiumMasterReplaceBtn",
      "No file loaded yet — Total Allotted / fee will be blank for Premium events until you upload one."
    );
    renderOneMasterStatus(
      state.masterEsports, "esportsMasterStatus", "esportsMasterReplaceBtn",
      "No file loaded yet — events won't be categorized as Esports until you upload this list."
    );
  }

  function statCardsHtml(dash) {
    const items = [
      { label: "Total Registrations", value: dash.total },
      { label: "Paid Registrations", value: dash.paid },
      { label: "Free Registrations", value: dash.free },
      { label: "Pending Payment", value: dash.pending },
      { label: "Revenue Generated", value: dash.revenue, isMoney: true },
    ];
    if (showsExclGst()) {
      items.push({ label: "Revenue (Excl. GST)", value: exclGst(dash.revenue), isMoney: true });
    }
    return items
      .map(
        (i) => `
        <div class="stat-card">
          <div class="stat-label">${i.label}</div>
          <div class="stat-value">${indianFormat(i.value)}</div>
        </div>`
      )
      .join("");
  }

  function renderStats(internalDash, externalDash, overallDash) {
    el("internalStats").innerHTML = statCardsHtml(internalDash);
    el("externalStats").innerHTML = statCardsHtml(externalDash);
    el("overallStats").innerHTML = statCardsHtml(overallDash);
  }

  // Spells out, on the Dashboard itself, anything that makes these numbers
  // narrower or different from a raw sum of the registration files — so the
  // figure on screen is explainable rather than just mysteriously unequal to
  // someone else's spreadsheet.
  function renderDashboardScopeNote() {
    const note = el("dashboardScopeNote");
    if (!note) return;
    const parts = [];

    const cancelled = (state.eventRows || [])
      .filter((r) => isEventCancelled(r.eventNameNorm))
      .map((r) => r.eventName)
      .sort((a, b) => a.localeCompare(b));
    if (cancelled.length) {
      parts.push(`Excludes ${cancelled.length} cancelled event(s): ${cancelled.join(", ")}.`);
    }

    const teamCounted = (state.eventRows || [])
      .filter((r) => isTeamCountEvent(r.eventNameNorm))
      .map((r) => r.eventName)
      .sort((a, b) => a.localeCompare(b));
    if (teamCounted.length) {
      parts.push(`Counted by teams, not people: ${teamCounted.join(", ")}.`);
    }

    const adjustedNote = countAdjustedFootnote(state.eventRows || []);
    if (adjustedNote) parts.push(adjustedNote.trim());

    if (!parts.length) {
      note.hidden = true;
      note.textContent = "";
      return;
    }
    note.hidden = false;
    note.textContent = parts.join(" ");
  }

  function renderSummary(internalDash, externalDash, overallDash) {
    // One shape for all three blocks, so the copy-paste summary and the
    // exported Summary sheet can never drift apart. The ex-GST line is
    // included only when the fest's Amount column is GST-inclusive — see
    // showsExclGst().
    const summaryBlock = (label, d) => [
      label,
      `Total regs = ${indianFormat(d.total)}`,
      `Paid regs = ${indianFormat(d.paid)}`,
      `Free regs = ${indianFormat(d.free)}`,
      `Pending = ${indianFormat(d.pending)}`,
      `Revenue = ${indianFormat(d.revenue)}`,
    ].concat(showsExclGst() ? [`Revenue excl GST = ${indianFormat(exclGst(d.revenue))}`] : []);

    const lines = [].concat(
      summaryBlock("INTERNAL EVENT", internalDash), [""],
      summaryBlock("EXTERNAL EVENT", externalDash), [""],
      summaryBlock("TOTAL", overallDash)
    );
    el("summaryText").value = lines.join("\n");
  }

  // Same summary block as the on-screen dashboard, but recomputed from just
  // the events that survived the download's own filters, so the exported
  // Summary sheet always agrees with the Event-wise sheet beside it. A header
  // line spells out which filters were in force, so the recipient can see why
  // the totals differ from a full-fest figure.
  function buildFilteredSummaryLines(rows, opts) {
    const norms = new Set(rows.map((r) => r.eventNameNorm));
    const inScope = (r) => norms.has(r.eventNameNorm);
    const internalDash = computeDashboard(state.internalRows.filter(inScope));
    const externalDash = computeDashboard(state.externalRows.filter(inScope));
    const scopedRows = state.internalRows.filter(inScope).concat(state.externalRows.filter(inScope));
    // Internal/External stay real; only the combined TOTAL block picks up
    // any Count Adjustments among the events in scope — same rule as the
    // Event-wise sheet beside it, so the two keep agreeing with each other.
    // `norms` (every event in the Event-wise sheet, including zero-reg
    // adjusted ones) is passed explicitly so a fixed-count event with no
    // real registrations at all still gets folded in here too.
    const overallDash = applyCountAdjustments(computeDashboard(scopedRows), scopedRows, Array.from(norms));

    const scopeNotes = [];
    if (opts.removeFinished) scopeNotes.push(`finished events (before ${formatDisplayDate(opts.reportDate)}) removed`);
    if (!opts.includeCancelled) scopeNotes.push("cancelled events excluded");
    const scopeLine = scopeNotes.length
      ? `Covers the ${rows.length} event(s) in this file — ${scopeNotes.join(", ")}.`
      : `Covers all ${rows.length} event(s) in this file.`;

    // Spell out any event whose numbers mean teams rather than people —
    // otherwise a count of 5 on a 25-person event just looks wrong.
    const teamCounted = rows
      .filter((r) => isTeamCountEvent(r.eventNameNorm))
      .map((r) => r.eventName)
      .sort((a, b) => a.localeCompare(b));
    const teamLines = teamCounted.length
      ? ["", `Counted by TEAMS, not individual participants (${teamCounted.length}): ${teamCounted.join(", ")}.`]
      : [];

    // Same disclosure as the Committee Report export: name any event whose
    // TOTAL block above includes a manual Count Adjustment, so the combined
    // TOTAL figures can be seen to differ from Internal + External on
    // purpose for these events, not by mistake.
    const adjustedNote = countAdjustedFootnote(rows);
    const adjustedLines = adjustedNote ? ["", adjustedNote.trim()] : [];

    // Spell out which revenue figure is which. The registration portal
    // records the GST-inclusive amount charged, while the master sheets
    // quote fees excluding GST — reading one as the other is an 18%
    // difference, and it is exactly the kind of gap that turns into "the
    // portal's revenue is wrong" when someone recomputes it by hand.
    const gstLines = showsExclGst() ? [
      "",
      `Revenue = money actually collected (the Amount charged, which includes ${Math.round(EVENT_CONFIG.gstRate * 100)}% GST). ` +
      `Revenue excl GST = the same money net of GST, matching the "Fee (Excluding GST)" the master sheets quote.`,
    ] : [
      "",
      "Revenue = money actually collected, summed from the Amount charged on paid registrations.",
    ];

    const block = (label, d) => [
      label,
      `Total regs = ${indianFormat(d.total)}`,
      `Paid regs = ${indianFormat(d.paid)}`,
      `Free regs = ${indianFormat(d.free)}`,
      `Pending = ${indianFormat(d.pending)}`,
      `Revenue = ${indianFormat(d.revenue)}`,
    ].concat(showsExclGst() ? [`Revenue excl GST = ${indianFormat(exclGst(d.revenue))}`] : []);

    return [scopeLine].concat(teamLines, adjustedLines, gstLines, [""],
      block("INTERNAL EVENT", internalDash), [""],
      block("EXTERNAL EVENT", externalDash), [""],
      block("TOTAL", overallDash)
    );
  }

  function renderEventTableHeader() {
    const row = el("eventTableHeaderRow");
    row.innerHTML = "";
    CONFIG.eventTableColumns.forEach((col) => {
      const th = document.createElement("th");
      th.dataset.key = col.key;
      const arrow = state.sort.key === col.key ? (state.sort.dir === "asc" ? "&#9650;" : "&#9660;") : "";
      th.innerHTML = `${col.label} <span class="sort-arrow">${arrow}</span>`;
      th.addEventListener("click", () => {
        if (state.sort.key === col.key) {
          state.sort.dir = state.sort.dir === "asc" ? "desc" : "asc";
        } else {
          state.sort.key = col.key;
          state.sort.dir = "asc";
        }
        renderEventTable();
      });
      row.appendChild(th);
    });
  }

  function sortedFilteredRows() {
    let rows = state.eventRows;
    if (state.search) {
      // Same dash/whitespace-tolerant matching the other search boxes use,
      // so "Heartz  &  Waves" (stray double space) finds the event instead
      // of reporting no match.
      const q = normalizeClubText(state.search);
      rows = rows.filter((r) => normalizeClubText(r.eventName).includes(q));
    }
    const key = state.sort.key;
    const dir = state.sort.dir === "asc" ? 1 : -1;
    const col = CONFIG.eventTableColumns.find((c) => c.key === key);
    rows = rows.slice().sort((a, b) => {
      if (col && col.numeric) {
        // null/undefined means "unknown" (an unknown capacity or fee, shown
        // as "—"), which is not the same as 0 — Number(null) is 0, so those
        // rows used to sort in among the genuine zeros. Unknowns sort last
        // in both directions instead of masquerading as the smallest value.
        const av = a[key], bv = b[key];
        const aMissing = av === null || av === undefined || av === "";
        const bMissing = bv === null || bv === undefined || bv === "";
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;
        return (Number(av) - Number(bv)) * dir;
      }
      return String(a[key] === null || a[key] === undefined ? "" : a[key])
        .localeCompare(String(b[key] === null || b[key] === undefined ? "" : b[key])) * dir;
    });
    return rows;
  }

  function renderEventTable() {
    renderEventTableHeader();
    const tbody = el("eventTableBody");
    tbody.innerHTML = "";
    const rows = sortedFilteredRows();

    rows.forEach((r) => {
      const tr = document.createElement("tr");
      const cells = CONFIG.eventTableColumns.map((col) => {
        let display;
        if (col.key === "totalRegs") {
          display = `<span class="tier-cell ${r.regsTierClass}">${indianFormat(r.totalRegs)}</span>`;
        } else if (col.key === "totalAllotted") {
          display = r.notInMaster
            ? `— <span class="flag-icon" title="No capacity found for this event in any master sheet">&#9888;</span>`
            : indianFormat(r.totalAllotted);
        } else if (col.key === "amountExclGst") {
          display = r.amountExclGst === null || r.amountExclGst === undefined ? "—" : indianFormat(r.amountExclGst);
        } else if (col.key === "eventName") {
          // The downloads leave cancelled events out by default, so the
          // table has to say which rows those are — otherwise the screen and
          // the file disagree with nothing to explain the difference. The
          // team-count marker matters for the same reason: without it, a
          // number that means "teams" looks like a number that means
          // "people".
          let marks = "";
          if (isEventCancelled(r.eventNameNorm)) {
            marks += ` <span class="flag-icon" title="Marked cancelled — left out of downloads by default">&#128683;</span>`;
          }
          if (isTeamCountEvent(r.eventNameNorm)) {
            marks += ` <span class="flag-icon" title="Counted by teams, not by individual participants">&#128101;</span>`;
          }
          const adjEntry = findCountAdjustment(r.eventNameNorm);
          if (adjEntry) {
            const adjTitle = adjEntry.mode === "fixed"
              ? `Manual Count Adjustment: Total fixed at ${indianFormat(adjEntry.value)}`
              : `Manual Count Adjustment: Total is real count ${adjEntry.value >= 0 ? "+" : ""}${indianFormat(adjEntry.value)}`;
            marks += ` <span class="flag-icon" title="${adjTitle}">&#9999;&#65039;</span>`;
          }
          display = `${escapeHtml(r.eventName)}${marks}`;
        } else if (col.numeric) {
          display = indianFormat(r[col.key]);
        } else {
          display = escapeHtml(r[col.key]);
        }
        return `<td>${display}</td>`;
      });
      tr.innerHTML = cells.join("");
      tbody.appendChild(tr);
    });

    if (!rows.length) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = CONFIG.eventTableColumns.length;
      td.textContent = "No events match your search.";
      td.style.textAlign = "center";
      td.style.color = "var(--text-muted)";
      tr.appendChild(td);
      tbody.appendChild(tr);
    }
  }

  // Populates the <datalist> behind the club-lookup input with every
  // distinct Association Name from the uploaded master sheets, so the user
  // can autocomplete an exact, valid spelling instead of typing a long club
  // name by hand (and risking the kind of typo/whitespace mismatch that
  // would otherwise silently produce "no events found").
  function renderClubNamesDatalist() {
    const list = el("clubNamesDatalist");
    if (!list) return;
    list.innerHTML = "";
    listKnownClubNames().forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      list.appendChild(opt);
    });
  }

  // Same idea as renderClubNamesDatalist, but for the event-only search box.
  function renderEventNamesDatalist() {
    const list = el("eventNamesDatalist");
    if (!list) return;
    list.innerHTML = "";
    listKnownEventNames().forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      list.appendChild(opt);
    });
  }

  // Renders the per-event checkbox list under either search box (club or
  // event lookup share the same checklist/mail area) — one checkbox per
  // currently-matched event, checked according to state.selectedEventNorms.
  function renderClubEventsChecklist() {
    const wrap = el("clubEventsChecklistWrap");
    const container = el("clubEventsChecklist");
    container.innerHTML = "";
    if (!state.currentMatches.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    state.currentMatches.forEach((m) => {
      const label = document.createElement("label");
      label.className = "checkbox-row club-event-row";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.className = "club-event-checkbox";
      cb.dataset.norm = m.eventNameNorm;
      cb.checked = state.selectedEventNorms.has(m.eventNameNorm);
      cb.addEventListener("change", () => {
        if (cb.checked) state.selectedEventNorms.add(m.eventNameNorm);
        else state.selectedEventNorms.delete(m.eventNameNorm);
        syncSelectAllCheckbox();
        updateMailFromSelection();
      });
      const span = document.createElement("span");
      span.textContent = m.eventName;
      label.appendChild(cb);
      label.appendChild(span);
      container.appendChild(label);
    });
    syncSelectAllCheckbox();
  }

  function syncSelectAllCheckbox() {
    const box = el("clubSelectAllCheckbox");
    if (!box) return;
    const all = state.currentMatches.length > 0 &&
      state.currentMatches.every((m) => state.selectedEventNorms.has(m.eventNameNorm));
    box.checked = all;
  }

  // Rebuilds the mail textarea from whichever events are currently checked.
  function updateMailFromSelection() {
    const selected = state.currentMatches.filter((m) => state.selectedEventNorms.has(m.eventNameNorm));
    el("clubLookupText").value = buildEmailBodyForEvents(selected);
  }

  // Applies a fresh set of search matches (from either the club or the event
  // search box): every match starts checked, so the mail draft covers all of
  // them by default — unchecking narrows it down.
  function applyEventMatches(matches) {
    state.currentMatches = matches;
    state.selectedEventNorms = new Set(matches.map((m) => m.eventNameNorm));
    renderClubEventsChecklist();
    updateMailFromSelection();
  }

  /* ------------------------------------------------------------------ *
   * 11. EXPORT — downloadable report & clipboard summary
   * ------------------------------------------------------------------ */

  // The full internal report — everything on screen (Category, Type of
  // Event, allotment, both channels' Paid/Regs, fee, revenue) plus the
  // Internal/External/Overall summary block. Unchanged in content from the
  // original "Download Report" — only its label and file name changed.
  // Reads one detailed-column's value off an event row — either straight
  // from the row (fromDetail: false) or from its parsed master `.detail`
  // object (fromDetail: true, e.g. POC Name, Venue Alloted, Day-wise slots).
  function detailedColumnValue(r, col) {
    if (col.fromDetail) return (r.detail && r.detail[col.key]) || "";
    if (col.key === "amountExclGst") {
      return r.amountExclGst === null || r.amountExclGst === undefined ? "" : r.amountExclGst;
    }
    return r[col.key];
  }

  // opts.forceIncludeCancelled bypasses the on-page checkbox — used by the
  // Cancelled Events page's own "Download Overall Report" shortcut, so it
  // always includes cancelled events regardless of what's checked on the
  // Downloads panel.
  function downloadOverallReport(opts) {
    opts = opts || {};
    if (!state.hasGeneratedReport) {
      showBanner("Generate a report first (Uploads page) before downloading.", "warn");
      return;
    }
    const reportDate = getReportDate();
    const removeFinished = !opts.forceKeepFinished && el("overallRemoveFinishedCheckbox").checked;
    const detailed = !opts.forceSimple && el("overallDetailedCheckbox").checked;
    const includeCancelled = opts.forceIncludeCancelled || el("overallIncludeCancelledCheckbox").checked;

    let rows = state.eventRows;
    if (removeFinished) {
      rows = rows.filter((r) => !isEventFinished(r, reportDate));
    }
    if (!includeCancelled) {
      rows = rows.filter((r) => !isEventCancelled(r.eventNameNorm));
    }

    const wb = XLSX.utils.book_new();

    // An explicit `header` list is passed to json_to_sheet in both branches
    // below so the header row still appears even when `rows` is empty (e.g.
    // every event got filtered out by Remove Finished/cancelled-exclusion,
    // or nothing was ever registered) — json_to_sheet on a bare empty array
    // silently writes a completely blank sheet with no header row at all,
    // which would look like the download itself is broken rather than
    // "there's genuinely nothing left after your filters."
    if (detailed) {
      const headers = CONFIG.detailedOverallColumns.map((col) => col.label);
      const sheetData = rows.map((r) => {
        const out = {};
        CONFIG.detailedOverallColumns.forEach((col) => {
          out[col.label] = detailedColumnValue(r, col);
        });
        return out;
      });
      const ws = XLSX.utils.json_to_sheet(sheetData, { header: headers });
      XLSX.utils.book_append_sheet(wb, ws, "Detailed Event Report");
    } else {
      const headers = [
        "Event Name", "Category", "Type of Event", "Total Allotted",
        "Internal Paid", "Internal Regs", "External Paid", "External Regs",
        "Total Paid", "Total Regs", "Amount (Excl. GST)", "Revenue Generated",
      ].concat(showsExclGst() ? ["Revenue (Excl. GST)"] : []);
      const sheetData = rows.map((r) => ({
        "Event Name": r.eventName,
        "Category": r.category,
        "Type of Event": r.typeOfEvent,
        "Total Allotted": r.totalAllotted === null || r.totalAllotted === undefined ? "" : r.totalAllotted,
        "Internal Paid": r.internalPaid,
        "Internal Regs": r.internalRegs,
        "External Paid": r.externalPaid,
        "External Regs": r.externalRegs,
        "Total Paid": r.totalPaid,
        "Total Regs": r.totalRegs,
        "Amount (Excl. GST)": r.amountExclGst === null ? "" : r.amountExclGst,
        "Revenue Generated": r.revenueGenerated,
        ...(showsExclGst() ? { "Revenue (Excl. GST)": r.revenueExclGst } : {}),
      }));
      const ws = XLSX.utils.json_to_sheet(sheetData, { header: headers });
      XLSX.utils.book_append_sheet(wb, ws, "Event-wise Report");
    }

    // The Summary sheet is recomputed over exactly the rows that made it into
    // the Event-wise sheet, rather than copied from the on-screen dashboard —
    // that dashboard always covers ALL events, so a filtered workbook used to
    // ship an Event-wise sheet of 29 events next to a Summary claiming 22,178
    // registrations, with nothing to say the two counted different things.
    const summarySheetData = buildFilteredSummaryLines(rows, {
      removeFinished, includeCancelled, reportDate,
    }).map((line) => [line]);
    const summaryWs = XLSX.utils.aoa_to_sheet(summarySheetData);
    XLSX.utils.book_append_sheet(wb, summaryWs, "Summary");

    XLSX.writeFile(wb, `${EVENT_CONFIG.filePrefix}_Overall_Report_${formatDDMMYY(reportDate)}.xlsx`);
  }

  // The simplified report handed to other committees: Category / Event Name
  // / Internal Paid / External Paid / Total Paid / Total Allotted, with each
  // row colored by its Total Paid tier. This one needs real cell fills, which
  // the (free/community) SheetJS build used elsewhere in this app can't
  // write — so this export uses the bundled ExcelJS library instead, purely
  // for its styling support.
  // opts.forceIncludeCancelled bypasses the on-page checkbox — used by the
  // Cancelled Events page's own "Download Other Committees Report" shortcut.
  // Footnote fragment naming any event in this export whose figures are team
  // counts rather than headcounts, so a recipient without access to the app
  // can't misread a deliberately small number as a mistake.
  function teamCountedFootnote(rows) {
    const names = rows
      .filter((r) => isTeamCountEvent(r.eventNameNorm))
      .map((r) => r.eventName)
      .sort((a, b) => a.localeCompare(b));
    if (!names.length) return "";
    return `The following event(s) are counted by TEAMS registered, not by individual participants: ` +
      `${names.join(", ")}. `;
  }

  // Footnote fragment naming any event in this export with a manual Count
  // Adjustment, and what it does — so a recipient can see why that event's
  // Total doesn't equal its own Internal + External figures (both of which
  // stay real/unadjusted), instead of assuming the sheet is broken.
  function countAdjustedFootnote(rows) {
    const parts = rows
      .map((r) => {
        const entry = findCountAdjustment(r.eventNameNorm);
        if (!entry) return null;
        const desc = entry.mode === "fixed"
          ? `fixed at ${indianFormat(entry.value)}`
          : `real count ${entry.value >= 0 ? "+" : ""}${indianFormat(entry.value)}`;
        return `${r.eventName} (${desc})`;
      })
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    if (!parts.length) return "";
    return `The following event(s) have a manual Count Adjustment applied to their Total figures only ` +
      `(Internal/External figures above are the real, unadjusted numbers): ${parts.join(", ")}. `;
  }

  async function downloadCommitteeReport(opts) {
    opts = opts || {};
    if (!state.hasGeneratedReport) {
      showBanner("Generate a report first (Uploads page) before downloading.", "warn");
      return;
    }
    const reportDate = getReportDate();
    const removeFinished = !opts.forceKeepFinished && el("committeeRemoveFinishedCheckbox").checked;
    const includeCancelled = opts.forceIncludeCancelled || el("committeeIncludeCancelledCheckbox").checked;
    let rows = state.committeeRows;
    if (removeFinished) {
      rows = rows.filter((r) => !isEventFinished(r, reportDate));
    }
    if (!includeCancelled) {
      rows = rows.filter((r) => !isEventCancelled(r.eventNameNorm));
    }
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("R&R Summary");

    const headerRow = ws.addRow([
      "EVENT CATEGORY", "EVENT NAME", "INTERNAL PAID", "EXTERNAL PAID", "TOTAL PAID", "TOTAL ALLOTTED",
    ]);
    headerRow.font = { bold: true };

    rows.forEach((r) => {
      const row = ws.addRow([
        r.category,
        r.eventName,
        r.internalPaid === null ? null : r.internalPaid,
        r.externalPaid === null ? null : r.externalPaid,
        r.totalPaid,
        r.totalAllotted === null ? null : r.totalAllotted,
      ]);
      row.eachCell({ includeEmpty: true }, (cell) => {
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: r.rowArgb } };
      });
    });

    // A short, self-documenting footer so anyone receiving this file (with
    // no access to this app) can see exactly how it was produced.
    ws.addRow([]);
    const tierLegend = CONFIG.committeeTiers
      .map((t, i) => {
        const prevMax = i === 0 ? 0 : CONFIG.committeeTiers[i - 1].max + 1;
        const label = ["red", "orange", "yellow", "green"][i] || "";
        const range = t.max === Infinity ? `${prevMax}+` : `${prevMax}-${t.max}`;
        return `${label} = ${range}`;
      })
      .join(", ");
    ws.addRow([
      `Row color is by Total Paid: ${tierLegend}. Paid = headcount (Number of Participants) with Payment ` +
      `Status = Paid; for a fully free event (Amount = 0 on every row) the full registered headcount is used ` +
      `instead, since a free registration has nothing to mark Paid against. A blank Internal/External Paid cell means ` +
      `the event has no rows at all in that file (as opposed to 0, meaning rows exist but nobody paid). ` +
      `Category and Total Allotted come from the Normal/Premium/Esports Master Sheets uploaded in the app ` +
      `(Esports Master Sheet presence -> "Esports", else Premium Events Master Sheet presence -> "Pre-Events"; ` +
      `Total Allotted uses the larger figure when an event appears in both the Normal and Premium sheets). ` +
      teamCountedFootnote(rows) +
      countAdjustedFootnote(rows) +
      `Generated ${formatDisplayDateTime(new Date())}.`,
    ]);
    ws.mergeCells(`A${ws.lastRow.number}:F${ws.lastRow.number}`);
    ws.getCell(`A${ws.lastRow.number}`).alignment = { wrapText: true, vertical: "top" };
    ws.getCell(`A${ws.lastRow.number}`).font = { italic: true, size: 9, color: { argb: "FF666666" } };

    ws.columns = [
      { width: 14 }, { width: 42 }, { width: 14 }, { width: 14 }, { width: 12 }, { width: 15 },
    ];

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${EVENT_CONFIG.filePrefix}_Committee_Report_${formatDDMMYY(reportDate)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copySummary() {
    const text = el("summaryText").value;
    try {
      await navigator.clipboard.writeText(text);
      el("copyStatus").textContent = "Copied!";
    } catch (e) {
      // Fallback for browsers without Clipboard API permission
      el("summaryText").select();
      document.execCommand("copy");
      el("copyStatus").textContent = "Copied!";
    }
    setTimeout(() => (el("copyStatus").textContent = ""), 2000);
  }

  /* ------------------------------------------------------------------ *
   * 12. WIRING / INIT
   * ------------------------------------------------------------------ */

  function initCollapsible() {
    document.querySelectorAll(".collapsible-toggle").forEach((btn) => {
      btn.addEventListener("click", () => {
        btn.closest(".collapsible").classList.toggle("collapsed");
      });
    });
  }

  // Store.set returns false when the browser refuses the write (private
  // mode, storage full, site data blocked). That used to be discarded, so
  // the success banner promised "it'll be used automatically from now on"
  // and the status line said "you don't need to upload this again" for a
  // file that was never actually saved — and after a reload it was gone,
  // taking the finished-events filter's date data with it.
  function savedNote(ok) {
    return ok
      ? " It'll be used automatically from now on."
      : " NOTE: it could not be saved on this device (browser storage is full or blocked), so it will need re-uploading next visit.";
  }

  function initMasterUploads() {
    renderMasterStatus();

    el("generalMasterReplaceBtn").addEventListener("click", () => el("generalMasterInput").click());
    el("premiumMasterReplaceBtn").addEventListener("click", () => el("premiumMasterInput").click());
    el("esportsMasterReplaceBtn").addEventListener("click", () => el("esportsMasterInput").click());

    el("generalMasterInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = await parseGeneralMasterFile(file);
        state.masterGeneral = parsed;
        const saved = Store.set(CONFIG.storageKeys.masterGeneral, parsed);
        renderMasterStatus();
        refreshMasterDerivedState();
        const refreshedNote = state.hasGeneratedReport ? " Your current report has been refreshed with it." : "";
        showBanner(`Normal Events Master Sheet loaded: ${parsed.meta.rowCount} events found.${refreshedNote}${savedNote(saved)}`, "success");
      } catch (err) {
        showBanner(err.message, "error");
      } finally {
        e.target.value = "";
      }
    });

    el("premiumMasterInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = await parsePremiumMasterFile(file);
        state.masterPremium = parsed;
        const saved = Store.set(CONFIG.storageKeys.masterPremium, parsed);
        renderMasterStatus();
        refreshMasterDerivedState();
        const refreshedNote = state.hasGeneratedReport ? " Your current report has been refreshed with it." : "";
        showBanner(`Premium Events Master Sheet loaded: ${parsed.meta.rowCount} events found.${refreshedNote}${savedNote(saved)}`, "success");
      } catch (err) {
        showBanner(err.message, "error");
      } finally {
        e.target.value = "";
      }
    });

    el("esportsMasterInput").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const parsed = await parseEsportsMasterFile(file);
        state.masterEsports = parsed;
        const saved = Store.set(CONFIG.storageKeys.masterEsports, parsed);
        renderMasterStatus();
        refreshMasterDerivedState();
        const refreshedNote = state.hasGeneratedReport ? " Your current report has been refreshed with it." : "";
        showBanner(`Esports Master Sheet loaded: ${parsed.meta.rowCount} events found.${refreshedNote}${savedNote(saved)}`, "success");
      } catch (err) {
        showBanner(err.message, "error");
      } finally {
        e.target.value = "";
      }
    });
  }

  // Rebuilds everything that's derived from the master catalog (Category,
  // Total Allotted, fees, End Date, Association Name, ...) against whatever
  // Internal/External registration rows are already loaded, and re-renders
  // the pages built from that data. Called once at the end of Generate
  // Report, and again any time a master sheet is replaced/uploaded AFTER a
  // report already exists — otherwise a corrected master sheet (a fixed End
  // Date, an updated capacity, a newly-added event) would silently have no
  // effect until the user thought to re-run Generate Report, even though
  // its own success banner already claims it's "used automatically from now
  // on." Re-parsing the Internal/External files themselves isn't needed
  // here — only the master-derived numbers change, not the raw registration
  // data — so this is safe to call as often as a master sheet changes.
  function refreshMasterDerivedState() {
    const masterCatalog = buildMasterCatalog(
      state.masterGeneral ? state.masterGeneral.events : {},
      state.masterPremium ? state.masterPremium.events : {},
      state.masterEsports ? state.masterEsports.events : {}
    );
    state.masterCatalog = masterCatalog;
    state.eventRows = buildEventWiseReport(state.internalRows, state.externalRows, masterCatalog);
    state.committeeRows = buildCommitteeReport(state.internalRows, state.externalRows, masterCatalog);

    if (!state.hasGeneratedReport) return;

    // A cancelled event is left out of every report, every download, the
    // Club/Event lookup and Participant Mail — but its registrations used to
    // keep counting towards these Dashboard cards and the copy-paste summary
    // beside them. That put a number on screen (and in the daily mail the
    // committee pastes it into) that the attached report flatly contradicted.
    // Same scope everywhere now, with a note on the page saying so.
    const liveInternal = state.internalRows.filter((r) => !isEventCancelled(r.eventNameNorm));
    const liveExternal = state.externalRows.filter((r) => !isEventCancelled(r.eventNameNorm));
    const liveEventNorms = state.eventRows
      .filter((r) => !isEventCancelled(r.eventNameNorm))
      .map((r) => r.eventNameNorm);
    const allRows = liveInternal.concat(liveExternal);
    const internalDash = computeDashboard(liveInternal);
    const externalDash = computeDashboard(liveExternal);
    // Internal/External stay real; only the combined TOTAL card picks up
    // any Count Adjustments — see the comment above countFor. The event
    // scope is passed explicitly so a fixed-count event with zero real
    // registrations (e.g. Solar Heist) still gets folded into the
    // portal-wide Total/Paid cards.
    const overallDash = applyCountAdjustments(computeDashboard(allRows), allRows, liveEventNorms);

    renderDashboardScopeNote();
    renderStats(internalDash, externalDash, overallDash);
    renderSummary(internalDash, externalDash, overallDash);
    renderEventTable();
    renderClubNamesDatalist();
    renderEventNamesDatalist();
    populatePmEventDatalist();
    populateCeEventDatalist();
    if (typeof populateTcEventDatalist === "function") populateTcEventDatalist();
    if (typeof renderTeamCountEventsList === "function") renderTeamCountEventsList();
    if (typeof populateCaEventDatalist === "function") populateCaEventDatalist();
    if (typeof renderCountAdjustmentsList === "function") renderCountAdjustmentsList();
    if (typeof populateMeEventDatalist === "function") populateMeEventDatalist();
    if (typeof renderMergedEventsList === "function") renderMergedEventsList();
  }

  // The Participant Details Sheet is picked up from the Uploads page along
  // with the registration files. Parsed here (rather than on change) so one
  // Generate Report click validates all three files together.
  async function loadCollegeMapFromUploads() {
    const input = el("collegeMapInput");
    const file = input && input.files ? input.files[0] : null;
    if (!file) return { ok: true, uploaded: false };
    const parsed = await parseCollegeMappingFile(file);
    state.collegeMap = parsed;
    state.collegeMapIsFresh = true;
    const saved = Store.set(CONFIG.storageKeys.collegeMap, parsed);
    renderCollegeMapStatus();
    updateIitNitVisibility();
    return { ok: true, uploaded: true, rowCount: parsed.meta.rowCount, saved };
  }

  async function handleGenerateReport() {
    clearBanners();
    const internalFile = el("internalFileInput").files[0];
    const externalFile = el("externalFileInput").files[0];

    if (!internalFile && !externalFile) {
      showBanner("Please choose at least one file (Internal or External Registrations) before generating a report.", "error");
      return;
    }

    // Parse the details sheet first: it decides colleges for the IIT/NIT
    // Report and fills participants' emails in Participant Mail, so a report
    // built without one is quietly missing data in two places.
    let collegeMapNote = "";
    try {
      const res = await loadCollegeMapFromUploads();
      if (res.uploaded) {
        collegeMapNote = ` Participant Details Sheet: ${res.rowCount} participant(s).` +
          (res.saved ? "" : " (Could not be saved on this device.)");
      }
    } catch (err) {
      showBanner(`Participant Details Sheet: ${err.message}`, "error");
      return;
    }
    if (!state.collegeMap) {
      showBanner(
        "Please also choose the Participant Details Sheet (the External User Details Report) before generating a report — " +
        "it supplies the colleges for the IIT/NIT Report and the participants' email IDs in Participant Mail.",
        "error"
      );
      return;
    }

    const warnings = [];
    let internalParsed = { rows: [] };
    let externalParsed = { rows: [] };

    try {
      if (internalFile) {
        internalParsed = await parseRegistrationFile(internalFile, "internal");
        warnings.push(...internalParsed.warnings);
      } else {
        warnings.push("No Internal Registrations file provided — internal figures will show as zero.");
      }
      if (externalFile) {
        externalParsed = await parseRegistrationFile(externalFile, "external");
        warnings.push(...externalParsed.warnings);
      } else {
        warnings.push("No External Registrations file provided — external figures will show as zero.");
      }
    } catch (err) {
      showBanner(err.message, "error");
      return;
    }

    state.internalRows = internalParsed.rows;
    state.externalRows = externalParsed.rows;

    if (!state.masterGeneral && !state.masterPremium) {
      warnings.push(
        "No master sheet is loaded yet, so Total Allotted and Amount (Excl. GST) will be blank/zero for every event, and every event will show as Normal category. Upload the master sheets under Events Master Sheets."
      );
    }

    // Duplicate detection (informational only — nothing is removed automatically)
    const allRows = state.internalRows.concat(state.externalRows);
    const dupes = detectDuplicates(allRows);
    if (dupes.exactDuplicateCount > 0 || dupes.idDuplicateGroupCount > 0) {
      showBanner(
        "Possible duplicate entries were found. They have NOT been removed automatically — figures below include them.",
        "warn",
        [
          dupes.exactDuplicateCount > 0 ? `${dupes.exactDuplicateCount} fully identical duplicate row(s).` : null,
          dupes.idDuplicateGroupCount > 0
            ? `${dupes.idDuplicateGroupCount} registrant(s) appear more than once for the same event (${dupes.idDuplicateExtraRows} extra row(s)).`
            : null,
        ].filter(Boolean)
      );
    }

    if (warnings.length) {
      showBanner("Heads up:", "warn", warnings);
    }

    state.hasGeneratedReport = true;
    refreshMasterDerivedState();
    state.search = "";
    el("searchEventInput").value = "";
    renderEventTable();
    // Any previous club/event-lookup search is now stale — clear it rather
    // than leaving a checklist built from the old report on screen.
    state.currentMatches = [];
    state.selectedEventNorms = new Set();
    if (el("clubEventsChecklistWrap")) el("clubEventsChecklistWrap").hidden = true;
    if (el("clubLookupText")) el("clubLookupText").value = "";
    if (el("committeeMailText")) el("committeeMailText").value = "";
    // Any previous Participant Mail search is now stale for the same reason.
    state.participantMail = { ...state_pmDefaults };
    if (el("pmMatchList")) { el("pmMatchList").hidden = true; el("pmMatchList").innerHTML = ""; }
    if (el("pmResultWrap")) el("pmResultWrap").hidden = true;
    if (el("pmEventInput")) el("pmEventInput").value = "";
    // Any previous IIT/NIT report result is now stale for the same reason.
    state.iitnit = { lastResult: null };
    if (el("iitnitResultWrap")) el("iitnitResultWrap").hidden = true;

    // Reveal the pages that depend on a generated report, replacing their
    // empty-state placeholders.
    el("dashboardEmptyState").hidden = true;
    el("dashboardContent").hidden = false;
    el("eventReportEmptyState").hidden = true;
    el("eventReportContent").hidden = false;
    el("committeeEmptyState").hidden = true;
    el("committeeContent").hidden = false;
    el("clubLookupEmptyState").hidden = true;
    el("clubLookupContent").hidden = false;
    el("pmEmptyState").hidden = true;
    el("pmContent").hidden = false;
    updateIitNitVisibility();

    showBanner(`Files processed successfully.${collegeMapNote}`, "success");

    // Collapse the master-data panel out of the way, like the reference tool does.
    const masterCard = el("masterDataCard");
    if (!masterCard.classList.contains("collapsed")) {
      masterCard.classList.add("collapsed");
    }

    // Jump straight to the Dashboard page so the results are immediately visible.
    showPage("dashboard");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function initButtons() {
    el("generateReportBtn").addEventListener("click", handleGenerateReport);
    el("copySummaryBtn").addEventListener("click", copySummary);
    el("downloadOverallReportBtn").addEventListener("click", downloadOverallReport);
    el("downloadCommitteeReportBtn").addEventListener("click", downloadCommitteeReport);
    el("searchEventBtn").addEventListener("click", () => {
      state.search = el("searchEventInput").value.trim();
      renderEventTable();
    });
    el("searchEventInput").addEventListener("keyup", (e) => {
      state.search = e.target.value.trim();
      renderEventTable();
      if (e.key === "Enter") e.preventDefault();
    });
  }

  function initClubLookup() {
    function runClubLookup() {
      const query = el("clubLookupInput").value.trim();
      el("clubLookupCopyStatus").textContent = "";

      if (!state.hasGeneratedReport) {
        applyEventMatches([]);
        showBanner("Generate a report first (upload the registration files above) before looking up a club's events.", "warn");
        return;
      }
      if (!query) {
        applyEventMatches([]);
        showBanner("Type a club or association name to look up its events.", "warn");
        return;
      }
      if (!listKnownClubNames().length) {
        applyEventMatches([]);
        showBanner(
          "No Association Name data was found in your uploaded master sheet(s), so club lookup has nothing to search. " +
          "Make sure the Normal/Premium Events Master Sheet you uploaded has an \"Association Name\" column filled in.",
          "warn"
        );
        return;
      }

      const matches = findClubEvents(query);
      if (!matches.length) {
        applyEventMatches([]);
        showBanner(
          `No events found for a club/association matching "${query}". Start typing in the box to see suggestions from ` +
          `your uploaded master sheets, and pick one from the dropdown to be sure of the exact spelling.`,
          "warn"
        );
        return;
      }
      applyEventMatches(matches);
    }

    function runEventLookup() {
      const query = el("eventLookupInput").value.trim();
      el("clubLookupCopyStatus").textContent = "";

      if (!state.hasGeneratedReport) {
        applyEventMatches([]);
        showBanner("Generate a report first (upload the registration files above) before looking up an event.", "warn");
        return;
      }
      if (!query) {
        applyEventMatches([]);
        showBanner("Type an event name to look it up.", "warn");
        return;
      }

      const matches = findEventMatches(query);
      if (!matches.length) {
        applyEventMatches([]);
        // A cancelled event is deliberately left out of this lookup, but
        // saying "no event found" made that look like a typo — or like the
        // event had gone missing from the app. Name the real reason.
        const cancelledMatch = listAllKnownEvents().find((e) => {
          return isEventCancelled(e.eventNameNorm) && normalizeClubText(e.eventName).includes(normalizeClubText(query));
        });
        showBanner(
          cancelledMatch
            ? `"${cancelledMatch.eventName}" is marked as Cancelled, so it's excluded from the Club/Event lookup. ` +
              `Manage cancelled events from the Cancelled Events page.`
            : `No event found matching "${query}". Start typing in the box to see suggestions from your uploaded master ` +
              `sheets, and pick one from the dropdown to be sure of the exact spelling.`,
          "warn"
        );
        return;
      }
      applyEventMatches(matches);
    }

    el("clubLookupBtn").addEventListener("click", runClubLookup);
    el("clubLookupInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runClubLookup();
      }
    });

    el("eventLookupBtn").addEventListener("click", runEventLookup);
    el("eventLookupInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runEventLookup();
      }
    });

    el("clubSelectAllCheckbox").addEventListener("change", (e) => {
      if (e.target.checked) {
        state.currentMatches.forEach((m) => state.selectedEventNorms.add(m.eventNameNorm));
      } else {
        state.selectedEventNorms.clear();
      }
      document.querySelectorAll(".club-event-checkbox").forEach((cb) => {
        cb.checked = state.selectedEventNorms.has(cb.dataset.norm);
      });
      updateMailFromSelection();
    });

    el("clubLookupCopyBtn").addEventListener("click", async () => {
      const text = el("clubLookupText").value;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        el("clubLookupCopyStatus").textContent = "Copied!";
      } catch (e) {
        el("clubLookupText").select();
        document.execCommand("copy");
        el("clubLookupCopyStatus").textContent = "Copied!";
      }
      setTimeout(() => (el("clubLookupCopyStatus").textContent = ""), 2000);
    });
  }

  // The Other Committees page: its own "remove finished events" checkbox,
  // the (moved) committee-report download button, and the new Copy Mail
  // button that reproduces the reference email's "PFA updated until ..."
  // text using the shared Report Date.
  // Generic "copy this element's text to the clipboard, then flash a status
  // message" helper — shared by the Subject and Copy Mail buttons below.
  async function copyFieldToClipboard(fieldEl, statusEl) {
    const text = fieldEl.value;
    statusEl.textContent = "";
    try {
      await navigator.clipboard.writeText(text);
      statusEl.textContent = "Copied!";
    } catch (e) {
      fieldEl.select();
      document.execCommand("copy");
      statusEl.textContent = "Copied!";
    }
    setTimeout(() => (statusEl.textContent = ""), 2000);
  }

  function initCommitteePage() {
    // The subject is fixed (doesn't depend on the Report Date), so it's
    // filled in up front rather than waiting for a button click.
    el("committeeMailSubject").value = COMMITTEE_MAIL_SUBJECT;

    el("copyCommitteeSubjectBtn").addEventListener("click", () => {
      copyFieldToClipboard(el("committeeMailSubject"), el("committeeSubjectCopyStatus"));
    });

    el("copyCommitteeMailBtn").addEventListener("click", () => {
      el("committeeMailText").value = buildCommitteeMailText(getReportDate());
      copyFieldToClipboard(el("committeeMailText"), el("committeeMailCopyStatus"));
    });
  }

  // A single Report Date, mirrored across every ".report-date-input" field
  // (currently one in the Downloads panel, one on the Other Committees
  // page) — editing either one updates state.reportDate and syncs the rest.
  // Defaults to today; drives both "remove finished events" cutoffs and the
  // committee mail's date.
  function initReportDateInputs() {
    const inputs = document.querySelectorAll(".report-date-input");
    inputs.forEach((inp) => {
      inp.value = state.reportDate;
      inp.addEventListener("change", () => {
        state.reportDate = inp.value || todayISODate();
        inputs.forEach((other) => {
          if (other !== inp) other.value = state.reportDate;
        });
      });
    });
  }

  /* ------------------------------------------------------------------ *
   * 12b. PARTICIPANT MAIL
   *     One event at a time: an Internal+External participant-level Excel
   *     (name/reg no/team info, not just headcounts) plus a matching mail
   *     draft. Sourced from state.internalRows/externalRows directly (not
   *     the master catalog), so an event with registrations but no master
   *     sheet entry still shows up here.
   * ------------------------------------------------------------------ */

  const state_pmDefaults = { eventName: null, eventNameNorm: null };

  // Every event with at least one registration (Internal or External),
  // regardless of whether it's in a master sheet — the Participant Mail
  // page's own autocomplete list, distinct from listKnownEventNames() (which
  // is master-sheet-only and powers Club/Event Email Lookup instead).
  function listRegisteredEventNames() {
    const set = new Set();
    (state.eventRows || []).forEach((r) => {
      if (r.eventName && !isEventCancelled(r.eventNameNorm)) set.add(r.eventName);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  function findRegisteredEventMatches(query) {
    const q = normalizeClubText(query);
    if (!q) return [];
    const matches = [];
    (state.eventRows || []).forEach((r) => {
      if (normalizeClubText(r.eventName).includes(q)) {
        matches.push({ eventName: r.eventName, eventNameNorm: r.eventNameNorm });
      }
    });
    matches.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return matches;
  }

  function populatePmEventDatalist() {
    const list = el("pmEventNamesDatalist");
    list.innerHTML = "";
    listRegisteredEventNames().forEach((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      list.appendChild(opt);
    });
  }

  function buildParticipantMailText(eventName) {
    return [
      "Dear CC,",
      "",
      `PFA registered participants details of the event "${eventName}".`,
      "",
      "Note: the Internal sheet lists each participant's Reg No only; the External sheet additionally includes their Email ID.",
    ].join("\n");
  }

  function selectPmEvent(eventName, eventNameNorm) {
    state.participantMail = { eventName, eventNameNorm };
    el("pmMatchList").hidden = true;
    el("pmMatchList").innerHTML = "";
    el("pmSelectedEventName").textContent = eventName;
    el("pmMailText").value = buildParticipantMailText(eventName);
    el("pmResultWrap").hidden = false;
  }

  function runPmFind() {
    el("pmCopyStatus").textContent = "";
    if (!state.hasGeneratedReport) {
      showBanner("Generate a report first (upload the registration files above) before looking up an event.", "warn");
      return;
    }
    const query = el("pmEventInput").value.trim();
    if (!query) {
      showBanner("Type an event name to look it up.", "warn");
      return;
    }
    const rawMatches = findRegisteredEventMatches(query);
    const matches = rawMatches.filter((m) => !isEventCancelled(m.eventNameNorm));
    if (!matches.length) {
      el("pmResultWrap").hidden = true;
      el("pmMatchList").hidden = true;
      const cancelledMatch = rawMatches.find((m) => isEventCancelled(m.eventNameNorm));
      if (cancelledMatch) {
        showBanner(
          `"${cancelledMatch.eventName}" is marked as Cancelled and is excluded from Participant Mail. Manage ` +
          `cancelled events from the Cancelled Events page.`,
          "warn"
        );
      } else {
        showBanner(
          `No event with any registrations found matching "${query}". Start typing to see suggestions, and pick one ` +
          `from the dropdown to be sure of the exact spelling.`,
          "warn"
        );
      }
      return;
    }
    if (matches.length === 1) {
      selectPmEvent(matches[0].eventName, matches[0].eventNameNorm);
      return;
    }
    // More than one match (e.g. the query is a substring of several event
    // names) — let the organizer pick the exact one rather than guessing.
    el("pmResultWrap").hidden = true;
    const wrap = el("pmMatchList");
    wrap.innerHTML = "";
    matches.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-match-row";
      btn.textContent = m.eventName;
      btn.addEventListener("click", () => selectPmEvent(m.eventName, m.eventNameNorm));
      wrap.appendChild(btn);
    });
    wrap.hidden = false;
  }

  // Pastel fills (readable with default black text) for grouping teammates
  // in the Participant Mail export by their team registration. Repeats once
  // exhausted — fine per the request, since it's just a visual grouping aid.
  const TEAM_COLOR_PALETTE = [
    "FFDDEBF7", "FFE2EFDA", "FFFFF2CC", "FFFCE4D6",
    "FFEAD1DC", "FFD9D2E9", "FFD0E0E3", "FFF4CCCC",
  ];

  // Expands each registration row into itself plus one extra row per
  // teammate (the "Team Reg Nos"/"Team GR Nos" field — see
  // extractTrailingRowValues/parseRegistrationFile — already excludes the
  // row's own duplicated ID, so every id left here is a genuine teammate).
  // Teammates aren't individually named/emailed anywhere in the source
  // files, so their synthetic row only carries their ID and the shared team
  // name, leaving Name/Email blank. Every row belonging to the same original
  // team registration gets the same colorIdx (cycled per team so different
  // teams get different colors); a solo registration (no teammates) gets
  // colorIdx null, i.e. no fill.
  function expandTeamRows(rows, idField, teamIdsField, knownById) {
    const out = [];
    const seenIds = new Set();
    const teamColorByKey = new Map();
    let teamCounter = 0;
    rows.forEach((r) => {
      const ownId = String(r[idField] || "").trim().toUpperCase();
      const teamIds = splitGrNoList(r[teamIdsField]).filter((id) => id.toUpperCase() !== ownId);

      // One team, one colour — keyed by the team's actual membership rather
      // than by source row. The same team is often submitted twice (each
      // member registering it), which used to allocate two colours and print
      // every member twice, making one team look like two.
      let colorIdx = null;
      if (teamIds.length) {
        const key = [ownId, ...teamIds.map((t) => t.toUpperCase())].sort().join("|");
        if (!teamColorByKey.has(key)) {
          teamColorByKey.set(key, teamCounter++ % TEAM_COLOR_PALETTE.length);
        }
        colorIdx = teamColorByKey.get(key);
      }

      if (!seenIds.has(ownId)) {
        seenIds.add(ownId);
        out.push({ row: r, colorIdx });
      }
      teamIds.forEach((tid) => {
        const key = tid.toUpperCase();
        if (seenIds.has(key)) return; // already listed, with better data
        seenIds.add(key);
        // A teammate's name/email usually IS known — they're a registrant on
        // some other row of the same file. Blanking those unconditionally
        // threw away contact details the export already had (75 of 1,468
        // external teammate rows shipped with an empty Email ID that was
        // sitting right there in the same upload).
        const known = knownById ? knownById.get(key) : null;
        out.push({
          row: { ...r, [idField]: tid, name: (known && known.name) || "", emailId: (known && known.emailId) || "" },
          colorIdx,
        });
      });
    });
    return out;
  }

  // Index of every ID that appears as a row's OWN registrant, so a teammate
  // row can be filled in with the name/email that file already knows.
  function buildKnownParticipantIndex(rows, idField) {
    const map = new Map();
    rows.forEach((r) => {
      const id = String(r[idField] || "").trim().toUpperCase();
      if (!id) return;
      const existing = map.get(id);
      if (existing && existing.name && existing.emailId) return;
      map.set(id, { name: r.name || (existing && existing.name) || "", emailId: r.emailId || (existing && existing.emailId) || "" });
    });
    return map;
  }

  // Overlays the Participant Details Sheet's email onto a GR-No-keyed index
  // of known participants, adding anyone the registration file never named.
  function applyDetailsSheetEmails(knownById) {
    const byGrNo = state.collegeMap && state.collegeMap.byGrNo;
    if (!byGrNo) return knownById;
    Object.keys(byGrNo).forEach((grNo) => {
      const profile = byGrNo[grNo] || {};
      if (!profile.email && !profile.name) return;
      const key = String(grNo).trim().toUpperCase();
      const existing = knownById.get(key) || { name: "", emailId: "" };
      knownById.set(key, {
        name: existing.name || profile.name || "",
        emailId: profile.email || existing.emailId || "",
      });
    });
    return knownById;
  }

  async function downloadPmExcel() {
    const pm = state.participantMail;
    if (!pm || !pm.eventNameNorm) return;
    const includeUnpaid = el("pmIncludeUnpaidCheckbox").checked;
    const isPaidRow = (r) => r.paymentStatus.trim().toLowerCase() === "paid";
    // Match every spelling of this event, not just the one that was picked.
    // An aliased event is offered here under whichever name the report row
    // carries, while its registrations carry the OTHER name — an exact
    // comparison therefore exported a completely empty workbook (0 rows on
    // both sheets) for an event with 56 real registrations, with nothing on
    // screen to say why. Same alias-aware matching every other report uses.
    const pmNames = eventNameAliasSet(pm.eventNameNorm);
    let internal = state.internalRows.filter((r) => pmNames.has(r.eventNameNorm));
    let external = state.externalRows.filter((r) => pmNames.has(r.eventNameNorm));
    if (!includeUnpaid) {
      // A free event has no payment to have been made, so nobody on it is
      // ever marked "Paid" — filtering to paid-only used to hand back a
      // workbook with nothing but header rows for every free event (the
      // fest's biggest, DevJams'26, exported 0 of its 4,234 participants).
      // "Paid only" means "everyone who's actually coming", which for a
      // free event is everyone registered — the same rule the committee
      // report already applies (see effectivePaid).
      const internalAllFree = internal.length > 0 && internal.every((r) => r.amount === 0);
      const externalAllFree = external.length > 0 && external.every((r) => r.amount === 0);
      if (!internalAllFree) internal = internal.filter(isPaidRow);
      if (!externalAllFree) external = external.filter(isPaidRow);
    }

    // Built from the WHOLE file, not just this event's rows — a teammate here
    // is often a named registrant on some other event.
    const internalKnown = buildKnownParticipantIndex(state.internalRows, "idNumber");
    const externalKnown = buildKnownParticipantIndex(state.externalRows, "grNo");
    // The Participant Details Sheet has one row per profile, so it knows the
    // email of everyone — including the ~1,200 teammates who never registered
    // an event themselves and therefore appear nowhere as a registrant. It
    // takes precedence over the registration file's own email column because
    // it's the profile record and is re-exported fresh each day (verified
    // against the live files: 949 primary registrants matched it exactly,
    // with zero disagreements, so this only ever fills gaps in practice).
    applyDetailsSheetEmails(externalKnown);
    const internalExpanded = expandTeamRows(internal, "idNumber", "teamRegNos", internalKnown);
    const externalExpanded = expandTeamRows(external, "grNo", "teamGrNos", externalKnown);

    const wb = new ExcelJS.Workbook();

    function addSheet(name, headers, expanded, toCells, colWidths) {
      const ws = wb.addWorksheet(name);
      const headerRow = ws.addRow(headers);
      headerRow.font = { bold: true };
      expanded.forEach((item) => {
        const row = ws.addRow(toCells(item.row));
        if (item.colorIdx !== null) {
          const argb = TEAM_COLOR_PALETTE[item.colorIdx];
          row.eachCell({ includeEmpty: true }, (cell) => {
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb } };
          });
        }
      });
      ws.columns = colWidths.map((width) => ({ width }));
    }

    addSheet(
      "Internal", ["Name", "Reg No", "Team Name", "Team Reg Nos"], internalExpanded,
      (r) => [r.name, r.idNumber, r.teamName || "", r.teamRegNos || ""],
      [28, 18, 22, 28]
    );
    // Email ID is resolved through the details sheet for EVERY external row,
    // the registrant's own included — so a profile whose email was updated
    // after they registered goes out with the current address, and a blank in
    // the registration file is filled rather than shipped empty.
    const emailFor = (r) => {
      const known = externalKnown.get(String(r.grNo || "").trim().toUpperCase());
      return (known && known.emailId) || r.emailId || "";
    };
    addSheet(
      "External", ["GR No", "Name", "Email ID", "Team GR Nos"], externalExpanded,
      (r) => [r.grNo || "", r.name, emailFor(r), r.teamGrNos || ""],
      [18, 28, 30, 28]
    );

    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const safeName = pm.eventName.trim().replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+/g, "_") || "Event";
    a.href = url;
    a.download = `${EVENT_CONFIG.filePrefix}_${safeName}_Participants.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function initParticipantMailPage() {
    state.participantMail = { ...state_pmDefaults };

    el("pmFindBtn").addEventListener("click", runPmFind);
    el("pmEventInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runPmFind();
      }
    });

    el("pmDownloadBtn").addEventListener("click", downloadPmExcel);

    el("pmCopyMailBtn").addEventListener("click", () => {
      copyFieldToClipboard(el("pmMailText"), el("pmCopyStatus"));
    });

    el("pmOpenMailBtn").addEventListener("click", () => {
      const body = el("pmMailText").value;
      window.location.href = `mailto:?body=${encodeURIComponent(body)}`;
    });
  }

  /* ------------------------------------------------------------------ *
   * 12c. CANCELLED EVENTS
   *     A small persisted list of event names marked cancelled (state and
   *     the isEventCancelled/addCancelledEvent/removeCancelledEvent helpers
   *     live up in section 9, next to state.cancelledEvents itself, since
   *     every other page/report checks isEventCancelled() too). This
   *     section is just the page that manages the list, plus its own
   *     "download the full report anyway" shortcuts.
   * ------------------------------------------------------------------ */

  // Union of every event name known to the app right now — from the master
  // catalog (so a cancelled event with zero registrations so far can still
  // be found and marked) and from actual registrations (so an event that
  // isn't in any master sheet can still be found too). Already-cancelled
  // events are left out, since they're already on the list below and
  // shouldn't be offered to add a second time.
  // Every event the app knows about right now, each listed ONCE: the
  // Event-wise Report's own rows first (so an event that has registrations
  // is offered under the spelling those registrations use, and a merged
  // event under the name the user kept), then any master-sheet event that
  // hasn't already been covered by one of its other spellings. Every
  // "pick an event" box in the app is built from this, so none of them can
  // offer the same event twice under two names.
  function listAllKnownEvents() {
    const out = [];
    const seen = new Set();
    const add = (norm, displayName) => {
      if (!displayName || seen.has(norm)) return;
      let aliasSeen = false;
      eventNameAliasSet(norm).forEach((n) => { if (n !== norm && seen.has(n)) aliasSeen = true; });
      if (aliasSeen) return;
      seen.add(norm);
      out.push({ eventNameNorm: norm, eventName: displayName });
    };
    (state.eventRows || []).forEach((r) => add(r.eventNameNorm, r.eventName));
    Object.keys(state.masterCatalog || {}).forEach((norm) => {
      const entry = state.masterCatalog[norm] || {};
      add(canonicalNormFor(norm), canonicalNameFor(norm, entry.eventName));
    });
    // Each event is DISPLAYED under one name but must still be FINDABLE by
    // any of its other spellings — the master-sheet name of an aliased
    // event, or either side of a merge. Without this, an event listed as
    // "F1 ESports Championship" simply could not be found by typing "F1
    // Championship", which is what the master sheet and the committee's own
    // paperwork call it.
    out.forEach((e) => {
      const searchNames = new Set([normalizeClubText(e.eventName)]);
      eventNameAliasSet(e.eventNameNorm).forEach((n) => {
        searchNames.add(normalizeClubText(n));
        const entry = (state.masterCatalog || {})[n];
        if (entry && entry.eventName) searchNames.add(normalizeClubText(entry.eventName));
      });
      const group = findMergeGroup(e.eventNameNorm);
      if (group) {
        searchNames.add(normalizeClubText(group.keepName));
        group.members.forEach((m) => searchNames.add(normalizeClubText(m.eventName)));
      }
      e.searchNames = Array.from(searchNames).filter(Boolean);
    });
    out.sort((a, b) => a.eventName.localeCompare(b.eventName));
    return out;
  }

  // Shared plumbing for the "type an event name" boxes on the Cancelled /
  // Team-Count / Count Adjustments / Merged Events pages: same source list,
  // same substring matching, with each page supplying its own "already on
  // my list, don't offer it again" test.
  function findKnownEventMatches(query, excludeFn) {
    const q = normalizeClubText(query);
    if (!q) return [];
    return listAllKnownEvents().filter((e) => {
      const names = e.searchNames && e.searchNames.length ? e.searchNames : [normalizeClubText(e.eventName)];
      if (!names.some((n) => n.includes(q))) return false;
      return !(excludeFn && excludeFn(e.eventNameNorm));
    });
  }

  function fillEventDatalist(listId, excludeFn) {
    const list = el(listId);
    if (!list) return;
    list.innerHTML = "";
    listAllKnownEvents().forEach((e) => {
      if (excludeFn && excludeFn(e.eventNameNorm)) return;
      const opt = document.createElement("option");
      opt.value = e.eventName;
      list.appendChild(opt);
    });
  }

  function findCancellableEventMatches(query) {
    return findKnownEventMatches(query, isEventCancelled);
  }

  function populateCeEventDatalist() {
    fillEventDatalist("ceEventNamesDatalist", isEventCancelled);
  }

  function formatCancelledAddedAt(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return "";
    return formatDisplayDate(d);
  }

  function renderCancelledEventsList() {
    const items = state.cancelledEvents || [];
    el("ceCount").textContent = String(items.length);
    if (!items.length) {
      el("ceEmptyListState").hidden = false;
      el("ceListWrap").hidden = true;
      return;
    }
    el("ceEmptyListState").hidden = true;
    el("ceListWrap").hidden = false;
    const body = el("ceListBody");
    body.innerHTML = "";
    items.forEach((c) => {
      const tr = document.createElement("tr");

      const nameTd = document.createElement("td");
      nameTd.textContent = c.eventName;
      tr.appendChild(nameTd);

      const dateTd = document.createElement("td");
      dateTd.textContent = formatCancelledAddedAt(c.addedAt);
      tr.appendChild(dateTd);

      const actionTd = document.createElement("td");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary";
      btn.textContent = "Un-cancel";
      btn.addEventListener("click", () => {
        removeCancelledEvent(c.eventNameNorm);
        renderCancelledEventsList();
        refreshCancellationDependentUi();
        showBanner(`"${c.eventName}" is no longer marked as cancelled.`, "success");
      });
      actionTd.appendChild(btn);
      tr.appendChild(actionTd);

      body.appendChild(tr);
    });
  }

  // Everything whose contents depend on which events are cancelled. Called
  // right after a cancel/un-cancel so no search box keeps offering an event
  // its own search will then refuse to find, and the on-screen event table
  // agrees with what the downloads contain.
  function refreshCancellationDependentUi() {
    populateCeEventDatalist();
    if (typeof populatePmEventDatalist === "function") populatePmEventDatalist();
    if (typeof renderClubNamesDatalist === "function") renderClubNamesDatalist();
    if (typeof renderEventNamesDatalist === "function") renderEventNamesDatalist();
    // The Dashboard's cards and copy-paste summary now leave cancelled
    // events out (the downloads always did), so cancelling one has to
    // rebuild them rather than just the table — otherwise the screen keeps
    // showing the old total until the next Generate Report.
    if (state.hasGeneratedReport) {
      refreshMasterDerivedState();
    } else if (el("eventTableBody")) {
      renderEventTable();
    }
  }

  function confirmCeAdd(eventName) {
    addCancelledEvent(eventName);
    el("ceEventInput").value = "";
    el("ceMatchList").hidden = true;
    el("ceMatchList").innerHTML = "";
    renderCancelledEventsList();
    refreshCancellationDependentUi();
    showBanner(`"${eventName}" is now marked as Cancelled — it'll be left out of downloads by default.`, "success");
  }

  function runCeAdd() {
    const query = el("ceEventInput").value.trim();
    if (!query) {
      showBanner("Type an event name to mark as cancelled.", "warn");
      return;
    }
    const matches = findCancellableEventMatches(query);
    if (!matches.length) {
      el("ceMatchList").hidden = true;
      showBanner(`No event found matching "${query}" (or it's already marked as cancelled — check the list below).`, "warn");
      return;
    }
    if (matches.length === 1) {
      confirmCeAdd(matches[0].eventName);
      return;
    }
    // More than one match — let the organizer pick the exact one rather than guessing.
    const wrap = el("ceMatchList");
    wrap.innerHTML = "";
    matches.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-match-row";
      btn.textContent = m.eventName;
      btn.addEventListener("click", () => confirmCeAdd(m.eventName));
      wrap.appendChild(btn);
    });
    wrap.hidden = false;
  }

  /* ------------------------------------------------------------------ *
   * 13b. TEAM-COUNT EVENTS PAGE
   * ------------------------------------------------------------------ */

  function findTeamCountableMatches(query) {
    return findKnownEventMatches(query, isTeamCountEvent);
  }

  function populateTcEventDatalist() {
    fillEventDatalist("tcEventNamesDatalist", isTeamCountEvent);
  }

  // How many teams (i.e. registration rows) this event currently has in each
  // source file — shown on the list so it's obvious at a glance what the
  // switch actually did to the numbers.
  function teamCountsFor(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    return {
      internal: (state.internalRows || []).filter((r) => names.has(r.eventNameNorm)).length,
      external: (state.externalRows || []).filter((r) => names.has(r.eventNameNorm)).length,
    };
  }

  function renderTeamCountEventsList() {
    const items = state.teamCountEvents || [];
    if (el("tcCount")) el("tcCount").textContent = String(items.length);
    const empty = el("tcEmptyListState");
    const wrap = el("tcListWrap");
    const body = el("tcListBody");
    if (!body) return;
    body.innerHTML = "";
    if (!items.length) {
      if (empty) empty.hidden = false;
      if (wrap) wrap.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (wrap) wrap.hidden = false;

    items.forEach((c) => {
      const tr = document.createElement("tr");

      const nameTd = document.createElement("td");
      nameTd.textContent = c.eventName;
      tr.appendChild(nameTd);

      const countsTd = document.createElement("td");
      const counts = teamCountsFor(c.eventNameNorm);
      countsTd.textContent = state.hasGeneratedReport
        ? `${indianFormat(counts.internal)} / ${indianFormat(counts.external)}`
        : "—";
      tr.appendChild(countsTd);

      const dateTd = document.createElement("td");
      dateTd.textContent = formatCancelledAddedAt(c.addedAt);
      tr.appendChild(dateTd);

      const actionTd = document.createElement("td");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary";
      btn.textContent = "Count by people";
      btn.addEventListener("click", () => {
        removeTeamCountEvent(c.eventNameNorm);
        renderTeamCountEventsList();
        populateTcEventDatalist();
        refreshTeamCountDependentUi();
        showBanner(`"${c.eventName}" is back to counting individual participants.`, "success");
      });
      actionTd.appendChild(btn);
      tr.appendChild(actionTd);

      body.appendChild(tr);
    });
  }

  // Counts appear on the Dashboard and the Event-wise table, so both are
  // re-rendered the moment an event is added or removed — otherwise the
  // screen would disagree with the next download.
  function refreshTeamCountDependentUi() {
    if (!state.hasGeneratedReport) return;
    refreshMasterDerivedState();
  }

  function confirmTcAdd(eventName) {
    const added = addTeamCountEvent(eventName);
    el("tcEventInput").value = "";
    el("tcMatchList").hidden = true;
    el("tcMatchList").innerHTML = "";
    renderTeamCountEventsList();
    populateTcEventDatalist();
    refreshTeamCountDependentUi();
    const counts = teamCountsFor(normalizeEventName(eventName));
    const detail = state.hasGeneratedReport
      ? ` It currently has ${indianFormat(counts.internal)} internal and ${indianFormat(counts.external)} external team(s).`
      : "";
    showBanner(
      `"${eventName}" is now counted by teams everywhere, including every download.${detail}` +
      (added ? "" : " (Could not be saved on this device, so it will need re-adding next visit.)"),
      "success"
    );
  }

  function runTcAdd() {
    const query = el("tcEventInput").value.trim();
    if (!query) {
      showBanner("Type an event name to count by teams.", "warn");
      return;
    }
    const matches = findTeamCountableMatches(query);
    if (!matches.length) {
      el("tcMatchList").hidden = true;
      showBanner(`No event found matching "${query}" (or it's already counted by teams — check the list below).`, "warn");
      return;
    }
    if (matches.length === 1) {
      confirmTcAdd(matches[0].eventName);
      return;
    }
    const wrap = el("tcMatchList");
    wrap.innerHTML = "";
    matches.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-match-row";
      btn.textContent = m.eventName;
      btn.addEventListener("click", () => confirmTcAdd(m.eventName));
      wrap.appendChild(btn);
    });
    wrap.hidden = false;
  }

  function initTeamCountEventsPage() {
    renderTeamCountEventsList();
    populateTcEventDatalist();

    el("tcAddBtn").addEventListener("click", runTcAdd);
    el("tcEventInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runTcAdd();
      }
    });
  }

  /* ------------------------------------------------------------------ *
   * 13c. COUNT ADJUSTMENTS PAGE
   *     Manual per-event corrections to the combined Total Regs/Total
   *     Paid — a "fixed" event always shows the same number; an "offset"
   *     event always shows real-count-plus-N. See the comment above
   *     countFor() for exactly what this does and doesn't touch.
   * ------------------------------------------------------------------ */

  // Same search behaviour as Team-Count Events: an event already carrying
  // a Count Adjustment is left out of the search results (it's already on
  // the list below) — remove it there first to change its value.
  function findAdjustableMatches(query) {
    return findKnownEventMatches(query, isCountAdjusted);
  }

  function populateCaEventDatalist() {
    fillEventDatalist("caEventNamesDatalist", isCountAdjusted);
  }

  // The real, un-adjusted headcount for this event right now, split by
  // source (same countFor rule as everywhere else, so a team-counted event
  // that also has a Count Adjustment shows teams here, not people) — shown
  // on the list so it's obvious at a glance what the adjustment is actually
  // doing to the number.
  function realCountsFor(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    const internal = (state.internalRows || []).filter((r) => names.has(r.eventNameNorm));
    const external = (state.externalRows || []).filter((r) => names.has(r.eventNameNorm));
    const internalTotal = internal.reduce((sum, r) => sum + countFor(r), 0);
    const externalTotal = external.reduce((sum, r) => sum + countFor(r), 0);
    return { internal: internalTotal, external: externalTotal, combined: internalTotal + externalTotal };
  }

  function renderCountAdjustmentsList() {
    const items = state.countAdjustments || [];
    if (el("caCount")) el("caCount").textContent = String(items.length);
    const empty = el("caEmptyListState");
    const wrap = el("caListWrap");
    const body = el("caListBody");
    if (!body) return;
    body.innerHTML = "";
    if (!items.length) {
      if (empty) empty.hidden = false;
      if (wrap) wrap.hidden = true;
      return;
    }
    if (empty) empty.hidden = true;
    if (wrap) wrap.hidden = false;

    items.forEach((c) => {
      const tr = document.createElement("tr");

      const nameTd = document.createElement("td");
      nameTd.textContent = c.eventName;
      tr.appendChild(nameTd);

      const typeTd = document.createElement("td");
      typeTd.textContent = c.mode === "fixed"
        ? `Fixed = ${indianFormat(c.value)}`
        : `${c.value >= 0 ? "+" : ""}${indianFormat(c.value)}`;
      tr.appendChild(typeTd);

      const real = realCountsFor(c.eventNameNorm);
      const realTd = document.createElement("td");
      realTd.textContent = state.hasGeneratedReport
        ? `${indianFormat(real.internal)} / ${indianFormat(real.external)}`
        : "—";
      tr.appendChild(realTd);

      const adjTd = document.createElement("td");
      adjTd.textContent = state.hasGeneratedReport
        ? indianFormat(adjustedCount(c.eventNameNorm, real.combined))
        : "—";
      tr.appendChild(adjTd);

      const dateTd = document.createElement("td");
      dateTd.textContent = formatCancelledAddedAt(c.addedAt);
      tr.appendChild(dateTd);

      const actionTd = document.createElement("td");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary";
      btn.textContent = "Remove";
      btn.addEventListener("click", () => {
        removeCountAdjustment(c.eventNameNorm);
        renderCountAdjustmentsList();
        populateCaEventDatalist();
        refreshCountAdjustmentDependentUi();
        showBanner(`"${c.eventName}" no longer has a manual Count Adjustment — its real registration count is used again.`, "success");
      });
      actionTd.appendChild(btn);
      tr.appendChild(actionTd);

      body.appendChild(tr);
    });
  }

  // Counts appear on the Dashboard and the Event-wise table, so both are
  // re-rendered the moment an adjustment is added or removed — otherwise
  // the screen would disagree with the next download.
  function refreshCountAdjustmentDependentUi() {
    if (!state.hasGeneratedReport) return;
    refreshMasterDerivedState();
  }

  function confirmCaAdd(eventName) {
    const mode = el("caModeSelect").value === "offset" ? "offset" : "fixed";
    const rawValue = Number(el("caValueInput").value);
    if (!Number.isFinite(rawValue)) {
      showBanner("Enter a number for the adjustment value.", "warn");
      return;
    }
    const value = mode === "fixed" ? Math.max(0, Math.round(rawValue)) : Math.round(rawValue);
    const added = addCountAdjustment(eventName, mode, value);
    el("caEventInput").value = "";
    el("caValueInput").value = "";
    el("caMatchList").hidden = true;
    el("caMatchList").innerHTML = "";
    renderCountAdjustmentsList();
    populateCaEventDatalist();
    refreshCountAdjustmentDependentUi();
    const desc = mode === "fixed"
      ? `fixed at ${indianFormat(value)}`
      : `real count ${value >= 0 ? "+" : ""}${indianFormat(value)}`;
    showBanner(
      `"${eventName}"'s Total is now ${desc} everywhere, including every download.` +
      (added ? "" : " (Could not be saved on this device, so it will need re-adding next visit.)"),
      "success"
    );
  }

  function runCaAdd() {
    const query = el("caEventInput").value.trim();
    if (!query) {
      showBanner("Type an event name to add a Count Adjustment for.", "warn");
      return;
    }
    const rawValue = el("caValueInput").value;
    if (rawValue === "" || !Number.isFinite(Number(rawValue))) {
      showBanner("Enter a number for the adjustment value first.", "warn");
      return;
    }
    const matches = findAdjustableMatches(query);
    if (!matches.length) {
      el("caMatchList").hidden = true;
      showBanner(
        `No event found matching "${query}" (or it already has a Count Adjustment — remove it below first to change the value).`,
        "warn"
      );
      return;
    }
    if (matches.length === 1) {
      confirmCaAdd(matches[0].eventName);
      return;
    }
    const wrap = el("caMatchList");
    wrap.innerHTML = "";
    matches.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-match-row";
      btn.textContent = m.eventName;
      btn.addEventListener("click", () => confirmCaAdd(m.eventName));
      wrap.appendChild(btn);
    });
    wrap.hidden = false;
  }

  /* ------------------------------------------------------------------ *
   * 13d. MERGED EVENTS PAGE
   *     Two spellings of one event (usually a rename the master sheet and
   *     the registration files disagree about), counted as one everywhere.
   * ------------------------------------------------------------------ */

  function populateMeEventDatalist() {
    fillEventDatalist("meEventNamesDatalist", null);
  }

  // Combined registrations for a merge group as it stands today — shown on
  // the list so the effect of the merge is visible at a glance.
  function mergedRegsFor(eventNameNorm) {
    const names = eventNameAliasSet(eventNameNorm);
    const rows = (state.internalRows || []).concat(state.externalRows || [])
      .filter((r) => names.has(r.eventNameNorm));
    return rows.reduce((sum, r) => sum + countFor(r), 0);
  }

  // Events with registrations but no master entry, paired with a
  // similarly-named master event that has no registrations — the usual
  // signature of a rename the app can't know about on its own. Suggested,
  // never applied automatically.
  // Plain edit distance, capped — used to spot the one-character renames
  // ("Placelt 5.0" for "PlaceIt 5.0", "Stock War" for "Stock Wars") that
  // share no whole word and so slip past the word-overlap test below.
  function editDistance(a, b) {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > 3) return 99;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const curr = [i];
      for (let j = 1; j <= b.length; j++) {
        curr[j] = Math.min(
          prev[j] + 1,
          curr[j - 1] + 1,
          prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
        );
      }
      prev = curr;
    }
    return prev[b.length];
  }

  function findMergeSuggestions() {
    const rows = state.eventRows || [];
    if (!rows.length) return [];
    // "In a master sheet" has to be asked of the catalog itself, not of
    // `notInMaster` — that flag only says whether a CAPACITY was found, and
    // the Esports sheet carries no capacity column at all, so every
    // Esports-only event looked like an orphan and could never be offered as
    // a merge target ("RUN BEYOND LIMIT" vs "Run Beyond Limits" was invisible
    // here for exactly that reason).
    const inMaster = (r) => !!lookupMasterEntry(state.masterCatalog || {}, r.eventNameNorm);
    const orphans = rows.filter((r) => r.totalRegs > 0 && !inMaster(r) && !isMergedEvent(r.eventNameNorm));
    const emptyMasters = rows.filter((r) => r.totalRegs === 0 && inMaster(r) && !isMergedEvent(r.eventNameNorm));
    const words = (s) => normalizeClubText(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 3);
    const compact = (s) => normalizeClubText(s).replace(/[^a-z0-9]/g, "");
    const suggestions = [];
    orphans.forEach((o) => {
      const ow = new Set(words(o.eventName));
      const oc = compact(o.eventName);
      emptyMasters.forEach((m) => {
        const mw = words(m.eventName);
        const mc = compact(m.eventName);
        // Near-identical spellings: a typo or a plural, nothing else.
        if (oc.length >= 6 && mc.length >= 6 && editDistance(oc, mc) <= 2) {
          suggestions.push({ from: o, to: m, score: 100 });
          return;
        }
        if (!ow.size || !mw.length) return;
        const shared = mw.filter((w) => ow.has(w));
        // Deliberately strict otherwise: most shared-one-common-word pairs
        // are genuinely different events ("Operation Doomsday" vs
        // "Operation Blackbox"), and a wrong suggestion is worse than none.
        const ratio = shared.length / Math.min(ow.size, mw.length);
        if (shared.length >= 2 || (shared.length >= 1 && ratio >= 0.75)) {
          suggestions.push({ from: o, to: m, score: shared.length });
        }
      });
    });
    suggestions.sort((a, b) => b.score - a.score || a.from.eventName.localeCompare(b.from.eventName));
    return suggestions.slice(0, 12);
  }

  function renderMergeSuggestions() {
    const wrap = el("meSuggestionsWrap");
    const list = el("meSuggestions");
    if (!wrap || !list) return;
    const suggestions = state.hasGeneratedReport ? findMergeSuggestions() : [];
    list.innerHTML = "";
    if (!suggestions.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    suggestions.forEach((s) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pm-match-row";
      btn.textContent =
        `${s.from.eventName} (${indianFormat(s.from.totalRegs)} regs, no capacity)  →  merge into  →  ` +
        `${s.to.eventName} (capacity ${s.to.totalAllotted === null ? "—" : indianFormat(s.to.totalAllotted)}, 0 regs)`;
      btn.addEventListener("click", () => {
        el("meFromInput").value = s.from.eventName;
        el("meKeepInput").value = s.to.eventName;
        showBanner(
          `Filled in "${s.from.eventName}" → "${s.to.eventName}". Check the two names, then click Merge to confirm.`,
          "warn"
        );
      });
      list.appendChild(btn);
    });
  }

  function renderMergedEventsList() {
    const items = state.eventMerges || [];
    if (el("meCount")) el("meCount").textContent = String(items.length);
    const empty = el("meEmptyListState");
    const wrap = el("meListWrap");
    const body = el("meListBody");
    if (!body) return;
    body.innerHTML = "";
    if (!items.length) {
      if (empty) empty.hidden = false;
      if (wrap) wrap.hidden = true;
      renderMergeSuggestions();
      return;
    }
    if (empty) empty.hidden = true;
    if (wrap) wrap.hidden = false;

    items.forEach((g) => {
      const tr = document.createElement("tr");

      const keepTd = document.createElement("td");
      keepTd.textContent = g.keepName;
      tr.appendChild(keepTd);

      const membersTd = document.createElement("td");
      membersTd.textContent = g.members.map((m) => m.eventName).join(", ");
      tr.appendChild(membersTd);

      const regsTd = document.createElement("td");
      regsTd.textContent = state.hasGeneratedReport ? indianFormat(mergedRegsFor(g.keepNorm)) : "—";
      tr.appendChild(regsTd);

      const dateTd = document.createElement("td");
      dateTd.textContent = formatCancelledAddedAt(g.addedAt);
      tr.appendChild(dateTd);

      const actionTd = document.createElement("td");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-secondary";
      btn.textContent = "Unmerge";
      btn.addEventListener("click", () => {
        removeEventMerge(g.keepNorm);
        renderMergedEventsList();
        populateMeEventDatalist();
        refreshMergeDependentUi();
        showBanner(`"${g.keepName}" is no longer merged — each name stands on its own again.`, "success");
      });
      actionTd.appendChild(btn);
      tr.appendChild(actionTd);

      body.appendChild(tr);
    });
    renderMergeSuggestions();
  }

  // Merging changes how every count is grouped, so the whole report is
  // rebuilt — otherwise the screen would disagree with the next download.
  function refreshMergeDependentUi() {
    if (!state.hasGeneratedReport) return;
    refreshMasterDerivedState();
  }

  function runMeAdd() {
    const fromQuery = el("meFromInput").value.trim();
    const keepQuery = el("meKeepInput").value.trim();
    if (!fromQuery || !keepQuery) {
      showBanner("Fill in both boxes: the other name, and the name you want to keep.", "warn");
      return;
    }
    const resolve = (query, label) => {
      const matches = findKnownEventMatches(query, null);
      const exact = matches.find((m) => m.eventNameNorm === normalizeEventName(query));
      if (exact) return exact;
      if (matches.length === 1) return matches[0];
      if (!matches.length) {
        showBanner(
          `No event found matching "${query}" for the ${label}. Start typing to see suggestions and pick an exact name.`,
          "warn"
        );
        return null;
      }
      showBanner(
        `"${query}" matches ${matches.length} events (${matches.slice(0, 4).map((m) => m.eventName).join(", ")}` +
        `${matches.length > 4 ? ", …" : ""}). Pick one exact name for the ${label}.`,
        "warn"
      );
      return null;
    };
    const from = resolve(fromQuery, "name to fold in");
    if (!from) return;
    const keep = resolve(keepQuery, "name to keep");
    if (!keep) return;
    if (from.eventNameNorm === keep.eventNameNorm) {
      showBanner("Those are the same event — pick two different names to merge.", "warn");
      return;
    }

    const combined = mergedRegsFor(from.eventNameNorm) + mergedRegsFor(keep.eventNameNorm);
    const saved = addEventMerge(keep.eventName, from.eventName);
    if (!saved && !isMergedEvent(keep.eventNameNorm)) {
      showBanner("Could not merge those two events.", "error");
      return;
    }
    el("meFromInput").value = "";
    el("meKeepInput").value = "";
    renderMergedEventsList();
    populateMeEventDatalist();
    refreshMergeDependentUi();
    const detail = state.hasGeneratedReport ? ` Combined Total Regs: ${indianFormat(combined)}.` : "";
    showBanner(
      `"${from.eventName}" is now counted as part of "${keep.eventName}" everywhere, including every download.${detail}` +
      (saved ? "" : " (Could not be saved on this device, so it will need re-merging next visit.)"),
      "success"
    );
  }

  function initMergedEventsPage() {
    renderMergedEventsList();
    populateMeEventDatalist();

    el("meAddBtn").addEventListener("click", runMeAdd);
    [el("meFromInput"), el("meKeepInput")].forEach((input) => {
      if (!input) return;
      input.addEventListener("keyup", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          runMeAdd();
        }
      });
    });
  }

  function initCountAdjustmentsPage() {
    renderCountAdjustmentsList();
    populateCaEventDatalist();

    el("caAddBtn").addEventListener("click", runCaAdd);
    el("caEventInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runCaAdd();
      }
    });
  }

  function initCancelledEventsPage() {
    renderCancelledEventsList();
    populateCeEventDatalist();

    el("ceAddBtn").addEventListener("click", runCeAdd);
    el("ceEventInput").addEventListener("keyup", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runCeAdd();
      }
    });

    // Convenience shortcuts: same downloads as their own pages, just forced
    // to include cancelled events regardless of what's checked there.
    // These two shortcuts promise "the full picture", so they ignore the
    // Downloads-panel checkboxes entirely rather than silently inheriting
    // them from a page the user isn't looking at — a stray "Remove finished
    // events" left ticked elsewhere used to cut 133 of 230 events out of a
    // download labelled "(incl. cancelled)".
    el("ceDownloadOverallBtn").addEventListener("click", () => downloadOverallReport({
      forceIncludeCancelled: true, forceKeepFinished: true, forceSimple: true,
    }));
    el("ceDownloadCommitteeBtn").addEventListener("click", () => downloadCommitteeReport({
      forceIncludeCancelled: true, forceKeepFinished: true,
    }));
  }

  /* ------------------------------------------------------------------ *
   * 12d. IIT/NIT REPORT
   *     Cross-references the External registrations against a separately
   *     uploaded GR No -> College Name reference sheet (not the Internal/
   *     External registration files from Uploads) to find every IIT/NIT
   *     student, then splits them by how many events they've paid for.
   * ------------------------------------------------------------------ */

  const COLLEGE_MAP_MATCHERS = {
    grNo: [
      M.exact("gr no"), M.exact("grno"), M.exact("gr number"),
      M.all("gr", "no"), M.all("gr", "number"),
      // Some of this fest's own exports (e.g. the External Registered User
      // Details report) call this same number "Registration ID" instead —
      // confirmed to be the identical GR Number used everywhere else in
      // this app, just under a different header in that one export. Listed
      // after the "gr no"-style patterns above so an explicit GR No column
      // still wins if a sheet somehow has both.
      M.exact("registration id"), M.exact("register number"), M.exact("reg number"),
      M.all("registration", "id"), M.all("register", "number"),
      M.exact("reg no"), M.all("reg", "no"),
      M.exact("student id"), M.all("student", "id"),
    ],
    collegeName: [
      M.exact("college name"), M.exact("college"),
      M.exact("institute name"), M.exact("institution name"),
      M.exact("institute"), M.exact("institution"),
      M.all("college", "name"), M.all("institute", "name"), M.all("institution", "name"),
      M.exact("university"), M.all("university", "name"),
      // This is a small ad-hoc reference sheet (any column besides GR No/
      // College Name is ignored per the docs), so a broad single-token
      // fallback here carries little risk of grabbing the wrong column —
      // catches headers like "College/Institution", "Current College",
      // "Institute Attended", etc. that the two-word combos above miss.
      M.all("college"), M.all("institut"),
    ],
    // Optional — only needed for students who show up in this mapping file
    // but never appear in External Registrations at all (i.e. they created
    // a fest profile but haven't registered/paid for anything yet).
    // For everyone else, Name/Email are taken from their actual registration
    // row instead, same as before.
    name: [
      M.exact("candidate name"), M.exact("student name"), M.exact("name"),
      M.all("candidate", "name"), M.all("student", "name"), M.all("full", "name"),
    ],
    emailId: [
      M.exact("email id"), M.exact("email"), M.all("email"), M.all("mail"),
      M.exact("registered id"), M.all("registered", "id"),
    ],
  };

  // "IIT"/"NIT" as a whole word (so "VIT" or "UNIT" never false-match), plus
  // the spelled-out forms in case a college is listed by full name instead
  // of its abbreviation. Split into two patterns (rather than the old single
  // combined isIitOrNitCollege boolean) so the IIT/NIT Report can bucket
  // students by their actual institute type instead of lumping both together.
  // "ism dhanbad" (however it's spelled/misspelled) is IIT (ISM) Dhanbad, an
  // IIT since 2016 — students there routinely still write just "ISM", which
  // matches neither pattern below. Confirmed live: a real student on the
  // mapping file listed "ISM DHANVAD" (sic) with an @iitism.ac.in address
  // was being left out of the report entirely.
  const IIT_PATTERN = /\biit\b|indian institute of technology|\bism\b\s*dhan|iitism/i;
  const NIT_PATTERN = /\bnit\b|national institute of technology|\bmnnit\b|\bvnit\b|\bnitk\b|\bnitt\b/i;
  function getInstituteType(collegeName) {
    const s = String(collegeName || "");
    if (IIT_PATTERN.test(s)) return "IIT";
    if (NIT_PATTERN.test(s)) return "NIT";
    return null;
  }
  function isIitOrNitCollege(collegeName) {
    return !!getInstituteType(collegeName);
  }

  // Same normalization on both sides (this file's GR No column and the
  // registration files' GR No column) so casing/whitespace differences
  // don't cause silent lookup misses.
  function normalizeGrNo(v) {
    return String(v || "").trim().toUpperCase();
  }

  function splitGrNoList(v) {
    return String(v || "").split(/[;,]/).map((s) => s.trim()).filter(Boolean);
  }

  async function parseCollegeMappingFile(file) {
    validateExtension(file);
    const wb = await readFileAsWorkbook(file);
    const match = findMatchingSheet(wb, (headers) => {
      return !!findHeaderKey(headers, COLLEGE_MAP_MATCHERS.grNo) && !!findHeaderKey(headers, COLLEGE_MAP_MATCHERS.collegeName);
    });
    if (!match) {
      throw new Error(
        `Could not find a sheet in "${file.name}" with both a "GR No" column and a "College Name" column. ` +
        `This should be a separate reference sheet, not the Internal/External registration files.`
      );
    }
    const grNoKey = findHeaderKey(match.headers, COLLEGE_MAP_MATCHERS.grNo);
    const collegeKey = findHeaderKey(match.headers, COLLEGE_MAP_MATCHERS.collegeName);
    const nameKey = findHeaderKey(match.headers, COLLEGE_MAP_MATCHERS.name);
    const emailKey = findHeaderKey(match.headers, COLLEGE_MAP_MATCHERS.emailId);
    const rawRows = sheetRowsAsObjects(match.ws);
    const byGrNo = {};
    let rowCount = 0;
    rawRows.forEach((r) => {
      const grNo = normalizeGrNo(r[grNoKey]);
      if (!grNo) return;
      byGrNo[grNo] = {
        college: String(r[collegeKey] ?? "").trim(),
        name: nameKey ? String(r[nameKey] ?? "").trim() : "",
        email: emailKey ? String(r[emailKey] ?? "").trim() : "",
      };
      rowCount++;
    });
    if (!rowCount) {
      throw new Error(`"${file.name}" was read successfully but contains no rows with a GR No filled in.`);
    }
    return { meta: { fileName: file.name, rowCount }, byGrNo };
  }

  // The core cross-reference. Only External rows are relevant (GR No is the
  // External identifier — see Participant Mail/§8). Each row's Team GR Nos
  // are expanded into their own entries too (confirmed behaviour): a
  // teammate counts as their own registered-and-paid-or-unpaid person for
  // that same event, inheriting its cost and payment status, even though
  // their Name/Email aren't individually known (left blank) unless that
  // same GR No is also, on some other row, the row's own primary registrant.
  //
  // Buckets by institute type (IIT / NIT) and, within each, by payment
  // status: paid exactly 1 event, paid 2+ events, unpaid registrations, and
  // "profile only" — students present in the College Mapping file (so they
  // created a fest profile) who never show up in External
  // Registrations at all (registered/paid for nothing). A student whose only
  // registrations are for cancelled events (with includeCancelled off) also
  // falls into profile-only, consistent with how "no registrations count"
  // is treated everywhere else on this page.
  function buildIitNitReport(includeCancelled) {
    const collegeMap = state.collegeMap;
    const perGrNo = new Map();
    let skippedNoGrNo = 0;

    function ensure(grNo, mapping) {
      if (!perGrNo.has(grNo)) {
        perGrNo.set(grNo, {
          name: "", email: "", college: mapping.college, instituteType: getInstituteType(mapping.college),
          paid: new Map(), unpaid: new Map(),
        });
      }
      return perGrNo.get(grNo);
    }

    // Team members' GR Nos never live under a named column in the real
    // exports (see extractTrailingRowValues) — they're pulled from the
    // trailing unnamed columns of the row and land in row.teamGrNos
    // (External) or row.teamRegNos (Internal) either way. Every GR No found
    // this way is fetched from the College Mapping file (the "profile"
    // sheet) the exact same way the primary/team-leader registrant is, so a
    // teammate gets their own row in the report with their own name/email/
    // college, not just the leader who filled out the form.
    let unmappedTeamGrNos = 0;
    const unmappedGrNos = new Set();

    // A ₹0 registration can never be marked "Paid" — there was nothing to
    // pay — so treating "not Paid" as "unpaid" would file every free-event
    // registration under Unpaid forever, and then mail those students a
    // draft telling them their payment is still pending. A free
    // registration is settled, so it counts as paid here, matching how
    // effectivePaid treats free events in the committee report.
    const isSettled = (row) => row.paymentStatus.trim().toLowerCase() === "paid" || row.amount === 0;

    state.externalRows.forEach((row) => {
      if (!includeCancelled && isEventCancelled(row.eventNameNorm)) return;
      const isPaid = isSettled(row);
      const cost = row.amount;
      const primaryGrNo = normalizeGrNo(row.grNo);
      const teamGrNos = splitGrNoList(row.teamGrNos).map(normalizeGrNo);
      const allGrNos = Array.from(new Set([primaryGrNo, ...teamGrNos].filter(Boolean)));
      if (!allGrNos.length) {
        skippedNoGrNo++;
        return;
      }

      allGrNos.forEach((grNo) => {
        const mapping = collegeMap.byGrNo[grNo];
        if (!mapping || !mapping.college) {
          // Counted whether this GR No is the row's own registrant or a
          // teammate: an unmapped PRIMARY registrant used to be dropped with
          // no counter and no caveat at all, so a student missing from a
          // stale College Mapping export vanished from the report silently.
          if (teamGrNos.includes(grNo)) unmappedTeamGrNos++;
          unmappedGrNos.add(grNo);
          return;
        }
        if (!getInstituteType(mapping.college)) return; // not a known IIT/NIT student
        const entry = ensure(grNo, mapping);
        if (grNo === primaryGrNo) {
          if (row.name && !entry.name) entry.name = row.name;
          if (row.emailId && !entry.email) entry.email = row.emailId;
        }
        const bucket = isPaid ? entry.paid : entry.unpaid;
        if (!bucket.has(row.eventNameNorm)) {
          bucket.set(row.eventNameNorm, { eventName: row.eventName, cost });
        }
      });
    });

    // Internal (VIT-portal) registrations use VIT's own Register Number as
    // the primary ID, never a GR No, so the primary registrant on an
    // Internal row is never checked against the College Mapping file here.
    // But an Internal team's trailing member-ID columns (row.teamRegNos —
    // same fallback mechanism as External, see extractTrailingRowValues)
    // occasionally do carry a GR No when an External (IIT/NIT) student
    // joins a VIT-led team through the Internal portal, so those are still
    // worth checking against the mapping file the same way.
    state.internalRows.forEach((row) => {
      if (!includeCancelled && isEventCancelled(row.eventNameNorm)) return;
      const teamGrNos = splitGrNoList(row.teamRegNos).map(normalizeGrNo);
      if (!teamGrNos.length) return;
      const isPaid = isSettled(row);
      const cost = row.amount;
      teamGrNos.forEach((grNo) => {
        const mapping = collegeMap.byGrNo[grNo];
        if (!mapping || !mapping.college || !getInstituteType(mapping.college)) return; // VIT reg no. or unknown/non-IIT-NIT
        const entry = ensure(grNo, mapping);
        const bucket = isPaid ? entry.paid : entry.unpaid;
        if (!bucket.has(row.eventNameNorm)) {
          bucket.set(row.eventNameNorm, { eventName: row.eventName, cost });
        }
      });
    });

    const buckets = {
      IIT: { paid1: [], paid2: [], unpaid: [], profileOnly: [] },
      NIT: { paid1: [], paid2: [], unpaid: [], profileOnly: [] },
    };

    Array.from(perGrNo.keys()).sort((a, b) => a.localeCompare(b)).forEach((grNo) => {
      const entry = perGrNo.get(grNo);
      const type = entry.instituteType;
      if (!type) return;
      const paidEvents = Array.from(entry.paid.values());
      const unpaidEvents = Array.from(entry.unpaid.values());

      // Name/Email are only known from an External row where this GR No is
      // the row's own primary registrant (see above) — a GR No that only
      // ever shows up as someone else's teammate never gets one that way,
      // even though they registered and paid. Fall back to the College
      // Mapping file's own Name/Email columns (the same file has an entry
      // for every profile, teammates included) so these rows aren't left
      // blank when that data is actually available.
      const mapping = collegeMap.byGrNo[grNo] || {};
      const name = entry.name || mapping.name || "";
      const email = entry.email || mapping.email || "";

      if (paidEvents.length === 1) {
        buckets[type].paid1.push({
          grNo, name, email, college: entry.college,
          eventName: paidEvents[0].eventName, cost: paidEvents[0].cost,
        });
      } else if (paidEvents.length >= 2) {
        buckets[type].paid2.push({
          grNo, name, email, college: entry.college,
          events: paidEvents.map((e) => e.eventName).join("; "),
          costs: paidEvents.map((e) => e.cost).join("; "),
        });
      }
      unpaidEvents.forEach((e) => {
        buckets[type].unpaid.push({
          grNo, name, email, college: entry.college,
          eventName: e.eventName, cost: e.cost,
        });
      });
    });

    // Profile-only: every GR No known to the College Mapping file, belonging
    // to an IIT/NIT college, that never made it into perGrNo above (i.e. zero
    // countable External registrations).
    Object.keys(collegeMap.byGrNo).sort((a, b) => a.localeCompare(b)).forEach((grNo) => {
      if (perGrNo.has(grNo)) return;
      const mapping = collegeMap.byGrNo[grNo];
      const type = getInstituteType(mapping.college);
      if (!type) return;
      buckets[type].profileOnly.push({
        grNo, name: mapping.name || "", email: mapping.email || "", college: mapping.college,
      });
    });

    const totalStudents = perGrNo.size + buckets.IIT.profileOnly.length + buckets.NIT.profileOnly.length;

    return { buckets, totalStudents, skippedNoGrNo, unmappedTeamGrNos, unmappedGrNos: unmappedGrNos.size };
  }

  // Eight fixed mail drafts, one per IIT/NIT Report sheet (IIT and NIT now
  // sent separately per the fest team's request, so each institute's
  // students get their own copy with their own Google Form link). The body
  // wording is institute-SPECIFIC (salutation, "IIT"/"NIT" noun phrases) —
  // same substance/structure between the two institutes, but each addresses
  // its own institute by name rather than the combined "IIT/NIT" phrasing.
  // Supplied as a reference document (a formal, benefit-eligibility notice
  // to IIT/NIT students, deliberately not written like a promotional email,
  // since this goes out from a prestigious institution's fest team).
  // Plain text, no markdown — this gets pasted straight into an email client
  // the same way every other "Copy Mail" text in this app does, and literal
  // "**" would just show up as stray asterisks instead of rendering bold.
  // The eight drafts are generated below rather than written out longhand,
  // because three of their sentences are now EVENT_CONFIG-driven: the
  // paid-event offer, the accommodation commitment, and the per-institute
  // Google Form link. Everything else — structure, tone, and the
  // institute-specific noun phrases ("an IIT participant" / "a NIT
  // participant", "IITians" / "NITians") — is preserved exactly as the fest
  // team wrote it, including the deliberately irregular "an NIT participant"
  // in the profile-only draft.
  //
  // Plain text, no markdown: these get pasted straight into an email client,
  // so a literal "**" would show up as stray asterisks.

  // Phrases that differ between the two institutes, per draft type. Keeping
  // them in one table makes it obvious that IIT and NIT drafts say the same
  // thing about their own institute, and nothing else differs.
  const IITNIT_PHRASES = {
    IIT: {
      salutation: "Dear IITian,",
      participant: "an IIT participant",
      student: "an IIT student",
      profileParticipant: "an IIT participant",
      pluralPossessive: "students from IITs",
      demonym: "IITians",
      noun: "IIT",
    },
    NIT: {
      salutation: "Dear NITian,",
      participant: "a NIT participant",
      student: "a NIT student",
      // Deliberate: the reference text for the profile-only NIT draft reads
      // "an NIT participant". Left as supplied.
      profileParticipant: "an NIT participant",
      pluralPossessive: "students from NITs",
      demonym: "NITians",
      noun: "NIT",
    },
  };

  // The portal line is generic (every fest has a registration portal), so it
  // only needs the fest's name substituted.
  function iitNitPortalLine() {
    return "Please note that event registrations must be completed through the official " +
      EVENT_CONFIG.eventName + " registration portal.";
  }

  // The offer and accommodation sentences, or their [TO BE CONFIRMED]
  // placeholders. The exclusivity sentence describes the offer, so it is only
  // emitted once there IS a confirmed offer to scope — otherwise the draft
  // would be asserting who qualifies for something nobody has agreed to.
  function iitNitOfferBlock(p, exclusivitySentence) {
    const lines = [];
    const offer = offerLine("paidEventOffer", p.noun, "paid-event offer");
    lines.push(offer, "");
    if ((EVENT_CONFIG.iitNit.paidEventOffer || "").trim()) {
      lines.push(exclusivitySentence, "");
    }
    lines.push(offerLine("accommodationOffer", p.noun, "accommodation benefit"), "");
    return lines;
  }

  // Appends the closing "please fill out this Google Form" paragraph and the
  // institute's link. With no link configured for this fest the paragraph is
  // left out entirely — a previous fest's form would quietly collect this
  // fest's responses into last year's sheet, which is worse than no link.
  function withGoogleForm(bodyLines, gformLink) {
    const link = (gformLink || "").trim();
    if (!link) return bodyLines.join("\n");
    return bodyLines.concat([
      "",
      "Please fill out the Google Form below to confirm your participation and share your event and accommodation details with us.",
      "",
      link,
    ]).join("\n");
  }

  // Someone who registered but hasn't paid.
  function iitNitUnpaidDraft(p) {
    return [
      p.salutation,
      "",
      "Greetings from " + EVENT_CONFIG.eventName + ", " + EVENT_CONFIG.institute + ".",
      "",
      "We noticed that you have registered for events at " + EVENT_CONFIG.eventName +
        ", but the payment for your registrations is yet to be completed.",
      "",
      "We would like to inform you that, as " + p.participant + ", we are offering you a special benefit.",
    ].concat(
      [""],
      iitNitOfferBlock(p, "This benefit is exclusively available to " + p.pluralPossessive + "."),
      [
        iitNitPortalLine(),
        "",
        "We hope you will consider completing your registrations and making use of the benefits available to you.",
        "",
        "We look forward to welcoming you to " + EVENT_CONFIG.institute + " for " + EVENT_CONFIG.eventName + ".",
      ]
    );
  }

  // Paid for exactly one event — nudged towards the two-event threshold.
  function iitNitOnePaidDraft(p) {
    return [
      p.salutation,
      "",
      "Greetings from " + EVENT_CONFIG.eventName + ", " + EVENT_CONFIG.institute + ".",
      "",
      "We are pleased to inform you that, as " + p.student +
        ", we are extending an exclusive registration offer to you at " + EVENT_CONFIG.eventName + ".",
      "",
      "Since you have already registered and completed payment for one event, you can avail this special offer by registering and making payment for one or more additional paid event.",
    ].concat(
      [""],
      iitNitOfferBlock(p, "This offer is exclusively available to " + p.demonym + "."),
      [
        iitNitPortalLine(),
        "",
        "We hope you will take advantage of this opportunity to participate in more events and make the most of your experience at " +
          EVENT_CONFIG.eventName + ".",
        "",
        "We look forward to welcoming you to " + EVENT_CONFIG.institute + ".",
      ]
    );
  }

  // Already past the threshold — told what they can now claim.
  function iitNitTwoPaidDraft(p) {
    return [
      p.salutation,
      "",
      "Greetings from " + EVENT_CONFIG.eventName + ", " + EVENT_CONFIG.institute + ".",
      "",
      "We would like to inform you that, as " + p.participant +
        ", we are offering you a special benefit at " + EVENT_CONFIG.eventName + ".",
      "",
      "Since you have already registered and completed payment for two or more paid events, the following applies to you.",
    ].concat(
      [""],
      iitNitOfferBlock(p, "This benefit is exclusively applicable to " + p.pluralPossessive + "."),
      [
        "We hope you will make use of these benefits and have a meaningful and enjoyable experience at " +
          EVENT_CONFIG.eventName + ".",
        "",
        "We look forward to welcoming you to " + EVENT_CONFIG.institute + ".",
      ]
    );
  }

  // Profile created, nothing registered yet. No Google Form link on these —
  // not applicable until they've actually registered for something.
  function iitNitProfileDraft(p) {
    return [
      p.salutation,
      "",
      "Greetings from " + EVENT_CONFIG.eventName + ", " + EVENT_CONFIG.institute + ".",
      "",
      "We are pleased to see that you have already created your profile on the " + EVENT_CONFIG.eventName +
        " website, and we would like to invite you to complete your event registrations.",
      "",
      "We would like to inform you that, as " + p.profileParticipant + ", we are offering you a special benefit.",
    ].concat(
      [""],
      iitNitOfferBlock(p, "This offer is exclusively available to " + p.pluralPossessive + "."),
      [
        iitNitPortalLine(),
        "",
        "We hope you will take advantage of this opportunity to participate in more events and make the most of your experience at " +
          EVENT_CONFIG.eventName + ".",
        "",
        "We look forward to welcoming you to " + EVENT_CONFIG.institute + ".",
      ]
    );
  }

  // One common, formal subject line shared by all eight drafts. It only calls
  // the mail a "Special Registration Benefit" once there is a confirmed
  // benefit to describe; until then it stays factual.
  const IITNIT_MAIL_SUBJECT = (EVENT_CONFIG.iitNit.paidEventOffer || "").trim()
    ? "Special Registration Benefit for IIT/NIT Participants — " + EVENT_CONFIG.eventName
    : "Registration Information for IIT/NIT Participants — " + EVENT_CONFIG.eventName;

  const IITNIT_MAIL_IIT_UNPAID = withGoogleForm(iitNitUnpaidDraft(IITNIT_PHRASES.IIT), EVENT_CONFIG.iitNit.gformIit);
  const IITNIT_MAIL_NIT_UNPAID = withGoogleForm(iitNitUnpaidDraft(IITNIT_PHRASES.NIT), EVENT_CONFIG.iitNit.gformNit);
  const IITNIT_MAIL_IIT_ONE_PAID = withGoogleForm(iitNitOnePaidDraft(IITNIT_PHRASES.IIT), EVENT_CONFIG.iitNit.gformIit);
  const IITNIT_MAIL_NIT_ONE_PAID = withGoogleForm(iitNitOnePaidDraft(IITNIT_PHRASES.NIT), EVENT_CONFIG.iitNit.gformNit);
  const IITNIT_MAIL_IIT_TWO_PAID = withGoogleForm(iitNitTwoPaidDraft(IITNIT_PHRASES.IIT), EVENT_CONFIG.iitNit.gformIit);
  const IITNIT_MAIL_NIT_TWO_PAID = withGoogleForm(iitNitTwoPaidDraft(IITNIT_PHRASES.NIT), EVENT_CONFIG.iitNit.gformNit);
  const IITNIT_MAIL_IIT_PROFILE_ONLY = iitNitProfileDraft(IITNIT_PHRASES.IIT).join("\n");
  const IITNIT_MAIL_NIT_PROFILE_ONLY = iitNitProfileDraft(IITNIT_PHRASES.NIT).join("\n");


  // Always writes all 8 sheets (IIT/NIT x Paid-1/Paid-2+/Unpaid/Profile-Only)
  // even when a bucket is empty — a sheet with just its header row, per "if
  // nothing is there, leave the sheet empty but make the sheets in the csv".
  function downloadIitNitReport(result) {
    const wb = XLSX.utils.book_new();

    function addSheet(name, headers, rows, toRow) {
      const aoa = [headers, ...rows.map(toRow)];
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
    }

    ["IIT", "NIT"].forEach((type) => {
      const b = result.buckets[type];
      addSheet(`${type} - Paid 1 Event`, ["GR No", "Name", "Email", "College", "Event", "Cost"],
        b.paid1, (r) => [r.grNo, r.name, r.email, r.college, r.eventName, r.cost]);
      addSheet(`${type} - Paid 2+ Events`, ["GR No", "Name", "Email", "College", "Events", "Costs"],
        b.paid2, (r) => [r.grNo, r.name, r.email, r.college, r.events, r.costs]);
      addSheet(`${type} - Unpaid`, ["GR No", "Name", "Email", "College", "Event", "Cost"],
        b.unpaid, (r) => [r.grNo, r.name, r.email, r.college, r.eventName, r.cost]);
      addSheet(`${type} - Profile Only`, ["GR No", "Name", "Email", "College"],
        b.profileOnly, (r) => [r.grNo, r.name, r.email, r.college]);
    });

    XLSX.writeFile(wb, `${EVENT_CONFIG.filePrefix}_IIT_NIT_Report_${formatDDMMYY(getReportDate())}.xlsx`);
  }

  function renderCollegeMapStatus() {
    const text = state.collegeMap
      ? `${state.collegeMap.meta.fileName} — ${state.collegeMap.meta.rowCount} participant(s).` +
        (state.collegeMapIsFresh ? "" : " (Remembered from a previous visit — upload today's export to refresh it.)")
      : "No file loaded yet.";
    ["collegeMapStatus", "collegeMapStatusIitnit"].forEach((id) => {
      const target = el(id);
      if (target) target.textContent = text;
    });
  }

  function updateIitNitVisibility() {
    const ready = state.hasGeneratedReport && !!state.collegeMap;
    if (el("iitnitEmptyState")) el("iitnitEmptyState").hidden = ready;
    if (el("iitnitContent")) el("iitnitContent").hidden = !ready;
  }

  function runIitNitGenerate() {
    if (!state.hasGeneratedReport) {
      showBanner("Generate a report first (Uploads page) before generating the IIT/NIT report.", "warn");
      return;
    }
    if (!state.collegeMap) {
      showBanner("Upload the GR No → College mapping file above first.", "warn");
      return;
    }
    const includeCancelled = el("iitnitIncludeCancelledCheckbox").checked;
    const result = buildIitNitReport(includeCancelled);
    state.iitnit.lastResult = result;

    const iit = result.buckets.IIT;
    const nit = result.buckets.NIT;
    el("iitnitSummary").textContent =
      `${result.totalStudents} IIT/NIT student(s) found — ` +
      `IIT: ${iit.paid1.length} paid 1 event, ${iit.paid2.length} paid 2+ events, ${iit.unpaid.length} unpaid registration(s), ${iit.profileOnly.length} profile only; ` +
      `NIT: ${nit.paid1.length} paid 1 event, ${nit.paid2.length} paid 2+ events, ${nit.unpaid.length} unpaid registration(s), ${nit.profileOnly.length} profile only.`;
    const caveatParts = [];
    if (result.skippedNoGrNo) {
      caveatParts.push(`${result.skippedNoGrNo} External registration(s) had no GR No at all (primary or team) and couldn't be checked.`);
    }
    if (result.unmappedGrNos) {
      caveatParts.push(`${result.unmappedGrNos} distinct GR No(s) referenced by a registration (registrants and team members alike) weren't found in the uploaded College Mapping file, so their college couldn't be checked — re-upload a fresher export if you expect them to be there.`);
    }
    el("iitnitCaveats").textContent = caveatParts.join(" ");
    renderIitNitConfigWarning();
    el("iitnitResultWrap").hidden = false;
  }

  // Names every EVENT_CONFIG.iitNit field still blank, so nobody copies a
  // draft containing a [TO BE CONFIRMED] line without having been told why
  // it's there. The report's numbers are unaffected — this is only about the
  // offer wording and the Google Form links.
  function renderIitNitConfigWarning() {
    const card = el("iitnitConfigWarning");
    const detail = el("iitnitConfigWarningDetail");
    if (!card || !detail) return;
    const missing = unconfiguredIitNitFields();
    if (!missing.length) {
      card.hidden = true;
      detail.textContent = "";
      return;
    }
    detail.textContent =
      `Not yet set for ${EVENT_CONFIG.eventName}: ${missing.join("; ")}. ` +
      (missing.some((m) => m.indexOf("Google Form") === 0)
        ? "A draft with no form link configured simply leaves the Google Form paragraph out, rather than pointing students at a previous fest's form. "
        : "");
    card.hidden = false;
  }

  function initIitNitPage() {
    state.iitnit = { lastResult: null };
    renderCollegeMapStatus();
    updateIitNitVisibility();

    // The eight mail drafts are fixed text (not built from the report's
    // actual rows), so they're filled in once up front rather than on
    // every Generate click.
    const mailDrafts = [
      ["iitnitMailIitUnpaid", IITNIT_MAIL_IIT_UNPAID, "iitnitCopyIitUnpaidBtn", "iitnitCopyIitUnpaidStatus"],
      ["iitnitMailIitPaid1", IITNIT_MAIL_IIT_ONE_PAID, "iitnitCopyIitPaid1Btn", "iitnitCopyIitPaid1Status"],
      ["iitnitMailIitPaid2", IITNIT_MAIL_IIT_TWO_PAID, "iitnitCopyIitPaid2Btn", "iitnitCopyIitPaid2Status"],
      ["iitnitMailIitProfile", IITNIT_MAIL_IIT_PROFILE_ONLY, "iitnitCopyIitProfileBtn", "iitnitCopyIitProfileStatus"],
      ["iitnitMailNitUnpaid", IITNIT_MAIL_NIT_UNPAID, "iitnitCopyNitUnpaidBtn", "iitnitCopyNitUnpaidStatus"],
      ["iitnitMailNitPaid1", IITNIT_MAIL_NIT_ONE_PAID, "iitnitCopyNitPaid1Btn", "iitnitCopyNitPaid1Status"],
      ["iitnitMailNitPaid2", IITNIT_MAIL_NIT_TWO_PAID, "iitnitCopyNitPaid2Btn", "iitnitCopyNitPaid2Status"],
      ["iitnitMailNitProfile", IITNIT_MAIL_NIT_PROFILE_ONLY, "iitnitCopyNitProfileBtn", "iitnitCopyNitProfileStatus"],
    ];
    mailDrafts.forEach(([textareaId, text, btnId, statusId]) => {
      if (!el(textareaId)) return;
      el(textareaId).value = text;
      el(btnId).addEventListener("click", () => {
        copyFieldToClipboard(el(textareaId), el(statusId));
      });
    });

    // Common subject line shared by all eight drafts above.
    if (el("iitnitMailSubject")) {
      el("iitnitMailSubject").value = IITNIT_MAIL_SUBJECT;
      el("iitnitCopySubjectBtn").addEventListener("click", () => {
        copyFieldToClipboard(el("iitnitMailSubject"), el("iitnitCopySubjectStatus"));
      });
    }



    el("iitnitGenerateBtn").addEventListener("click", runIitNitGenerate);
    el("iitnitDownloadBtn").addEventListener("click", () => {
      if (state.iitnit && state.iitnit.lastResult) downloadIitNitReport(state.iitnit.lastResult);
    });
  }

  /* ------------------------------------------------------------------ *
   * 13. NAVIGATION — single-page-at-a-time via the hamburger drawer,
   *     plus the always-reachable downloads dropdown.
   * ------------------------------------------------------------------ */

  // Shows exactly one .page section (matched by data-page) and hides the
  // rest, and highlights the corresponding item in the nav drawer.
  function showPage(pageKey) {
    document.querySelectorAll(".page").forEach((p) => {
      p.classList.toggle("active", p.dataset.page === pageKey);
    });
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.page === pageKey);
    });
  }

  function initNav() {
    const toggleBtn = el("navToggleBtn");

    function openDrawer() {
      document.body.classList.add("nav-open");
      toggleBtn.setAttribute("aria-expanded", "true");
    }
    function closeDrawer() {
      document.body.classList.remove("nav-open");
      toggleBtn.setAttribute("aria-expanded", "false");
    }

    toggleBtn.addEventListener("click", () => {
      if (document.body.classList.contains("nav-open")) closeDrawer();
      else openDrawer();
    });
    el("navBackdrop").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeDrawer();
    });

    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        showPage(btn.dataset.page);
        closeDrawer();
      });
    });

    // Land on the Uploads page by default.
    showPage("upload");
  }

  function initDownloadsControl() {
    const control = el("downloadsControl");
    const toggleBtn = el("downloadsToggleBtn");

    function close() {
      control.classList.remove("downloads-open");
      toggleBtn.setAttribute("aria-expanded", "false");
    }
    function open() {
      control.classList.add("downloads-open");
      toggleBtn.setAttribute("aria-expanded", "true");
    }

    toggleBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (control.classList.contains("downloads-open")) close();
      else open();
    });
    document.addEventListener("click", (e) => {
      if (!control.contains(e.target)) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });
    // Downloading closes the panel too, for a tidy handoff back to the page.
    // (Download Report for Other Committees now lives on its own page, not
    // in this dropdown, so only the Overall Report button closes it here.)
    el("downloadOverallReportBtn").addEventListener("click", close);
  }

  // Light/dark theme toggle, next to Downloads. Persisted per-device (same
  // localStorage scoping as everything else here — the standalone file and
  // the hosted site remember their own choice separately).
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    const icon = el("themeToggleIcon");
    const btn = el("themeToggleBtn");
    if (theme === "light") {
      icon.textContent = "\u{1F319}"; // moon — click to go dark
      btn.setAttribute("aria-label", "Switch to dark mode");
      btn.title = "Switch to dark mode";
    } else {
      icon.textContent = "☀️"; // sun — click to go light
      btn.setAttribute("aria-label", "Switch to light mode");
      btn.title = "Switch to light mode";
    }
  }

  // Riviera'27 reads and writes its own "r27_*" storage keys, so data saved by
  // the graVITas'26 build can't reach these reports. It is still sitting in
  // the browser though, and silently deleting someone's data is not ours to
  // do — so the Uploads page says what's there and offers to clear it.
  function legacyStorageKeysPresent() {
    return (CONFIG.legacyStorageKeys || []).filter((k) => {
      try {
        return localStorage.getItem(k) !== null;
      } catch (e) {
        return false;
      }
    });
  }

  function initLegacyStorageNotice() {
    const card = el("legacyDataNotice");
    if (!card) return;
    const present = legacyStorageKeysPresent();
    if (!present.length) return;

    const labels = {
      ra_master_general: "Normal Events Master Sheet",
      ra_master_premium: "Premium Events Master Sheet",
      ra_master_esports: "Esports Master Sheet",
      ra_cancelled_events: "cancelled-events list",
      ra_team_count_events: "team-count list",
      ra_event_merges: "merged-events list",
      ra_count_adjustments: "count adjustments",
      ra_count_adjustments_seeded: "count-adjustment seed marker",
      ra_college_map: "Participant Details Sheet",
    };
    const named = present.map((k) => labels[k] || k);
    el("legacyDataDetail").textContent =
      `This browser still holds ${present.length} item(s) saved by the previous fest's version of this portal: ` +
      `${named.join(", ")}.`;
    card.hidden = false;

    el("legacyDataClearBtn").addEventListener("click", () => {
      let cleared = 0;
      present.forEach((k) => {
        try {
          localStorage.removeItem(k);
          cleared++;
        } catch (e) { /* storage unavailable — nothing to clear */ }
      });
      card.hidden = true;
      showBanner(
        `Cleared ${cleared} saved item(s) from the previous fest. This version's own saved data is untouched.`,
        "success"
      );
    });

    el("legacyDataDismissBtn").addEventListener("click", () => {
      card.hidden = true;
      el("legacyDataStatus").textContent = "";
    });
  }

  function initThemeToggle() {
    // A theme choice is a personal UI preference, not event data, so a
    // preference saved by the previous build is carried across once instead
    // of being lost when the storage keys were namespaced per fest.
    let stored = Store.getText(CONFIG.storageKeys.theme, "");
    if (!stored) {
      stored = Store.getText(CONFIG.legacyThemeKey, "dark");
      if (stored) Store.set(CONFIG.storageKeys.theme, stored);
    }
    applyTheme(stored === "light" ? "light" : "dark");

    el("themeToggleBtn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
      const next = current === "light" ? "dark" : "light";
      applyTheme(next);
      Store.set(CONFIG.storageKeys.theme, next);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    initCollapsible();
    initMasterUploads();
    initButtons();
    initClubLookup();
    initCommitteePage();
    initParticipantMailPage();
    initCancelledEventsPage();
    initTeamCountEventsPage();
    initCountAdjustmentsPage();
    initMergedEventsPage();
    initIitNitPage();
    initLegacyStorageNotice();
    initReportDateInputs();
    initNav();
    initDownloadsControl();
    initThemeToggle();
  });
})();
