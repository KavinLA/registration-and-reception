-- R&R core portal: Supabase schema (EXPO OD, Thanksgiving, Admin, Analytics)
-- Tables live in the private schema "odp" (not exposed by the API).
-- The site talks only to the od_*, rr_*, tg_* and an_* functions in "public"; each checks a sign-in session.
-- Idempotent: safe to run again. To change the live database, apply only the changed parts as a migration.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists odp;

-- =====================================================================
-- tables
-- =====================================================================
create table if not exists odp.settings (k text primary key, v jsonb not null);

-- people and their codes. Organisers and managers have one personal code each; coordinators share one code
-- (a single row with role 'coordinator') and type their name each time they open a portal.
-- code_hash (bcrypt) is what sign-in checks. code_enc is an encrypted copy of manager and coordinator codes,
-- so organisers can see them in Admin; organiser codes are kept as a hash only.
create table if not exists odp.people (
  id bigserial primary key, name text not null, role text not null check (role in ('organiser','manager','coordinator')),
  code_hash text, code_enc bytea, active boolean not null default true,
  code_set_at timestamptz, code_set_by text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create unique index if not exists people_name on odp.people (lower(name));

create table if not exists odp.sessions (token text primary key, role text not null, created_at timestamptz not null default now(), expires_at timestamptz not null);
alter table odp.sessions add column if not exists person_id bigint references odp.people(id) on delete cascade;
create table if not exists odp.attempts (id bigserial primary key, ts timestamptz not null default now());

-- EXPO OD (an "edition" in the database is an "expo" on screen)
create table if not exists odp.editions (
  id text primary key, name text not null, created_at timestamptz not null default now(),
  rep_limit int not null default 2, rep_overrides jsonb not null default '{}', rep_override_names jsonb not null default '{}',
  source jsonb not null default '{"type":"none"}', updated_at timestamptz not null default now());
alter table odp.editions add column if not exists rep_mode text not null default 'fixed';
create table if not exists odp.assign (
  ed text not null, id text not null, ek text not null, ck text not null, club text not null, event text not null,
  name text not null default '', reg text not null default '', mobile text not null default '', od_name text not null default '', od_reg text not null default '',
  regs text[] not null default '{}', row int, active boolean not null default true, updated_at timestamptz not null default now(),
  primary key (ed, id));
-- one POC OD per event: sheet scans and manual entries share this table, keyed by (edition, event)
create table if not exists odp.poc_od (
  ed text not null, ek text not null, kind text not null check (kind in ('sheet','manual')), aid text, mid text,
  ck text not null, club text not null, event text not null, name text not null default '', reg text not null, mobile text not null default '',
  in_sheet boolean not null default true, ts timestamptz not null default now(), by text not null default '', updated_at timestamptz not null default now(),
  primary key (ed, ek));
create table if not exists odp.rep_od (
  ed text not null, ck text not null, reg text not null, club text not null, name text not null default '',
  category text not null check (category in ('Standard','Additional')), ts timestamptz not null default now(), by text not null default '',
  updated_at timestamptz not null default now(), primary key (ed, ck, reg));
create table if not exists odp.tomb (id bigserial primary key, ed text not null, tbl text not null, key text not null, ts timestamptz not null default now());
create index if not exists tomb_ed_ts on odp.tomb (ed, ts);
create table if not exists odp.sync_status (ed text primary key, data jsonb not null, updated_at timestamptz not null default now());
create index if not exists assign_upd on odp.assign (ed, updated_at);
create index if not exists poc_upd on odp.poc_od (ed, updated_at);
create index if not exists rep_upd on odp.rep_od (ed, updated_at);
create index if not exists poc_reg on odp.poc_od (ed, reg);
create index if not exists rep_reg on odp.rep_od (ed, reg);

-- activity log for every portal: append-only (see the triggers below).
-- ed = expo id (EXPO OD) or meal id (Thanksgiving); portal = hub / od / tg / admin / analytics.
create table if not exists odp.log (
  id bigserial primary key, ed text, ts timestamptz not null default now(), kind text, club text, reg text, event text,
  result text, msg text, by text, extra jsonb);
alter table odp.log alter column ed drop not null;
alter table odp.log add column if not exists portal text not null default 'od';
alter table odp.log add column if not exists role text;
alter table odp.log add column if not exists action text;
create index if not exists log_ed_ts on odp.log (ed, ts desc);
create index if not exists log_ts on odp.log (ts desc);

-- Thanksgiving: meals work like expos (one current meal, earlier ones read only)
create table if not exists odp.tg_meals (id text primary key, name text not null, created_at timestamptz not null default now(),
  upload jsonb, list_at timestamptz, updated_at timestamptz not null default now());
create table if not exists odp.tg_people (meal text not null, reg text not null, name text not null default '', position text not null default '',
  food text not null check (food in ('veg','nonveg')), sheets text[] not null default '{}', row int, primary key (meal, reg));
-- one row per person served: id = reg. no. for scans, 'f…' for faculty added by hand
create table if not exists odp.tg_served (meal text not null, id text not null, kind text not null check (kind in ('scan','manual')),
  reg text, name text not null default '', position text not null default '', food text not null check (food in ('veg','nonveg')), sheets text[] not null default '{}',
  ts timestamptz not null default now(), by text not null default '', updated_at timestamptz not null default now(), primary key (meal, id));
create index if not exists tg_served_upd on odp.tg_served (meal, updated_at);

-- R&R Analytics: shared files and settings, so managers see what organisers uploaded
create table if not exists odp.an_store (k text primary key, v jsonb, bytes int not null default 0, by text not null default '', updated_at timestamptz not null default now());

-- keep updated_at current
create or replace function odp.touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['editions','assign','poc_od','rep_od','sync_status','people','tg_meals','tg_served','an_store'] loop
    execute format('drop trigger if exists touch on odp.%I', t);
    execute format('create trigger touch before update on odp.%I for each row execute function odp.touch()', t);
  end loop; end $$;

-- the log can only grow: no edits, no deletes, no truncate, for anyone using the API (organisers included)
create or replace function odp.log_frozen() returns trigger language plpgsql as $$
begin raise exception 'The activity log is append-only: entries cannot be changed or deleted.' using errcode='42501'; end $$;
drop trigger if exists log_frozen on odp.log;
create trigger log_frozen before update or delete on odp.log for each row execute function odp.log_frozen();
drop trigger if exists log_notrunc on odp.log;
create trigger log_notrunc before truncate on odp.log for each statement execute function odp.log_frozen();

do $$ declare t text; begin
  foreach t in array array['settings','people','sessions','attempts','editions','assign','poc_od','rep_od','log','tomb','sync_status','tg_meals','tg_people','tg_served','an_store'] loop
    execute format('alter table odp.%I enable row level security', t);
  end loop; end $$;

-- ---------- one-time moves from the old two-passcode scheme ----------
-- the old organiser / counter passcodes stop working; everyone signs in with the new codes
delete from odp.settings where k in ('admin_hash','counter_hash');
delete from odp.sessions where person_id is null;
-- key for the encrypted copies of manager and coordinator codes (never leaves the database)
insert into odp.settings values ('code_key', to_jsonb(encode(extensions.gen_random_bytes(32),'hex'))) on conflict (k) do nothing;
-- people from PLAN.md, without codes (organisers set the codes in Admin; the first organiser codes are set with SQL)
insert into odp.people(name,role) select n,r from (values ('Kavin','organiser'),('Biyantish','organiser'),
  ('Athiyamaan','manager'),('Aparna','manager'),('Thejaswini','manager'),('Maitreya','manager'),('Febin','manager'),('Haneesh','manager'),
  ('Coordinators','coordinator')) v(n,r) where not exists (select 1 from odp.people);
-- first Thanksgiving meal
insert into odp.tg_meals(id,name) select 't1','Thanksgiving meal 1' where not exists (select 1 from odp.tg_meals);
insert into odp.settings values ('tg_current', '"t1"') on conflict (k) do nothing;

-- =====================================================================
-- helpers (private)
-- =====================================================================
create or replace function odp.ms(t timestamptz) returns bigint language sql immutable as $$ select (extract(epoch from t)*1000)::bigint $$;
create or replace function odp.ts(ms bigint) returns timestamptz language sql immutable as $$ select to_timestamp(ms/1000.0) $$;
create or replace function odp.setting(p_k text) returns jsonb language sql stable as $$ select v from odp.settings where k=p_k $$;
create or replace function odp.current_ed() returns text language sql stable as $$ select odp.setting('current_edition')->>0 $$;
create or replace function odp.tg_current() returns text language sql stable as $$ select odp.setting('tg_current')->>0 $$;
create or replace function odp.role_label(r text) returns text language sql immutable as $$
  select case r when 'organiser' then 'Organiser' when 'manager' then 'Manager' when 'coordinator' then 'Coordinator' else coalesce(r,'') end $$;

-- who is calling: checks the session (and that the person's code is still switched on) and, if given, the allowed roles.
-- Returns {role, pid, name, by}. "by" is what goes on records: the person's name, or for coordinators the typed name + " (coordinator)".
create or replace function odp.auth(p_token text, p_roles text[] default null, p_who text default null) returns jsonb
language plpgsql stable as $$
declare s record; typed text;
begin
  select x.role, x.person_id, p.name, p.active into s from odp.sessions x join odp.people p on p.id=x.person_id
    where x.token=p_token and x.expires_at>now() and x.role=p.role;
  if s.role is null or not s.active then raise exception 'AUTH: please sign in again' using errcode='28000'; end if;
  if p_roles is not null and not (s.role = any(p_roles)) then
    raise exception 'ROLE: %', case when p_roles=array['organiser'] then 'only organisers can do this' else 'only organisers and managers can do this' end using errcode='42501'; end if;
  typed := nullif(left(regexp_replace(trim(coalesce(p_who,'')),'\s+',' ','g'),40),'');
  return jsonb_build_object('role',s.role,'pid',s.person_id,'name',s.name,'typed',typed,
    'by',case when s.role='coordinator' then coalesce(typed,'Unnamed')||' (coordinator)' else s.name end);
end $$;
-- the same, for anything that changes data: a coordinator must have typed their name
create or replace function odp.act(p_token text, p_roles text[] default null, p_who text default null) returns jsonb
language plpgsql stable as $$
declare a jsonb := odp.auth(p_token,p_roles,p_who);
begin
  if a->>'role'='coordinator' and a->>'typed' is null then raise exception 'NAME: type your name before scanning' using errcode='42501'; end if;
  return a; end $$;
-- kept for older callers: p_admin = organisers only
create or replace function odp.need(p_token text, p_admin boolean default false) returns text language plpgsql stable as $$
begin return odp.auth(p_token, case when p_admin then array['organiser'] end)->>'role'; end $$;

create or replace function odp.need_current(p_ed text) returns void language plpgsql stable as $$ begin
  if p_ed is distinct from odp.current_ed() then raise exception 'ARCHIVED: this expo is read only' using errcode='42501'; end if; end $$;

-- write one log entry. p_a is the caller from odp.auth (or null for things like a failed sign-in).
drop function if exists odp.add_log(text,text,text,text,text,text,text,text,jsonb);
create or replace function odp.add_log(p_ed text, p_kind text, p_club text, p_reg text, p_event text, p_result text, p_msg text, p_a jsonb,
  p_extra jsonb default null, p_portal text default 'od', p_action text default null)
returns void language sql as $$
  insert into odp.log(ed,kind,club,reg,event,result,msg,by,extra,portal,role,action)
  values (p_ed,p_kind,p_club,p_reg,p_event,p_result,left(p_msg,1000),left(coalesce(p_a->>'by',''),80),p_extra,coalesce(p_portal,'od'),p_a->>'role',coalesce(p_action,p_kind)) $$;
create or replace function odp.j_log(l odp.log) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',l.id,'ts',odp.ms(l.ts),'portal',l.portal,'ed',l.ed,'action',l.action,'kind',l.kind,'club',l.club,'reg',l.reg,'event',l.event,
    'result',l.result,'msg',l.msg,'by',l.by,'role',l.role,'extra',l.extra) $$;
-- which log entries a role may read: organisers everything, managers only manager and coordinator entries, coordinators none
create or replace function odp.log_visible(p_role text, l_role text) returns boolean language sql immutable as $$
  select case p_role when 'organiser' then true when 'manager' then l_role in ('manager','coordinator') else false end $$;

create or replace function odp.j_assign(a odp.assign) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',a.id,'ek',a.ek,'ck',a.ck,'club',a.club,'event',a.event,'name',a.name,'reg',a.reg,'mobile',a.mobile,'odName',a.od_name,'odReg',a.od_reg,'regs',to_jsonb(a.regs),'row',a.row,'active',a.active) $$;
create or replace function odp.j_od(o odp.poc_od) returns jsonb language sql immutable as $$
  select jsonb_build_object('ek',o.ek,'kind',o.kind,'aid',o.aid,'id',o.mid,'ck',o.ck,'club',o.club,'event',o.event,'name',o.name,'reg',o.reg,'mobile',o.mobile,'inSheet',o.in_sheet,'status','Issued','ts',odp.ms(o.ts),'by',o.by) $$;
create or replace function odp.j_rep(r odp.rep_od) returns jsonb language sql immutable as $$
  select jsonb_build_object('_id',r.ck||'_'||r.reg,'ck',r.ck,'club',r.club,'reg',r.reg,'name',r.name,'category',r.category,'status','Issued','ts',odp.ms(r.ts),'by',r.by) $$;
create or replace function odp.j_ed(e odp.editions) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',e.id,'name',e.name,'createdAt',odp.ms(e.created_at),'repLimit',e.rep_limit,'repOverrides',e.rep_overrides,'repOverrideNames',e.rep_override_names,'repMode',e.rep_mode,'source',e.source) $$;

-- codes: bcrypt hash for sign-in; encrypted copy for managers and the coordinator code
create or replace function odp.code_key() returns text language sql stable as $$ select odp.setting('code_key')->>0 $$;
create or replace function odp.code_used(p_code text, p_except bigint) returns boolean language sql stable set search_path=odp,extensions,public as $$
  select exists (select 1 from odp.people where id is distinct from p_except and code_hash is not null and crypt(p_code,code_hash)=code_hash) $$;
create or replace function odp.set_code(p_id bigint, p_code text, p_by text) returns void language plpgsql set search_path=odp,extensions,public as $$
declare r text;
begin
  select role into r from odp.people where id=p_id;
  if r is null then raise exception 'No such person.'; end if;
  if length(coalesce(p_code,'')) < (case when r='organiser' then 8 else 6 end) then
    raise exception 'Codes need at least % characters.', case when r='organiser' then 8 else 6 end; end if;
  if p_code ~ '^\s|\s$' then raise exception 'Codes cannot start or end with a space.'; end if;
  if odp.code_used(p_code,p_id) then raise exception 'Choose a different code.'; end if;
  update odp.people set code_hash=crypt(p_code,gen_salt('bf')),
    code_enc=case when r='organiser' then null else pgp_sym_encrypt(p_code,odp.code_key()) end,
    code_set_at=now(), code_set_by=left(p_by,80) where id=p_id;
end $$;

-- apply parsed POC rows (from a file import, or the old sheet sync)
drop function if exists odp.apply_rows(text,jsonb,jsonb,text);
create or replace function odp.apply_rows(p_ed text, p_docs jsonb, p_meta jsonb, p_a jsonb) returns jsonb language plpgsql as $$
declare n_changed int := 0; n_removed int := 0; n_events int; names text[];
begin
  n_events := jsonb_array_length(p_docs);
  with src as (
    select * from jsonb_to_recordset(p_docs) as x(id text, ek text, ck text, club text, event text, name text, reg text, mobile text, "odName" text, "odReg" text, regs text[], "row" int)
  ), up as (
    insert into odp.assign as a (ed,id,ek,ck,club,event,name,reg,mobile,od_name,od_reg,regs,row,active)
    select p_ed,id,ek,ck,club,event,coalesce(name,''),coalesce(reg,''),coalesce(mobile,''),coalesce("odName",''),coalesce("odReg",''),coalesce(regs,'{}'),"row",true from src
    on conflict (ed,id) do update set ek=excluded.ek,ck=excluded.ck,club=excluded.club,event=excluded.event,name=excluded.name,reg=excluded.reg,mobile=excluded.mobile,
      od_name=excluded.od_name,od_reg=excluded.od_reg,regs=excluded.regs,row=excluded.row,active=true
    where (a.ek,a.ck,a.club,a.event,a.name,a.reg,a.mobile,a.od_name,a.od_reg,a.regs,a.row,a.active) is distinct from
          (excluded.ek,excluded.ck,excluded.club,excluded.event,excluded.name,excluded.reg,excluded.mobile,excluded.od_name,excluded.od_reg,excluded.regs,excluded.row,true)
    returning a.event)
  select count(*), (array_agg(event))[1:5] into n_changed, names from up;
  with rm as (
    update odp.assign set active=false where ed=p_ed and active and id not in (select x->>'id' from jsonb_array_elements(p_docs) x) returning 1)
  select count(*) into n_removed from rm;
  insert into odp.sync_status(ed,data) values (p_ed, coalesce(p_meta,'{}')||jsonb_build_object('okAt',odp.ms(now()),'by',p_a->>'by','events',n_events,
      'clubs',(select count(distinct x->>'ck') from jsonb_array_elements(p_docs) x),'changed',n_changed+n_removed,'failed',0))
    on conflict (ed) do update set data=excluded.data;
  perform odp.add_log(p_ed,'sync',null,null,null,'sync',format('POC Excel %s: %s events in the file; %s added or changed%s, %s removed',coalesce(p_meta->>'src','loaded'),n_events,n_changed,
      case when n_changed>0 then ' ('||array_to_string(names,', ')||case when n_changed>5 then ', …' else '' end||')' else '' end,n_removed),p_a,null,'od','upload');
  return jsonb_build_object('changes',n_changed+n_removed,'events',n_events,'failed',0);
end $$;

-- =====================================================================
-- sign-in, sessions, people (hub + Admin)
-- =====================================================================
create or replace function public.rr_login(p_code text) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare p odp.people; t text;
begin
  delete from odp.attempts where ts < now()-interval '10 minutes';
  if (select count(*) from odp.attempts) > 60 then return jsonb_build_object('error','Too many wrong codes. Wait a few minutes.'); end if;
  select * into p from odp.people where active and code_hash is not null and crypt(coalesce(p_code,''),code_hash)=code_hash limit 1;
  if p.id is null then
    insert into odp.attempts default values;
    perform odp.add_log(null,'auth',null,null,null,'error','Wrong code entered on the sign-in page',null,null,'hub','sign-in failed');
    perform pg_sleep(0.6); return jsonb_build_object('error','Wrong code'); end if;
  t := encode(gen_random_bytes(24),'hex');
  insert into odp.sessions(token,role,person_id,expires_at) values (t,p.role,p.id,now()+interval '30 days');
  delete from odp.sessions where expires_at<now();
  perform odp.add_log(null,'auth',null,null,null,'success',odp.role_label(p.role)||' signed in',
    jsonb_build_object('role',p.role,'by',case when p.role='coordinator' then 'Coordinator code' else p.name end),null,'hub','sign-in');
  return jsonb_build_object('token',t,'role',p.role,'name',p.name);
end $$;

create or replace function public.rr_whoami(p_token text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb;
begin
  begin a := odp.auth(p_token); exception when others then return null; end;
  return jsonb_build_object('role',a->>'role','name',a->>'name');
end $$;

create or replace function public.rr_logout(p_token text, p_who text) returns void language plpgsql security definer set search_path=odp,public as $$
declare a jsonb;
begin
  begin a := odp.auth(p_token,null,p_who); exception when others then a := null; end;
  delete from odp.sessions where token=p_token;
  if a is not null then perform odp.add_log(null,'auth',null,null,null,'success','Signed out',a,null,'hub','sign-out'); end if;
end $$;

-- a log entry written by the page itself (portal opened, download, a scan the page rejected before calling the database …)
create or replace function public.rr_log(p_token text, p_portal text, p_ed text, p_entries jsonb, p_who text) returns void language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token,null,p_who);
begin
  if p_portal not in ('hub','od','tg','admin','analytics') then raise exception 'Unknown portal'; end if;
  insert into odp.log(ed,portal,action,kind,club,reg,event,result,msg,by,role,extra)
  select nullif(p_ed,''), p_portal, left(coalesce(e->>'action',e->>'kind','note'),40), left(e->>'kind',20), left(e->>'club',200), left(e->>'reg',20), left(e->>'event',200),
    left(e->>'result',20), left(e->>'msg',1000), left(a->>'by',80), a->>'role', e->'extra'
  from jsonb_array_elements(p_entries) e limit 50;
end $$;

-- read the activity log (newest first). Organisers: everything. Managers: manager and coordinator entries. Coordinators: nothing.
-- p_f: {portal, role, person, action, from, to (ms), q, ed}; p_before: id to page from.
create or replace function public.rr_log_read(p_token text, p_f jsonb, p_before bigint, p_limit int) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token,array['organiser','manager']); lim int := least(greatest(coalesce(p_limit,200),1),5000);
begin
  return coalesce((select jsonb_agg(odp.j_log(l) order by l.id desc) from (
    select * from odp.log l where odp.log_visible(a->>'role',l.role)
      and (p_before is null or l.id < p_before)
      and (coalesce(p_f->>'portal','')='' or l.portal=p_f->>'portal')
      and (coalesce(p_f->>'ed','')='' or l.ed=p_f->>'ed')
      and (coalesce(p_f->>'role','')='' or coalesce(l.role,'')=case when p_f->>'role'='none' then '' else p_f->>'role' end)
      and (coalesce(p_f->>'action','')='' or l.action=p_f->>'action')
      and (coalesce(p_f->>'person','')='' or l.by ilike '%'||(p_f->>'person')||'%')
      and (coalesce(p_f->>'q','')='' or concat_ws(' ',l.msg,l.reg,l.club,l.event,l.by) ilike '%'||(p_f->>'q')||'%')
      and (p_f->>'from' is null or l.ts >= odp.ts((p_f->>'from')::bigint))
      and (p_f->>'to' is null or l.ts < odp.ts((p_f->>'to')::bigint))
    order by l.id desc limit lim) l),'[]');
