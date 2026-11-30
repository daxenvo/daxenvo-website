-- Development campaign only. Install on the authorized project with pg_cron preloaded.
begin;
do $guard$
begin
  if current_user <> 'postgres' or
     to_regrole('daxenvo_ai_runtime_j122')::oid is distinct from 18673::oid then
    raise exception 'Unexpected operator or runtime identity';
  end if;
end
$guard$;
create extension if not exists pg_cron;
create table daxenvo_private.j12_window (
  token uuid primary key default gen_random_uuid(),
  state text not null check (state in ('armed','open','draining','closed')),
  expires_at timestamptz not null,
  heartbeat timestamptz,
  job bigint,
  fence_tx xid8,
  failures bigint not null default 0,
  last_error text,
  closed_at timestamptz
);
create unique index j12_single_window on daxenvo_private.j12_window ((true)) where state <> 'closed';
alter table daxenvo_private.j12_window enable row level security;
revoke all on daxenvo_private.j12_window from public, anon, authenticated, service_role,
  daxenvo_ai_runtime_j122, daxenvo_ai_gateway, daxenvo_ai_meter;

-- INVOKER throughout. No administrative capability is delegated to any application role.
create function daxenvo_private.j12_tick(id uuid, stop_now boolean default false)
returns text language plpgsql security invoker set search_path = '' set lock_timeout='1s' as $fn$
declare
  w daxenvo_private.j12_window;
  a constant uuid := 'ff15a951-012b-44cf-b45c-10dd42a3aebe';
  runtime constant text := 'daxenvo_ai_runtime_j122';
  issue text := '';
  backend record;
begin
  if current_user <> 'postgres' then raise insufficient_privilege; end if;
  select * into strict w from daxenvo_private.j12_window where token=id for update;
  if w.state='closed' then return 'closed'; end if;
  if to_regrole(runtime)::oid is distinct from 18673::oid then
    issue := 'identity';
  elsif w.state <> 'draining' and not stop_now and clock_timestamp()<w.expires_at then
    update daxenvo_private.j12_window set heartbeat=clock_timestamp() where token=id;
    return w.state;
  else
    -- Commit each successful barrier even if another barrier needs another pass.
    begin
      if (select rolcanlogin from pg_roles where oid=18673) then
        alter role daxenvo_ai_runtime_j122 nologin;
      end if;
    exception when others then issue:=issue||' login/'||sqlstate; end;
    begin
      if pg_has_role(runtime,'daxenvo_ai_gateway','MEMBER') then
        revoke daxenvo_ai_gateway from daxenvo_ai_runtime_j122;
      end if;
    exception when others then issue:=issue||' gateway/'||sqlstate; end;
  end if;
  begin
    update daxenvo_private.ai_policy set openai_enabled=false where company_id=a and openai_enabled;
  exception when others then issue:=issue||' policy/'||sqlstate; end;

  -- A different transaction must observe the committed login barrier before draining.
  if w.fence_tx is distinct from pg_current_xact_id() and w.state='draining' and issue='' then
    begin
      perform pg_stat_clear_snapshot();
      for backend in select pid from pg_stat_activity where usesysid=18673 loop
        perform pg_terminate_backend(backend.pid,1000);
      end loop;
      perform pg_stat_clear_snapshot();
      if exists(select from pg_roles where oid=18673 and rolcanlogin)
         or pg_has_role(runtime,'daxenvo_ai_gateway','MEMBER')
         or exists(select from pg_stat_activity where usesysid=18673)
         or exists(select from daxenvo_private.ai_policy where company_id=a and openai_enabled) then
        raise exception 'Closure incomplete';
      end if;
      if not cron.unschedule(w.job) then raise exception 'Schedule not removed'; end if;
      update daxenvo_private.j12_window set state='closed',closed_at=clock_timestamp() where token=id;
      return 'closed';
    exception when others then issue:=issue||' verify/'||sqlstate; end;
  end if;
  if issue<>'' then raise warning 'J12 close %: %',id,issue; end if;
  update daxenvo_private.j12_window set state='draining',fence_tx=pg_current_xact_id(),
    failures=failures+(issue<>'')::int,last_error=case when issue<>'' then issue else last_error end
    where token=id;
  return 'draining';
end
$fn$;

create function daxenvo_private.j12_arm(seconds integer) returns uuid
language plpgsql security invoker set search_path='' as $fn$
declare id uuid; job_id bigint;
begin
  if current_user <> 'postgres' then raise insufficient_privilege; end if;
  if seconds is null or seconds not between 10 and 600 then raise exception 'Invalid window'; end if;
  if to_regrole('daxenvo_ai_runtime_j122')::oid is distinct from 18673::oid
     or (select rolcanlogin from pg_roles where oid=18673)
     or pg_has_role('daxenvo_ai_runtime_j122','daxenvo_ai_gateway','MEMBER')
     or exists(select from pg_stat_activity where usesysid=18673)
     or exists(select from daxenvo_private.ai_policy where openai_enabled) then
    raise exception 'Initial barriers missing';
  end if;
  insert into daxenvo_private.j12_window(state,expires_at)
    values ('armed',clock_timestamp()+make_interval(secs=>seconds)) returning token into id;
  job_id:=cron.schedule('j12-close-'||id,'2 seconds',
    format('select daxenvo_private.j12_tick(%L::uuid)',id));
  update daxenvo_private.j12_window set job=job_id where token=id;
  return id;
end
$fn$;

create function daxenvo_private.j12_open(id uuid) returns void
language plpgsql security invoker set search_path='' as $fn$
declare w daxenvo_private.j12_window;
begin
  if current_user <> 'postgres' then raise insufficient_privilege; end if;
  select * into strict w from daxenvo_private.j12_window where token=id for update;
  if w.state<>'armed' or w.expires_at<=clock_timestamp() or w.heartbeat is null
    or w.heartbeat<clock_timestamp()-interval '6 seconds'
    or not exists(select from cron.job where jobid=w.job and active and username=current_user)
    or to_regrole('daxenvo_ai_runtime_j122')::oid is distinct from 18673::oid then
    raise exception 'No live armed window';
  end if;
  execute format('alter role daxenvo_ai_runtime_j122 login valid until %L',w.expires_at);
  grant daxenvo_ai_gateway to daxenvo_ai_runtime_j122 with inherit false, set true;
  update daxenvo_private.j12_window set state='open' where token=id;
end
$fn$;
revoke all on function daxenvo_private.j12_arm(integer), daxenvo_private.j12_open(uuid),
  daxenvo_private.j12_tick(uuid,boolean) from public,anon,authenticated,service_role,
  daxenvo_ai_runtime_j122,daxenvo_ai_gateway,daxenvo_ai_meter;
commit;
