-- R&R EXPO OD Portal: Supabase schema
-- Tables live in the private schema "odp" (not exposed by the API).
-- The site talks only to the od_* functions in "public", each of which checks a passcode session.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema if not exists odp;

create table if not exists odp.settings (k text primary key, v jsonb not null);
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
create table if not exists odp.log (
  id bigserial primary key, ed text not null, ts timestamptz not null default now(), kind text, club text, reg text, event text,
  result text, msg text, by text, extra jsonb);
create index if not exists log_ed_ts on odp.log (ed, ts desc);
create table if not exists odp.tomb (id bigserial primary key, ed text not null, tbl text not null, key text not null, ts timestamptz not null default now());
create index if not exists tomb_ed_ts on odp.tomb (ed, ts);
create table if not exists odp.sync_status (ed text primary key, data jsonb not null, updated_at timestamptz not null default now());
create table if not exists odp.sessions (token text primary key, role text not null, created_at timestamptz not null default now(), expires_at timestamptz not null);
create table if not exists odp.attempts (id bigserial primary key, ts timestamptz not null default now());
create index if not exists assign_upd on odp.assign (ed, updated_at);
create index if not exists poc_upd on odp.poc_od (ed, updated_at);
create index if not exists rep_upd on odp.rep_od (ed, updated_at);
create index if not exists poc_reg on odp.poc_od (ed, reg);
create index if not exists rep_reg on odp.rep_od (ed, reg);

-- keep updated_at current
create or replace function odp.touch() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
do $$ declare t text; begin
  foreach t in array array['editions','assign','poc_od','rep_od','sync_status'] loop
    execute format('drop trigger if exists touch on odp.%I', t);
    execute format('create trigger touch before update on odp.%I for each row execute function odp.touch()', t);
  end loop; end $$;

alter table odp.settings enable row level security; alter table odp.editions enable row level security; alter table odp.assign enable row level security;
alter table odp.poc_od enable row level security; alter table odp.rep_od enable row level security; alter table odp.log enable row level security;
alter table odp.tomb enable row level security; alter table odp.sync_status enable row level security; alter table odp.sessions enable row level security;
alter table odp.attempts enable row level security;

-- ---------- helpers (private) ----------
create or replace function odp.ms(t timestamptz) returns bigint language sql immutable as $$ select (extract(epoch from t)*1000)::bigint $$;
create or replace function odp.ts(ms bigint) returns timestamptz language sql immutable as $$ select to_timestamp(ms/1000.0) $$;
create or replace function odp.setting(p_k text) returns jsonb language sql stable as $$ select v from odp.settings where k=p_k $$;
create or replace function odp.current_ed() returns text language sql stable as $$ select odp.setting('current_edition')->>0 $$;
create or replace function odp.need(p_token text, p_admin boolean default false) returns text
language plpgsql stable as $$ declare r text; begin
  select role into r from odp.sessions where token=p_token and expires_at>now();
  if r is null then raise exception 'AUTH: please sign in again' using errcode='28000'; end if;
  if p_admin and r<>'admin' then raise exception 'ADMIN: only organisers can do this' using errcode='42501'; end if;
  return r; end $$;
create or replace function odp.need_current(p_ed text) returns void language plpgsql stable as $$ begin
  if p_ed is distinct from odp.current_ed() then raise exception 'ARCHIVED: this expo is read only' using errcode='42501'; end if; end $$;