end $$;

-- the choices for the log filters
create or replace function public.rr_log_facets(p_token text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token,array['organiser','manager']);
begin
  return jsonb_build_object(
    'actions',coalesce((select jsonb_agg(x order by x) from (select distinct action x from odp.log l where action is not null and odp.log_visible(a->>'role',l.role)) s),'[]'),
    'people',coalesce((select jsonb_agg(x order by x) from (select distinct by x from odp.log l where coalesce(by,'')<>'' and odp.log_visible(a->>'role',l.role)) s),'[]'));
end $$;

-- Admin: everyone and their codes (manager and coordinator codes shown; organiser codes are never readable)
create or replace function public.rr_people(p_token text) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare a jsonb := odp.auth(p_token,array['organiser']);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'role',p.role,'active',p.active,'hasCode',p.code_hash is not null,
      'code',case when p.code_enc is not null then pgp_sym_decrypt(p.code_enc,odp.code_key()) end,
      'codeSetAt',odp.ms(p.code_set_at),'codeSetBy',p.code_set_by,'me',p.id=(a->>'pid')::bigint,
      'sessions',(select count(*) from odp.sessions s where s.person_id=p.id and s.expires_at>now()))
    order by case p.role when 'organiser' then 1 when 'manager' then 2 else 3 end, lower(p.name)) from odp.people p),'[]');
