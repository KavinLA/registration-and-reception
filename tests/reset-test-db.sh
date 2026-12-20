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
psql -q -d "$DB" <<'S'
grant usage on schema public to anon, service_role, authenticated;
insert into odp.settings(k,v) values ('admin_hash',to_jsonb(extensions.crypt('organiser1',extensions.gen_salt('bf')))),('counter_hash',to_jsonb(extensions.crypt('counter1',extensions.gen_salt('bf')))),('current_edition','"r27"') on conflict (k) do update set v=excluded.v;
insert into odp.editions(id,name) values ('r27','Riviera 2027') on conflict do nothing;
S
echo "test database $DB ready (test codes: organiser1 / counter1)"