create or replace function odp.add_log(p_ed text, p_kind text, p_club text, p_reg text, p_event text, p_result text, p_msg text, p_by text, p_extra jsonb default null)
returns void language sql as $$ insert into odp.log(ed,kind,club,reg,event,result,msg,by,extra) values (p_ed,p_kind,p_club,p_reg,p_event,p_result,p_msg,left(coalesce(p_by,''),60),p_extra) $$;
create or replace function odp.j_assign(a odp.assign) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',a.id,'ek',a.ek,'ck',a.ck,'club',a.club,'event',a.event,'name',a.name,'reg',a.reg,'mobile',a.mobile,'odName',a.od_name,'odReg',a.od_reg,'regs',to_jsonb(a.regs),'row',a.row,'active',a.active) $$;
create or replace function odp.j_od(o odp.poc_od) returns jsonb language sql immutable as $$
  select jsonb_build_object('ek',o.ek,'kind',o.kind,'aid',o.aid,'id',o.mid,'ck',o.ck,'club',o.club,'event',o.event,'name',o.name,'reg',o.reg,'mobile',o.mobile,'inSheet',o.in_sheet,'status','Issued','ts',odp.ms(o.ts),'by',o.by) $$;
create or replace function odp.j_rep(r odp.rep_od) returns jsonb language sql immutable as $$
  select jsonb_build_object('_id',r.ck||'_'||r.reg,'ck',r.ck,'club',r.club,'reg',r.reg,'name',r.name,'category',r.category,'status','Issued','ts',odp.ms(r.ts),'by',r.by) $$;
create or replace function odp.j_ed(e odp.editions) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',e.id,'name',e.name,'createdAt',odp.ms(e.created_at),'repLimit',e.rep_limit,'repOverrides',e.rep_overrides,'repOverrideNames',e.rep_override_names,'repMode',e.rep_mode,'source',e.source) $$;

-- apply parsed POC rows (from the sheet sync or a file/paste import)
create or replace function odp.apply_rows(p_ed text, p_docs jsonb, p_meta jsonb, p_by text) returns jsonb language plpgsql as $$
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
  insert into odp.sync_status(ed,data) values (p_ed, coalesce(p_meta,'{}')||jsonb_build_object('okAt',odp.ms(now()),'by',p_by,'events',n_events,
      'clubs',(select count(distinct x->>'ck') from jsonb_array_elements(p_docs) x),'changed',n_changed+n_removed,'failed',0))
    on conflict (ed) do update set data=excluded.data;
  if n_changed+n_removed>0 then
    perform odp.add_log(p_ed,'sync',null,null,null,'sync',format('POC data %s: %s events added or changed%s, %s removed',coalesce(p_meta->>'src','loaded'),n_changed,
      case when n_changed>0 then ' ('||array_to_string(names,', ')||case when n_changed>5 then ', …' else '' end||')' else '' end,n_removed),p_by);
  end if;
  return jsonb_build_object('changes',n_changed+n_removed,'events',n_events,'failed',0);
end $$;

-- ---------- public API (called by the site) ----------
create or replace function public.od_public() returns jsonb language sql security definer set search_path=odp,public as $$
  select jsonb_build_object('edition',odp.current_ed(),'name',(select name from odp.editions where id=odp.current_ed()),
    'configured',odp.setting('admin_hash') is not null) $$;

create or replace function public.od_login(p_pass text) returns jsonb language plpgsql security definer set search_path=odp,extensions,public as $$
declare r text; t text; ah text := odp.setting('admin_hash')->>0; ch text := odp.setting('counter_hash')->>0;
begin
  delete from odp.attempts where ts < now()-interval '10 minutes';
  if (select count(*) from odp.attempts) > 60 then return jsonb_build_object('error','Too many wrong passcodes. Wait a few minutes.'); end if;
  if ah is not null and crypt(coalesce(p_pass,''),ah)=ah then r:='admin';
  elsif ch is not null and crypt(coalesce(p_pass,''),ch)=ch then r:='counter';
  else insert into odp.attempts default values; perform pg_sleep(0.6); return jsonb_build_object('error','Wrong passcode'); end if;
  t := encode(gen_random_bytes(24),'hex');
  insert into odp.sessions(token,role,expires_at) values (t,r,now()+interval '30 days');
  delete from odp.sessions where expires_at<now();
  return jsonb_build_object('token',t,'role',r);
end $$;

create or replace function public.od_logout(p_token text) returns void language sql security definer set search_path=odp,public as $$ delete from odp.sessions where token=p_token $$;
create or replace function public.od_whoami(p_token text) returns text language sql security definer set search_path=odp,public as $$ select role from odp.sessions where token=p_token and expires_at>now() $$;