end $$;

-- Admin: add or change a person. p: {id?, name, role, code?, active}
create or replace function public.rr_person_save(p_token text, p jsonb) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare a jsonb := odp.auth(p_token,array['organiser']); o odp.people; n odp.people; nid bigint; nm text := nullif(trim(p->>'name'),''); rl text := p->>'role'; chg text[] := '{}';
begin
  if nm is null then raise exception 'Enter a name.'; end if;
  if rl not in ('organiser','manager','coordinator') then raise exception 'Choose a role.'; end if;
  if (p->>'id') is null then
    if exists (select 1 from odp.people where lower(name)=lower(nm)) then raise exception 'Someone with this name is already in the list.'; end if;
    insert into odp.people(name,role,active) values (left(nm,60),rl,coalesce((p->>'active')::boolean,true)) returning id into nid;
    if coalesce(p->>'code','')<>'' then perform odp.set_code(nid,p->>'code',a->>'by'); end if;
    perform odp.add_log(null,'admin',null,null,null,'success',format('Added %s (%s)%s',nm,odp.role_label(rl),case when coalesce(p->>'code','')<>'' then ' with a code' else ', no code yet' end),a,null,'admin','code created');
    return jsonb_build_object('id',nid);
  end if;
  select * into o from odp.people where id=(p->>'id')::bigint for update;
  if o.id is null then raise exception 'No such person.'; end if;
  if exists (select 1 from odp.people where lower(name)=lower(nm) and id<>o.id) then raise exception 'Someone with this name is already in the list.'; end if;
  if o.id=(a->>'pid')::bigint and (rl<>'organiser' or not coalesce((p->>'active')::boolean,true)) then raise exception 'You cannot switch off or demote your own organiser code.'; end if;
  update odp.people set name=left(nm,60), role=rl, active=coalesce((p->>'active')::boolean,active) where id=o.id returning * into n;
  if n.name<>o.name then chg := chg||format('name %s → %s',o.name,n.name); end if;
  if n.role<>o.role then chg := chg||format('role %s → %s',odp.role_label(o.role),odp.role_label(n.role));
    -- a role change re-encrypts or drops the readable copy, so re-set the code if one was given; otherwise clear it
    if coalesce(p->>'code','')='' then update odp.people set code_hash=null, code_enc=null where id=o.id; chg := chg||'code cleared (set a new one)'::text; end if;
    delete from odp.sessions where person_id=o.id; end if;
  if coalesce(p->>'code','')<>'' then
    perform odp.set_code(o.id,p->>'code',a->>'by');
    delete from odp.sessions where person_id=o.id and token<>p_token;
    chg := chg||case when o.code_hash is null then 'code set'::text else 'code changed'::text end; end if;
  if n.active<>o.active then chg := chg||case when n.active then 'code switched on'::text else 'code switched off'::text end;
    if not n.active then delete from odp.sessions where person_id=o.id; end if; end if;
  if array_length(chg,1)>0 then
    perform odp.add_log(null,'admin',null,null,null,'success',n.name||': '||array_to_string(chg,'; '),a,
      jsonb_build_object('person',n.name,'role',n.role),'admin',
      case when n.active<>o.active then case when n.active then 'code enabled' else 'code disabled' end
           when coalesce(p->>'code','')<>'' then case when o.code_hash is null then 'code created' else 'code changed' end else 'person changed' end);
  end if;
  return jsonb_build_object('id',o.id,'changes',to_jsonb(chg));
