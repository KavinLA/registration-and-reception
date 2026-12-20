# R&R Portal

Portal of the R&R (Registration and Reception) committee, VIT Vellore: one sign-in, then tiles for R&R Analytics, EXPO OD, Thanksgiving and Admin.

- Live: https://kavinla.github.io/registration-and-reception/
- Student OD lookup: https://kavinla.github.io/registration-and-reception/#od-lookup (the old `od/#od-lookup` link still works)

One static page built from `src/` with `python3 build.py`, talking to a Supabase database (`db/schema.sql`). Hosted on GitHub Pages from the `main` branch. See `CLAUDE.md` for how everything fits together, `PLAN.md` for the plan and decisions, and `tests/` for the end-to-end test.