create or replace function public.od_state(p_token text, p_ed text, p_since bigint) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare r text; v_ed text; since timestamptz; first boolean := coalesce(p_since,0)=0; out jsonb;
begin
  r := odp.need(p_token);
  v_ed := coalesce(nullif(p_ed,''),odp.current_ed());
  since := case when first then '-infinity'::timestamptz else odp.ts(p_since) - interval '5 seconds' end;
  out := jsonb_build_object('now',odp.ms(now()),'role',r,'ed',v_ed,
    'config',jsonb_build_object('edition',odp.current_ed(),'editions',coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',name,'createdAt',odp.ms(created_at)) order by created_at) from odp.editions),'[]')),
    'edition',(select odp.j_ed(e) from odp.editions e where e.id=v_ed),
    'sync',(select s.data from odp.sync_status s where s.ed=v_ed),
    'assign',coalesce((select jsonb_agg(odp.j_assign(a)) from odp.assign a where a.ed=v_ed and a.updated_at>since),'[]'),
    'od',coalesce((select jsonb_agg(odp.j_od(o)) from odp.poc_od o where o.ed=v_ed and o.updated_at>since),'[]'),
    'rep',coalesce((select jsonb_agg(odp.j_rep(x)) from odp.rep_od x where x.ed=v_ed and x.updated_at>since),'[]'),
    'tomb',coalesce((select jsonb_agg(jsonb_build_object('tbl',tbl,'key',key)) from odp.tomb t where t.ed=v_ed and t.ts>since and not first),'[]'),
    'logs',coalesce((select jsonb_agg(l order by l.ts desc) from (select odp.ms(ts) ts,kind,club,reg,event,result,msg,by from odp.log where log.ed=v_ed and log.ts>since order by log.ts desc limit 400) l),'[]'));
  return out;
end $$;

create or replace function public.od_log(p_token text, p_ed text, p_entries jsonb) returns void language plpgsql security definer set search_path=odp,public as $$
begin perform odp.need(p_token);
  insert into odp.log(ed,kind,club,reg,event,result,msg,by)
  select p_ed, left(e->>'kind',20), left(e->>'club',200), left(e->>'reg',20), left(e->>'event',200), left(e->>'result',20), left(e->>'msg',500), left(e->>'by',60)
  from jsonb_array_elements(p_entries) e limit 50;
end $$;

-- event POC OD from the sheet data
create or replace function public.od_issue_poc(p_token text, p_ed text, p_aid text, p_reg text, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare a odp.assign; o odp.poc_od; nm text;
begin
  perform odp.need(p_token); perform odp.need_current(p_ed);
  select * into a from odp.assign where ed=p_ed and id=p_aid and active;
  if a.id is null then raise exception 'This event is no longer in the POC data. Refresh and scan again.'; end if;
  if not (p_reg = any(a.regs)) then raise exception 'This registration number is not listed for that event.'; end if;
  nm := case when p_reg=a.od_reg and a.od_reg<>a.reg then coalesce(nullif(a.od_name,''),a.name) else a.name end;
  insert into odp.poc_od(ed,ek,kind,aid,ck,club,event,name,reg,mobile,in_sheet,by)
    values (p_ed,a.ek,'sheet',a.id,a.ck,a.club,a.event,nm,p_reg,a.mobile,true,left(coalesce(p_by,''),60))
    on conflict (ed,ek) do nothing returning * into o;
  if o.ek is null then
    select * into o from odp.poc_od where ed=p_ed and ek=a.ek;
    perform odp.add_log(p_ed,'poc',a.club,p_reg,a.event,'error','Duplicate: event OD already issued to '||o.reg,p_by);
    return jsonb_build_object('dup',odp.j_od(o)||jsonb_build_object('src',o.kind));
  end if;
  perform odp.add_log(p_ed,'poc',a.club,p_reg,a.event,'success','POC OD issued for '||a.event,p_by);
  return jsonb_build_object('ok',odp.ms(o.ts),'rec',odp.j_od(o));
end $$;

-- manual POC entry (student not in the data yet)
create or replace function public.od_issue_manual(p_token text, p_ed text, p_ek text, p_ck text, p_mid text, p_club text, p_event text, p_name text, p_reg text, p_mobile text, p_in_sheet boolean, p_by text)
returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare o odp.poc_od;
begin
  perform odp.need(p_token); perform odp.need_current(p_ed);
  if coalesce(p_club,'')='' or coalesce(p_event,'')='' or coalesce(p_name,'')='' or coalesce(p_reg,'') !~ '^[A-Z0-9]{5,15}$' then raise exception 'Club, event, POC name and a valid registration number are required.'; end if;
  insert into odp.poc_od(ed,ek,kind,mid,ck,club,event,name,reg,mobile,in_sheet,by)
    values (p_ed,p_ek,'manual',p_mid,p_ck,left(p_club,200),left(p_event,200),left(p_name,120),p_reg,left(coalesce(p_mobile,''),15),coalesce(p_in_sheet,false),left(coalesce(p_by,''),60))
    on conflict (ed,ek) do nothing returning * into o;
  if o.ek is null then select * into o from odp.poc_od where ed=p_ed and ek=p_ek; return jsonb_build_object('dup',odp.j_od(o)||jsonb_build_object('src',o.kind)); end if;
  perform odp.add_log(p_ed,'manual',p_club,p_reg,p_event,'success','Manual POC entry and OD for '||p_event||case when p_in_sheet then ' (event in data without matching reg)' else ' (event not in data)' end,p_by);
  return jsonb_build_object('ok',odp.ms(o.ts),'rec',odp.j_od(o));
end $$;

-- club volunteer OD: within the allotment straight away, past it only with p_confirm
create or replace function public.od_issue_rep(p_token text, p_ed text, p_ck text, p_club text, p_reg text, p_name text, p_confirm boolean, p_by text)
returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare e odp.editions; lim int; nev int; nstd int; nadd int; ex odp.rep_od; cat text; r odp.rep_od;
begin
  perform odp.need(p_token); perform odp.need_current(p_ed);
  if coalesce(p_reg,'') !~ '^[A-Z0-9]{5,15}$' then raise exception 'Invalid registration number.'; end if;
  perform pg_advisory_xact_lock(hashtext('rep|'||p_ed||'|'||p_ck));
  select * into ex from odp.rep_od where ed=p_ed and ck=p_ck and reg=p_reg;
  if ex.reg is not null then
    perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'error','Duplicate: volunteer OD already issued',p_by);
    return jsonb_build_object('dup',odp.j_rep(ex)); end if;
  select * into e from odp.editions where id=p_ed;
  select count(*) into nev from odp.assign where ed=p_ed and ck=p_ck and active;
  lim := greatest(0, case when e.rep_mode='perEvent' then nev*coalesce(e.rep_limit,0) else coalesce(e.rep_limit,2) end);
  select count(*) filter (where category='Standard'), count(*) filter (where category='Additional') into nstd, nadd from odp.rep_od where ed=p_ed and ck=p_ck;
  if nstd < lim then cat := 'Standard';
  elsif coalesce(p_confirm,false) then cat := 'Additional';
  else
    perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'pending',format('Allotment of %s reached; confirmation shown',lim),p_by);
    return jsonb_build_object('confirm',jsonb_build_object('std',nstd,'add',nadd,'lim',lim)); end if;
  insert into odp.rep_od(ed,ck,reg,club,name,category,by) values (p_ed,p_ck,p_reg,left(p_club,200),left(coalesce(p_name,''),120),cat,left(coalesce(p_by,''),60)) returning * into r;
  perform odp.add_log(p_ed,'rep',p_club,p_reg,null,'success',
    case when cat='Standard' then format('Allotted volunteer OD issued (%s/%s)',nstd+1,lim) else 'Additional volunteer OD issued after confirmation' end,p_by);
  return jsonb_build_object('ok',odp.ms(r.ts),'cat',cat,'n',case when cat='Standard' then nstd+1 else null end,'lim',lim,'rec',odp.j_rep(r));