end $$;

-- a manager (or organiser) changes their own code; organisers can still see manager codes in Admin
create or replace function public.rr_my_code(p_token text, p_old text, p_new text) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare a jsonb := odp.auth(p_token,array['organiser','manager']); h text;
begin
  select code_hash into h from odp.people where id=(a->>'pid')::bigint;
  if h is null or crypt(coalesce(p_old,''),h)<>h then insert into odp.attempts default values; return jsonb_build_object('error','Your current code is not right.'); end if;
  if p_new=p_old then return jsonb_build_object('error','The new code is the same as the old one.'); end if;
  if length(coalesce(p_new,''))>=6 and odp.code_used(p_new,(a->>'pid')::bigint) then
    insert into odp.attempts default values;
    perform odp.add_log(null,'admin',null,null,null,'warning','Tried to change their own code to one that someone else already uses',a,null,'hub','code change refused');
    return jsonb_build_object('error','Choose a different code.'); end if;
  perform odp.set_code((a->>'pid')::bigint,p_new,a->>'by');
  delete from odp.sessions where person_id=(a->>'pid')::bigint and token<>p_token;
  perform odp.add_log(null,'admin',null,null,null,'success',(a->>'name')||' changed their own code',a,null,'hub','code changed');
  return jsonb_build_object('ok',true);
end $$;

-- =====================================================================
-- EXPO OD
-- =====================================================================
create or replace function public.od_public() returns jsonb language sql security definer set search_path=odp,public as $$
  select jsonb_build_object('edition',odp.current_ed(),'name',(select name from odp.editions where id=odp.current_ed())) $$;

drop function if exists public.od_login(text);
drop function if exists public.od_set_passcodes(text,text,text,text);
drop function if exists public.od_logout(text);
create or replace function public.od_whoami(p_token text) returns text language sql security definer set search_path=odp,public as $$
  select (public.rr_whoami(p_token))->>'role' $$;

