# R&R Portal (EXPO OD and more)

OD issuing portal for the R&R (Registration & Reception) committee's expos at Riviera'27, VIT Vellore.

- Live: https://kavinla.github.io/registration-and-reception/
- Student OD lookup: https://kavinla.github.io/registration-and-reception/#od-lookup

A single static page (`index.html`, built from `src/` with `python3 build.py`) talking to a Supabase database (`db/schema.sql`). Hosted on GitHub Pages from the `main` branch. See `CLAUDE.md` for how everything fits together, and `tests/` for the end-to-end test.

Planned: the common R&R core portal (Analytics, EXPO OD, Thanksgiving, Admin) - see `PLAN.md`.