end $$;

-- organiser: remove a mistaken record (copy kept in the log)
create or replace function public.od_remove(p_token text, p_ed text, p_kind text, p_key text, p_reason text, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare o odp.poc_od; r odp.rep_od; what text;
begin
  perform odp.need(p_token,true); perform odp.need_current(p_ed);
  if coalesce(trim(p_reason),'')='' then raise exception 'A reason is required.'; end if;
  if p_kind in ('poc','manual') then
    delete from odp.poc_od where ed=p_ed and ek=p_key returning * into o;
    if o.ek is null then return jsonb_build_object('gone',true); end if;
    insert into odp.tomb(ed,tbl,key) values (p_ed,'od',p_key);
    what := case when o.kind='manual' then 'manual POC OD for ' else 'event POC OD for ' end||o.event;
    perform odp.add_log(p_ed,'fix',o.club,o.reg,o.event,'removed','Removed '||what||': '||p_reason,p_by,to_jsonb(o));
    return jsonb_build_object('removed',odp.j_od(o));
  else
    perform pg_advisory_xact_lock(hashtext('rep|'||p_ed||'|'||split_part(p_key,'_',1)));
    delete from odp.rep_od where ed=p_ed and ck=split_part(p_key,'_',1) and reg=split_part(p_key,'_',2) returning * into r;
    if r.reg is null then return jsonb_build_object('gone',true); end if;
    insert into odp.tomb(ed,tbl,key) values (p_ed,'rep',p_key);
    perform odp.add_log(p_ed,'fix',r.club,r.reg,null,'removed','Removed '||case when r.category='Standard' then 'allotted' else 'additional' end||' volunteer OD: '||p_reason,p_by,to_jsonb(r));
    return jsonb_build_object('removed',odp.j_rep(r));
  end if;
end $$;

-- organiser: edition settings (name, allotment, data source)
create or replace function public.od_settings(p_token text, p_ed text, p_patch jsonb, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare e odp.editions;
begin
  perform odp.need(p_token,true); perform odp.need_current(p_ed);
  update odp.editions set
    name = coalesce(nullif(trim(p_patch->>'name'),''),name),
    rep_limit = coalesce((p_patch->>'repLimit')::int,rep_limit),
    rep_mode = case when p_patch->>'repMode' in ('fixed','perEvent') then p_patch->>'repMode' else rep_mode end,
    rep_overrides = coalesce(p_patch->'repOverrides',rep_overrides),
    rep_override_names = coalesce(p_patch->'repOverrideNames',rep_override_names),
    source = coalesce(p_patch->'source',source)
  where id=p_ed returning * into e;
  if p_patch ? 'logMsg' then perform odp.add_log(p_ed,'setup',null,null,null,'setup',left(p_patch->>'logMsg',500),p_by); end if;
  return odp.j_ed(e);
end $$;

create or replace function public.od_new_edition(p_token text, p_name text, p_keep boolean, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
declare cur odp.editions; nid text;
begin
  perform odp.need(p_token,true);
  if coalesce(trim(p_name),'')='' then raise exception 'Enter the new expo name.'; end if;
  if exists (select 1 from odp.editions where lower(name)=lower(trim(p_name))) then raise exception 'An expo with this name already exists.'; end if;
  select * into cur from odp.editions where id=odp.current_ed();
  nid := 'e'||to_hex((extract(epoch from now())*1000)::bigint);
  insert into odp.editions(id,name,rep_limit,rep_mode,source) values (nid,trim(p_name),case when p_keep then coalesce(cur.rep_limit,2) else 2 end,case when p_keep then coalesce(cur.rep_mode,'fixed') else 'fixed' end,case when p_keep then coalesce(cur.source,'{"type":"none"}') else '{"type":"none"}' end);
  insert into odp.settings values ('current_edition',to_jsonb(array[nid])) on conflict (k) do update set v=excluded.v;
  perform odp.add_log(nid,'setup',null,null,null,'setup',format('New expo %s started; %s archived',trim(p_name),coalesce(cur.name,'previous expo')),p_by);
  return jsonb_build_object('id',nid);
end $$;

create or replace function public.od_set_passcodes(p_token text, p_counter text, p_admin text, p_by text) returns void language plpgsql security definer set search_path=odp,extensions,public as $$
begin
  perform odp.need(p_token,true);
  if coalesce(p_counter,'')<>'' then
    if length(p_counter)<6 then raise exception 'Passcodes need at least 6 characters.'; end if;
    insert into odp.settings values ('counter_hash',to_jsonb(array[crypt(p_counter,gen_salt('bf'))])) on conflict (k) do update set v=excluded.v;
    delete from odp.sessions where role='counter';
  end if;
  if coalesce(p_admin,'')<>'' then
    if length(p_admin)<8 then raise exception 'The organiser passcode needs at least 8 characters.'; end if;
    insert into odp.settings values ('admin_hash',to_jsonb(array[crypt(p_admin,gen_salt('bf'))])) on conflict (k) do update set v=excluded.v;
    delete from odp.sessions where role='admin' and token<>p_token;
  end if;
  perform odp.add_log(odp.current_ed(),'setup',null,null,null,'setup',concat_ws(' and ',case when coalesce(p_counter,'')<>'' then 'Counter passcode changed' end,case when coalesce(p_admin,'')<>'' then 'Organiser passcode changed' end),p_by);
end $$;

-- organiser: apply a file/paste import (rows parsed in the browser)
create or replace function public.od_import(p_token text, p_ed text, p_docs jsonb, p_meta jsonb, p_by text) returns jsonb language plpgsql security definer set search_path=odp,public as $$
begin perform odp.need(p_token,true); perform odp.need_current(p_ed); return odp.apply_rows(p_ed,p_docs,p_meta,p_by); end $$;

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

-- ---------- service-only (Edge Function sheet sync) ----------
create or replace function public.od_svc_source() returns jsonb language sql security definer set search_path=odp,public as $$
  select jsonb_build_object('edition',e.id,'source',e.source,'sync',(select data from odp.sync_status s where s.ed=e.id)) from odp.editions e where e.id=odp.current_ed() $$;
create or replace function public.od_svc_apply(p_ed text, p_docs jsonb, p_meta jsonb) returns jsonb language plpgsql security definer set search_path=odp,public as $$
begin return odp.apply_rows(p_ed,p_docs,p_meta,coalesce(p_meta->>'by','Sheet sync')); end $$;
create or replace function public.od_svc_error(p_ed text, p_err text) returns void language sql security definer set search_path=odp,public as $$
  insert into odp.sync_status(ed,data) values (p_ed,jsonb_build_object('errAt',odp.ms(now()),'err',p_err))
  on conflict (ed) do update set data = odp.sync_status.data || jsonb_build_object('errAt',odp.ms(now()),'err',p_err) $$;

create or replace function public.od_svc_cron_key() returns text language sql security definer set search_path=odp,public as $$ select v->>0 from odp.settings where k='cron_key' $$;

-- ---------- permissions ----------
revoke all on schema odp from public;
do $$ declare f text; begin
  for f in select p.oid::regprocedure::text from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'od\_%' loop
    execute 'revoke all on function '||f||' from public';
    if exists (select 1 from pg_roles where rolname='anon') then execute 'revoke all on function '||f||' from anon, authenticated'; end if;
    if exists (select 1 from pg_roles where rolname='anon') and f not like 'od_svc_%' then execute 'grant execute on function '||f||' to anon, authenticated'; end if;
    if exists (select 1 from pg_roles where rolname='service_role') then execute 'grant execute on function '||f||' to service_role'; end if;
  end loop; end $$;