create or replace function public.od_state(p_token text, p_ed text, p_since bigint) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb; r text; v_ed text; since timestamptz; first boolean := coalesce(p_since,0)=0; out jsonb;
begin
  a := odp.auth(p_token); r := a->>'role';
  v_ed := coalesce(nullif(p_ed,''),odp.current_ed());
  -- coordinators work in the live expo only
  if r='coordinator' then v_ed := odp.current_ed(); end if;
  since := case when first then '-infinity'::timestamptz else odp.ts(p_since) - interval '5 seconds' end;
  out := jsonb_build_object('now',odp.ms(now()),'role',r,'name',a->>'name','ed',v_ed,
    'config',jsonb_build_object('edition',odp.current_ed(),'editions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'createdAt',odp.ms(created_at)) order by created_at) from odp.editions),'[]')),
    'edition',(select odp.j_ed(e) from odp.editions e where e.id=v_ed),
    'sync',(select s.data from odp.sync_status s where s.ed=v_ed),
    'assign',coalesce((select jsonb_agg(odp.j_assign(x)) from odp.assign x where x.ed=v_ed and x.updated_at>since),'[]'),
    'od',coalesce((select jsonb_agg(odp.j_od(o)) from odp.poc_od o where o.ed=v_ed and o.updated_at>since),'[]'),
    'rep',coalesce((select jsonb_agg(odp.j_rep(x)) from odp.rep_od x where x.ed=v_ed and x.updated_at>since),'[]'),
    'tomb',coalesce((select jsonb_agg(jsonb_build_object('tbl',tbl,'key',key)) from odp.tomb t where t.ed=v_ed and t.ts>since and not first),'[]'),
    'logs',coalesce((select jsonb_agg(l order by l.ts desc) from (select odp.ms(ts) ts,action,kind,club,reg,event,result,msg,by,role from odp.log
        where log.ed=v_ed and log.portal='od' and log.ts>since and odp.log_visible(r,log.role) order by log.ts desc limit 400) l),'[]'));
  return out;
end $$;

drop function if exists public.od_log(text,text,jsonb);
create or replace function public.od_log(p_token text, p_ed text, p_entries jsonb, p_who text) returns void language plpgsql security definer set search_path=odp,public as $$
begin perform public.rr_log(p_token,'od',p_ed,p_entries,p_who); end $$;

-- event POC OD from the uploaded data
create or replace function public.od_issue_poc(p_token text, p_ed text, p_aid text, p_reg text, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a odp.assign; o odp.poc_od; nm text; me jsonb;
begin
  me := odp.act(p_token,null,p_by); perform odp.need_current(p_ed);
  select * into a from odp.assign where ed=p_ed and id=p_aid and active;
  if a.id is null then raise exception 'This event is no longer in the POC data. Refresh and scan again.'; end if;
  if not (p_reg = any(a.regs)) then raise exception 'This registration number is not listed for that event.'; end if;
  nm := case when p_reg=a.od_reg and a.od_reg<>a.reg then coalesce(nullif(a.od_name,''),a.name) else a.name end;
  insert into odp.poc_od(ed,ek,kind,aid,ck,club,event,name,reg,mobile,in_sheet,by)
    values (p_ed,a.ek,'sheet',a.id,a.ck,a.club,a.event,nm,p_reg,a.mobile,true,me->>'by')
    on conflict (ed,ek) do nothing returning * into o;
  if o.ek is null then
    select * into o from odp.poc_od where ed=p_ed and ek=a.ek;
    perform odp.add_log(p_ed,'poc',a.club,p_reg,a.event,'error','Duplicate: event OD already issued to '||o.reg,me,null,'od','duplicate');
    return jsonb_build_object('dup',odp.j_od(o)||jsonb_build_object('src',o.kind));
  end if;
  perform odp.add_log(p_ed,'poc',a.club,p_reg,a.event,'success','POC OD issued for '||a.event,me,null,'od','scan');
  return jsonb_build_object('ok',odp.ms(o.ts),'rec',odp.j_od(o));
end $$;

-- manual POC entry (student not in the data yet): organisers and managers
create or replace function public.od_issue_manual(p_token text, p_ed text, p_ek text, p_ck text, p_mid text, p_club text, p_event text, p_name text, p_reg text, p_mobile text, p_in_sheet boolean, p_by text)
returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare o odp.poc_od; me jsonb;
begin
  me := odp.act(p_token,array['organiser','manager'],p_by); perform odp.need_current(p_ed);
  if coalesce(p_club,'')='' or coalesce(p_event,'')='' or coalesce(p_name,'')='' or coalesce(p_reg,'') !~ '^[A-Z0-9]{5,15}$' then raise exception 'Club, event, POC name and a valid registration number are required.'; end if;
  insert into odp.poc_od(ed,ek,kind,mid,ck,club,event,name,reg,mobile,in_sheet,by)
    values (p_ed,p_ek,'manual',p_mid,p_ck,left(p_club,200),left(p_event,200),left(p_name,120),p_reg,left(coalesce(p_mobile,''),15),coalesce(p_in_sheet,false),me->>'by')
    on conflict (ed,ek) do nothing returning * into o;
  if o.ek is null then select * into o from odp.poc_od where ed=p_ed and ek=p_ek;
    perform odp.add_log(p_ed,'manual',p_club,p_reg,p_event,'error','Manual entry refused: event OD already issued to '||o.reg,me,null,'od','duplicate');
    return jsonb_build_object('dup',odp.j_od(o)||jsonb_build_object('src',o.kind)); end if;
  perform odp.add_log(p_ed,'manual',p_club,p_reg,p_event,'success','Manual POC entry and OD for '||p_event||' ('||p_name||')'||case when p_in_sheet then ' (event in data without matching reg)' else ' (event not in data)' end,me,to_jsonb(o),'od','manual add');
  return jsonb_build_object('ok',odp.ms(o.ts),'rec',odp.j_od(o));
end $$;

-- club volunteer OD: within the allotment straight away, past it only with p_confirm
create or replace function public.od_issue_rep(p_token text, p_ed text, p_ck text, p_club text, p_reg text, p_name text, p_confirm boolean, p_by text)
returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare e odp.editions; lim int; nev int; nstd int; nadd int; ex odp.rep_od; cat text; r odp.rep_od; me jsonb;
begin
  me := odp.act(p_token,null,p_by); perform odp.need_current(p_ed);
  if coalesce(p_reg,'') !~ '^[A-Z0-9]{5,15}$' then raise exception 'Invalid registration number.'; end if;
  perform pg_advisory_xact_lock(hashtext('rep|'||p_ed||'|'||p_ck));
  select * into ex from odp.rep_od where ed=p_ed and ck=p_ck and reg=p_reg;
  if ex.reg is not null then
    perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'error','Duplicate: volunteer OD already issued',me,null,'od','duplicate');
    return jsonb_build_object('dup',odp.j_rep(ex)); end if;
  select * into e from odp.editions where id=p_ed;
  select count(*) into nev from odp.assign where ed=p_ed and ck=p_ck and active;
  lim := greatest(0, case when e.rep_mode='perEvent' then nev*coalesce(e.rep_limit,0) else coalesce(e.rep_limit,2) end);
  select count(*) filter (where category='Standard'), count(*) filter (where category='Additional') into nstd, nadd from odp.rep_od where ed=p_ed and ck=p_ck;
  if nstd < lim then cat := 'Standard';
  elsif coalesce(p_confirm,false) then cat := 'Additional';
  else
    perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'pending',format('Allotment of %s reached; confirmation popup shown',lim),me,null,'od','over allotment popup');
    return jsonb_build_object('confirm',jsonb_build_object('std',nstd,'add',nadd,'lim',lim)); end if;
  insert into odp.rep_od(ed,ck,reg,club,name,category,by) values (p_ed,p_ck,p_reg,left(p_club,200),left(coalesce(p_name,''),120),cat,me->>'by') returning * into r;
  perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'success',
    case when cat='Standard' then format('Allotted volunteer OD issued (%s/%s)',nstd+1,lim) else format('Additional volunteer OD issued after confirmation (allotment %s, %s additional before this)',lim,nadd) end,me,null,'od',
    case when cat='Standard' then 'scan' else 'confirm over allotment' end);
  return jsonb_build_object('ok',odp.ms(r.ts),'cat',cat,'n',case when cat='Standard' then nstd+1 else null end,'lim',lim,'rec',odp.j_rep(r));
end $$;

