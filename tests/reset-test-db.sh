#!/usr/bin/env bash
# Recreates a throwaway local test database from db/schema.sql (never point this at the real Supabase project).
# Uses the usual PG* environment variables (PGHOST, PGPORT, PGUSER, PGPASSWORD); database name from PGDATABASE (default od_test).
set -euo pipefail
DB="${PGDATABASE:-od_test}"
HERE="$(cd "$(dirname "$0")" && pwd)"
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB"
psql -q -d "$DB" -c "do \$\$begin create role anon; exception when others then null; end\$\$;" \
               -c "do \$\$begin create role service_role; exception when others then null; end\$\$;" \
               -c "do \$\$begin create role authenticated; exception when others then null; end\$\$;"
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$HERE/../db/schema.sql" 2>&1 | grep -iv notice || true
psql -q -d "$DB" -v ON_ERROR_STOP=1 <<'S'
grant usage on schema public to anon, service_role, authenticated;
insert into odp.settings(k,v) values ('current_edition','"r27"') on conflict (k) do update set v=excluded.v;
insert into odp.editions(id,name) values ('r27','Riviera 2027') on conflict do nothing;
-- test codes only (this database is thrown away)
select count(odp.set_code(id, case name when 'Kavin' then 'organiser1' when 'Biyantish' then 'organiser2' when 'Aparna' then 'manager1' when 'Febin' then 'manager2' when 'Coordinators' then 'counter1' end, 'test'))
  from odp.people where name in ('Kavin','Biyantish','Aparna','Febin','Coordinators') \g /dev/null
S
# the schema must apply twice without errors (it is idempotent)
psql -q -d "$DB" -v ON_ERROR_STOP=1 -f "$HERE/../db/schema.sql" 2>&1 | grep -iv notice || true
echo "test database $DB ready (test codes: organiser1, organiser2 / manager1, manager2 / counter1)"