-- organisers and managers: remove a mistaken record (a copy is kept in the log)
create or replace function public.od_remove(p_token text, p_ed text, p_kind text, p_key text, p_reason text, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare o odp.poc_od; r odp.rep_od; what text; me jsonb;
begin
  me := odp.act(p_token,array['organiser','manager'],p_by); perform odp.need_current(p_ed);
  if coalesce(trim(p_reason),'')='' then raise exception 'A reason is required.'; end if;
  if p_kind in ('poc','manual') then
    delete from odp.poc_od where ed=p_ed and ek=p_key returning * into o;
    if o.ek is null then return jsonb_build_object('gone',true); end if;
    insert into odp.tomb(ed,tbl,key) values (p_ed,'od',p_key);
    what := case when o.kind='manual' then 'manual POC OD for ' else 'event POC OD for ' end||o.event;
    perform odp.add_log(p_ed,'fix',o.club,o.reg,o.event,'removed','Removed '||what||' ('||o.name||', issued by '||o."by"||'): '||p_reason,me,to_jsonb(o),'od','removal');
    return jsonb_build_object('removed',odp.j_od(o));
  else
    perform pg_advisory_xact_lock(hashtext('rep|'||p_ed||'|'||split_part(p_key,'_',1)));
    delete from odp.rep_od where ed=p_ed and ck=split_part(p_key,'_',1) and reg=split_part(p_key,'_',2) returning * into r;
    if r.reg is null then return jsonb_build_object('gone',true); end if;
    insert into odp.tomb(ed,tbl,key) values (p_ed,'rep',p_key);
    perform odp.add_log(p_ed,'fix',r.club,r.reg,null,'removed','Removed '||case when r.category='Standard' then 'allotted' else 'additional' end||' volunteer OD (issued by '||r."by"||'): '||p_reason,me,to_jsonb(r),'od','removal');
    return jsonb_build_object('removed',odp.j_rep(r));
  end if;
end $$;

-- organisers: expo settings (name, allotment, data source); the log gets old → new values
create or replace function public.od_settings(p_token text, p_ed text, p_patch jsonb, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare o odp.editions; e odp.editions; me jsonb; chg text[] := '{}';
  lab text;
begin
  me := odp.act(p_token,array['organiser'],p_by); perform odp.need_current(p_ed);
  select * into o from odp.editions where id=p_ed;
  update odp.editions set
    name = coalesce(nullif(trim(p_patch->>'name'),''),name),
    rep_limit = coalesce((p_patch->>'repLimit')::int,rep_limit),
    rep_mode = case when p_patch->>'repMode' in ('fixed','perEvent') then p_patch->>'repMode' else rep_mode end,
    rep_overrides = coalesce(p_patch->'repOverrides',rep_overrides),
    rep_override_names = coalesce(p_patch->'repOverrideNames',rep_override_names),
    source = coalesce(p_patch->'source',source)
  where id=p_ed returning * into e;
  if e.name<>o.name then chg := chg||format('expo name "%s" → "%s"',o.name,e.name); end if;
  if (e.rep_mode,e.rep_limit) is distinct from (o.rep_mode,o.rep_limit) then
    chg := chg||format('volunteer allotment %s, m = %s → %s, m = %s',
      case when o.rep_mode='perEvent' then 'n + (n × m)' else 'n + m' end,o.rep_limit,case when e.rep_mode='perEvent' then 'n + (n × m)' else 'n + m' end,e.rep_limit); end if;
  if coalesce(e.source->>'fileName','') is distinct from coalesce(o.source->>'fileName','') or coalesce(e.source->>'tab','') is distinct from coalesce(o.source->>'tab','') then
    chg := chg||format('POC Excel file "%s" → "%s"',coalesce(o.source->>'fileName','none')||coalesce(' / '||(o.source->>'tab'),''),coalesce(e.source->>'fileName','none')||coalesce(' / '||(e.source->>'tab'),'')); end if;
  if array_length(chg,1)>0 then
    perform odp.add_log(p_ed,'setup',null,null,null,'setup','Changed '||array_to_string(chg,'; '),me,
      jsonb_build_object('old',jsonb_build_object('name',o.name,'repMode',o.rep_mode,'repLimit',o.rep_limit,'file',o.source->>'fileName'),
                         'new',jsonb_build_object('name',e.name,'repMode',e.rep_mode,'repLimit',e.rep_limit,'file',e.source->>'fileName')),'od','setting change');
  end if;
  return odp.j_ed(e);
end $$;

create or replace function public.od_new_edition(p_token text, p_name text, p_keep boolean, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare cur odp.editions; nid text; me jsonb;
begin
  me := odp.act(p_token,array['organiser'],p_by);
  if coalesce(trim(p_name),'')='' then raise exception 'Enter the new expo name.'; end if;
  if exists (select 1 from odp.editions where lower(name)=lower(trim(p_name))) then raise exception 'An expo with this name already exists.'; end if;
  select * into cur from odp.editions where id=odp.current_ed();
  nid := 'e'||to_hex((extract(epoch from now())*1000)::bigint);
  insert into odp.editions(id,name,rep_limit,rep_mode,source) values (nid,trim(p_name),case when p_keep then coalesce(cur.rep_limit,2) else 2 end,case when p_keep then coalesce(cur.rep_mode,'fixed') else 'fixed' end,case when p_keep then coalesce(cur.source,'{"type":"none"}') else '{"type":"none"}' end);
  insert into odp.settings values ('current_edition',to_jsonb(array[nid])) on conflict (k) do update set v=excluded.v;
  perform odp.add_log(nid,'setup',null,null,null,'setup',format('New expo %s started; %s archived',trim(p_name),coalesce(cur.name,'previous expo')),me,null,'od','new expo');
  return jsonb_build_object('id',nid);
end $$;

-- organisers: apply a file import (rows parsed in the browser)
create or replace function public.od_import(p_token text, p_ed text, p_docs jsonb, p_meta jsonb, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare me jsonb;
begin me := odp.act(p_token,array['organiser'],p_by); perform odp.need_current(p_ed); return odp.apply_rows(p_ed,p_docs,p_meta,me); end $$;

-- public student lookup: club, event, category and time only
create or replace function public.od_lookup(p_reg text) returns jsonb language sql security definer set search_path=odp,public as $$
  select jsonb_build_object('edition',(select name from odp.editions where id=odp.current_ed()),'items',coalesce((
    select jsonb_agg(x order by (x->>'expoAt')::bigint desc, (x->>'ts')::bigint) from (
      select jsonb_build_object('kind','poc','club',o.club,'event',o.event,'cat',case when o.kind='manual' then 'Event POC (manual)' else 'Event POC' end,'ts',odp.ms(o.ts),
        'ed',e.id,'expo',e.name,'expoAt',odp.ms(e.created_at),'live',e.id=odp.current_ed()) x
        from odp.poc_od o join odp.editions e on e.id=o.ed where o.reg=upper(p_reg)
      union all
      select jsonb_build_object('kind','rep','club',r.club,'event','','cat',case when r.category='Standard' then 'Volunteer' else 'Volunteer (additional)' end,'ts',odp.ms(r.ts),
        'ed',e.id,'expo',e.name,'expoAt',odp.ms(e.created_at),'live',e.id=odp.current_ed())
        from odp.rep_od r join odp.editions e on e.id=r.ed where r.reg=upper(p_reg)
    ) s),'[]')) $$;

-- ---------- service-only (old Google Sheet sync Edge Function; unused) ----------
create or replace function public.od_svc_source() returns jsonb language sql security definer set search_path=odp,public as $$
  select jsonb_build_object('edition',e.id,'source',e.source,'sync',(select data from odp.sync_status s where s.ed=e.id)) from odp.editions e where e.id=odp.current_ed() $$;
create or replace function public.od_svc_apply(p_ed text, p_docs jsonb, p_meta jsonb) returns jsonb language plpgsql security definer set search_path=odp,public as $$
begin return odp.apply_rows(p_ed,p_docs,p_meta,jsonb_build_object('by',coalesce(p_meta->>'by','Sheet sync'),'role','service')); end $$;
create or replace function public.od_svc_error(p_ed text, p_err text) returns void language sql security definer set search_path=odp,public as $$
  insert into odp.sync_status(ed,data) values (p_ed,jsonb_build_object('errAt',odp.ms(now()),'err',p_err))
  on conflict (ed) do update set data = odp.sync_status.data || jsonb_build_object('errAt',odp.ms(now()),'err',p_err) $$;
create or replace function public.od_svc_cron_key() returns text language sql security definer set search_path=odp,public as $$ select v->>0 from odp.settings where k='cron_key' $$;

-- =====================================================================
-- Thanksgiving (meal verification)
-- =====================================================================
create or replace function odp.tg_need_current(p_meal text) returns void language plpgsql stable as $$ begin
  if p_meal is distinct from odp.tg_current() then raise exception 'ARCHIVED: this meal is read only' using errcode='42501'; end if; end $$;
create or replace function odp.j_tgp(p odp.tg_people) returns jsonb language sql immutable as $$
  select jsonb_build_object('reg',p.reg,'name',p.name,'position',p.position,'food',p.food,'sheets',to_jsonb(p.sheets)) $$;
create or replace function odp.j_tgs(s odp.tg_served) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',s.id,'kind',s.kind,'reg',s.reg,'name',s.name,'position',s.position,'food',s.food,'sheets',to_jsonb(s.sheets),'ts',odp.ms(s.ts),'by',s.by) $$;
create or replace function odp.food_label(f text) returns text language sql immutable as $$ select case f when 'veg' then 'Vegetarian' when 'nonveg' then 'Non-Vegetarian' else f end $$;

-- the page's data for one meal. The list itself is sent only when p_list_at differs from the meal's list time.
create or replace function public.tg_state(p_token text, p_meal text, p_since bigint, p_list_at bigint) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token); m odp.tg_meals; v text; first boolean := coalesce(p_since,0)=0; since timestamptz;
begin
  v := coalesce(nullif(p_meal,''),odp.tg_current());
  if a->>'role'='coordinator' then v := odp.tg_current(); end if;
  select * into m from odp.tg_meals where id=v;
  since := case when first then '-infinity'::timestamptz else odp.ts(p_since) - interval '5 seconds' end;
  return jsonb_build_object('now',odp.ms(now()),'role',a->>'role','name',a->>'name','meal',v,'current',odp.tg_current(),
    'meals',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'createdAt',odp.ms(created_at),'listAt',odp.ms(list_at)) order by created_at) from odp.tg_meals),'[]'),
    'info',jsonb_build_object('id',m.id,'name',m.name,'upload',m.upload,'listAt',odp.ms(m.list_at)),
    'people',case when odp.ms(m.list_at) is distinct from p_list_at then coalesce((select jsonb_agg(odp.j_tgp(p)) from odp.tg_people p where p.meal=v),'[]') end,
    'served',coalesce((select jsonb_agg(odp.j_tgs(s)) from odp.tg_served s where s.meal=v and s.updated_at>since),'[]'),
    'tomb',coalesce((select jsonb_agg(t.key) from odp.tomb t where t.ed=v and t.tbl='tg' and t.ts>since and not first),'[]'));
end $$;

-- scan a VIT ID: one serving per person per meal
create or replace function public.tg_scan(p_token text, p_meal text, p_reg text, p_who text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare me jsonb := odp.act(p_token,null,p_who); v_reg text := upper(regexp_replace(coalesce(p_reg,''),'[^A-Za-z0-9]','','g')); p odp.tg_people; s odp.tg_served;
begin
  perform odp.tg_need_current(p_meal);
  if v_reg !~ '^[A-Z0-9]{5,15}$' then raise exception 'That does not look like a registration number.'; end if;
  if not exists (select 1 from odp.tg_people where meal=p_meal) then raise exception 'Thanksgiving data is not here yet. Contact an organiser or manager to get it uploaded.'; end if;
  select * into p from odp.tg_people where meal=p_meal and tg_people.reg=v_reg;
  if p.reg is null then
    perform odp.add_log(p_meal,'tg',null,v_reg,null,'error','Not in the Thanksgiving list',me,null,'tg','not in list');
    return jsonb_build_object('notfound',v_reg); end if;
  insert into odp.tg_served(meal,id,kind,reg,name,position,food,sheets,by) values (p_meal,p.reg,'scan',p.reg,p.name,p.position,p.food,p.sheets,me->>'by')
    on conflict (meal,id) do nothing returning * into s;
  if s.id is null then
    select * into s from odp.tg_served where meal=p_meal and id=p.reg;
    perform odp.add_log(p_meal,'tg',null,v_reg,null,'error',format('Duplicate: %s was already served at %s by %s',p.name,to_char(s.ts at time zone 'Asia/Kolkata','HH24:MI:SS'),s."by"),me,null,'tg','duplicate');
    return jsonb_build_object('dup',odp.j_tgs(s)); end if;
  perform odp.add_log(p_meal,'tg',null,v_reg,null,'success',format('Served %s (%s, %s)',p.name,coalesce(nullif(p.position,''),array_to_string(p.sheets,', ')),odp.food_label(p.food)),me,null,'tg','scan');
  return jsonb_build_object('ok',odp.ms(s.ts),'rec',odp.j_tgs(s));
end $$;

-- faculty (no VIT reg. no.): added by hand by organisers and managers; counts as served
create or replace function public.tg_manual(p_token text, p_meal text, p_desc text, p_food text, p_who text) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare me jsonb := odp.act(p_token,array['organiser','manager'],p_who); s odp.tg_served; d text := left(regexp_replace(trim(coalesce(p_desc,'')),'\s+',' ','g'),160);
begin
  perform odp.tg_need_current(p_meal);
  if d='' then raise exception 'Describe who they are (name / designation / department).'; end if;
  if p_food not in ('veg','nonveg') then raise exception 'Choose Vegetarian or Non-Vegetarian.'; end if;
  insert into odp.tg_served(meal,id,kind,reg,name,position,food,sheets,by) values (p_meal,'f'||encode(gen_random_bytes(6),'hex'),'manual',null,d,'Faculty (added by hand)',p_food,'{}',me->>'by') returning * into s;
  perform odp.add_log(p_meal,'tg',null,null,null,'success',format('Faculty added by hand and served: %s (%s)',d,odp.food_label(p_food)),me,to_jsonb(s),'tg','manual add');
  return jsonb_build_object('ok',odp.ms(s.ts),'rec',odp.j_tgs(s));
end $$;

create or replace function public.tg_remove(p_token text, p_meal text, p_id text, p_reason text, p_who text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare me jsonb := odp.act(p_token,array['organiser','manager'],p_who); s odp.tg_served;
begin
  perform odp.tg_need_current(p_meal);
  if coalesce(trim(p_reason),'')='' then raise exception 'A reason is required.'; end if;
  delete from odp.tg_served where meal=p_meal and id=p_id returning * into s;
  if s.id is null then return jsonb_build_object('gone',true); end if;
  insert into odp.tomb(ed,tbl,key) values (p_meal,'tg',p_id);
  perform odp.add_log(p_meal,'tg',null,s.reg,null,'removed',format('Removed serving of %s (%s, by %s): %s',s.name,odp.food_label(s.food),s."by",trim(p_reason)),me,to_jsonb(s),'tg','removal');
  return jsonb_build_object('removed',odp.j_tgs(s));
end $$;

-- organisers: upload the list (rows parsed in the browser from every sheet of the workbook). Replaces the list for this meal.
create or replace function public.tg_upload(p_token text, p_meal text, p_people jsonb, p_meta jsonb, p_who text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare me jsonb := odp.act(p_token,array['organiser'],p_who); n int; o jsonb;
begin
  perform odp.tg_need_current(p_meal);
  select upload into o from odp.tg_meals where id=p_meal;
  delete from odp.tg_people where meal=p_meal;
  insert into odp.tg_people(meal,reg,name,position,food,sheets,row)
    select p_meal, upper(x.reg), left(coalesce(x.name,''),120), left(coalesce(x.position,''),120), x.food, coalesce(x.sheets,'{}'), x.row
    from jsonb_to_recordset(p_people) as x(reg text, name text, position text, food text, sheets text[], "row" int)
    where x.reg ~* '^[A-Z0-9]{5,15}$' and x.food in ('veg','nonveg')
    on conflict (meal,reg) do nothing;
  get diagnostics n = row_count;
  update odp.tg_meals set upload=coalesce(p_meta,'{}')||jsonb_build_object('at',odp.ms(now()),'by',me->>'by','people',n), list_at=now() where id=p_meal;
  perform odp.add_log(p_meal,'tg',null,null,null,'success',format('Thanksgiving list uploaded from %s: %s people (%s)%s',coalesce(p_meta->>'fileName','a file'),n,
      coalesce((select string_agg(format('%s: %s read, %s skipped',s->>'name',s->>'read',s->>'skipped'),'; ') from jsonb_array_elements(p_meta->'sheets') s),'no sheets'),
      case when o is not null then format(' (replaces %s people from %s)',o->>'people',coalesce(o->>'fileName','the earlier file')) else '' end),me,null,'tg','upload');
  return jsonb_build_object('people',n);
end $$;

create or replace function public.tg_new_meal(p_token text, p_name text, p_copy boolean, p_who text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare me jsonb := odp.act(p_token,array['organiser'],p_who); cur odp.tg_meals; nid text; nm text := trim(coalesce(p_name,''));
begin
  if nm='' then raise exception 'Enter the new meal name.'; end if;
  if exists (select 1 from odp.tg_meals where lower(name)=lower(nm)) then raise exception 'A meal with this name already exists.'; end if;
  select * into cur from odp.tg_meals where id=odp.tg_current();
  nid := 'm'||to_hex((extract(epoch from now())*1000)::bigint);
  insert into odp.tg_meals(id,name) values (nid,left(nm,60));
  if p_copy and cur.id is not null then
    insert into odp.tg_people(meal,reg,name,position,food,sheets,row) select nid,reg,name,position,food,sheets,row from odp.tg_people where meal=cur.id;
    update odp.tg_meals set upload=cur.upload||jsonb_build_object('copiedFrom',cur.name), list_at=case when cur.list_at is not null then now() end where id=nid;
  end if;
  insert into odp.settings values ('tg_current',to_jsonb(nid)) on conflict (k) do update set v=excluded.v;
  perform odp.add_log(nid,'tg',null,null,null,'setup',format('New meal %s started%s; %s is now read only',nm,case when p_copy then ' with the same list' else ' (list to be uploaded)' end,coalesce(cur.name,'previous meal')),me,null,'tg','new meal');
  return jsonb_build_object('id',nid);
end $$;

create or replace function public.tg_rename(p_token text, p_meal text, p_name text, p_who text) returns void language plpgsql security definer set search_path=odp,public as $$
declare me jsonb := odp.act(p_token,array['organiser'],p_who); o text; nm text := trim(coalesce(p_name,''));
begin
  perform odp.tg_need_current(p_meal);
  if nm='' then raise exception 'Enter a name.'; end if;
  select name into o from odp.tg_meals where id=p_meal;
  update odp.tg_meals set name=left(nm,60) where id=p_meal;
  if o is distinct from nm then perform odp.add_log(p_meal,'tg',null,null,null,'setup',format('Meal renamed "%s" → "%s"',o,nm),me,null,'tg','setting change'); end if;
end $$;

-- =====================================================================
-- R&R Analytics: shared storage (the app works in the browser; files and settings are kept here)
-- keys: 'set:<name>' settings and master sheets (organisers and managers may save), 'file:<name>' uploaded registration files (organisers only)
-- =====================================================================
create or replace function public.an_load(p_token text, p_since bigint) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token,array['organiser','manager']);
begin
  return jsonb_build_object('now',odp.ms(now()),'role',a->>'role','name',a->>'name',
    'items',coalesce((select jsonb_agg(jsonb_build_object('k',k,'v',v,'by',by,'at',odp.ms(updated_at))) from odp.an_store
      where p_since is null or updated_at > odp.ts(p_since) - interval '5 seconds'),'[]'),
    'keys',coalesce((select jsonb_agg(k) from odp.an_store),'[]'));
end $$;

create or replace function public.an_save(p_token text, p_k text, p_v jsonb, p_note text) returns bigint language plpgsql security definer set search_path=odp,public as $$
declare a jsonb := odp.auth(p_token,array['organiser','manager']); sz int := coalesce(length(p_v::text),0); old jsonb;
begin
  if p_k !~ '^(set|file):[A-Za-z0-9_.:-]{1,80}$' then raise exception 'Bad key'; end if;
  if p_k like 'file:%' and a->>'role'<>'organiser' then raise exception 'ROLE: only organisers can upload registration files' using errcode='42501'; end if;
  if p_k like 'set:master%' and a->>'role'<>'organiser' then raise exception 'ROLE: only organisers can upload master sheets' using errcode='42501'; end if;
  if sz > 20000000 then raise exception 'That file is too large to keep (over 20 MB).'; end if;
  select v into old from odp.an_store where k=p_k;
  if p_v is null then delete from odp.an_store where k=p_k;
  else insert into odp.an_store(k,v,bytes,by) values (p_k,p_v,sz,a->>'by') on conflict (k) do update set v=excluded.v,bytes=excluded.bytes,by=excluded.by; end if;
  perform odp.add_log(null,'an',null,null,null,'success',coalesce(nullif(p_note,''),case when p_v is null then 'Removed '||p_k else 'Saved '||p_k end),a,
    case when p_k like 'set:%' and p_k not like 'set:master%' and sz<20000 then jsonb_build_object('key',p_k,'old',old,'new',p_v) else jsonb_build_object('key',p_k,'bytes',sz) end,
    'analytics',case when p_k like 'file:%' or p_k like 'set:master%' then 'upload' else 'setting change' end);
  return odp.ms(now());
end $$;

-- =====================================================================
-- permissions: the browser (anon) may call the public functions above; service-only ones stay revoked
-- =====================================================================
revoke all on schema odp from public;
revoke all on all tables in schema odp from public;
do $$ begin if exists (select 1 from pg_roles where rolname='anon') then
  execute 'revoke all on all tables in schema odp from anon, authenticated';
  execute 'revoke update, delete, truncate on odp.log from anon, authenticated';
end if; end $$;
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and (p.proname like 'od\_%' or p.proname like 'rr\_%' or p.proname like 'tg\_%' or p.proname like 'an\_%') loop
    execute 'revoke all on function '||f||' from public';
    if exists (select 1 from pg_roles where rolname='anon') then execute 'revoke all on function '||f||' from anon, authenticated'; end if;
    if exists (select 1 from pg_roles where rolname='anon') and f not like 'od_svc_%' then execute 'grant execute on function '||f||' to anon, authenticated'; end if;
    if exists (select 1 from pg_roles where rolname='service_role') then execute 'grant execute on function '||f||' to service_role'; end if;
  end loop; end $$;
