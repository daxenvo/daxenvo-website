-- Dedicated counter store. No credentials, role memberships or API grants to clients.
begin;
create role daxenvo_rate_meter nologin noinherit nobypassrls;
create role daxenvo_rate_runtime nologin noinherit nobypassrls;
create schema daxenvo_rate;
revoke all on schema daxenvo_rate from public;
create table daxenvo_rate.policy (
  operation text primary key,
  individual integer not null check (individual > 0),
  aggregate_limit integer not null check (aggregate_limit > 0)
);
insert into daxenvo_rate.policy values
  ('edge',240,6000), ('login',10,120), ('account',8,120),
  ('read',120,600), ('write',30,150), ('qualification',10,40),
  ('ai',4,12), ('automation',15,60), ('booking',10,40), ('rest_write',30,1500);
create table daxenvo_rate.counter (
  minute bigint not null, operation text not null, scope text not null,
  subject text not null, hits integer not null,
  primary key (minute,operation,scope,subject)
);
alter table daxenvo_rate.policy enable row level security;
alter table daxenvo_rate.counter enable row level security;
grant usage on schema daxenvo_rate to daxenvo_rate_meter,daxenvo_rate_runtime;
grant select on daxenvo_rate.policy to daxenvo_rate_meter;
grant select,insert,update,delete on daxenvo_rate.counter to daxenvo_rate_meter;
create policy read_policy on daxenvo_rate.policy for select to daxenvo_rate_meter using (true);
create policy meter on daxenvo_rate.counter to daxenvo_rate_meter using (true) with check (true);

-- Admission commits independently, before an HTTP request reaches its handler.
-- Raise inside a subtransaction so a rejected individual never spends aggregate capacity.
create function daxenvo_rate.admit(op text, individual_key text, aggregate_key text)
returns integer language plpgsql security definer set search_path='' set lock_timeout='1s' as $$
declare
  m bigint := floor(extract(epoch from clock_timestamp())/60);
  limits daxenvo_rate.policy;
begin
  select * into strict limits from daxenvo_rate.policy where operation=op;
  if individual_key is null or length(individual_key) not between 1 and 64 or
     aggregate_key is null or length(aggregate_key) not between 1 and 64 then
    raise invalid_parameter_value;
  end if;
  -- The primary key starts with minute. Bounded pruning also works after a long idle period.
  delete from daxenvo_rate.counter where ctid in (
    select ctid from daxenvo_rate.counter where minute < m-1 limit 16 for update skip locked
  );
  begin
    insert into daxenvo_rate.counter as c values(m,op,'aggregate',aggregate_key,1)
      on conflict (minute,operation,scope,subject) do update set hits=c.hits+1
      where c.hits<limits.aggregate_limit;
    if not found then raise exception using errcode='DX429'; end if;
    insert into daxenvo_rate.counter as c values(m,op,'individual',individual_key,1)
      on conflict (minute,operation,scope,subject) do update set hits=c.hits+1
      where c.hits<limits.individual;
    if not found then raise exception using errcode='DX429'; end if;
  exception when sqlstate 'DX429' then
    return greatest(1,ceil((m+1)*60-extract(epoch from clock_timestamp()))::integer);
  end;
  return 0;
end $$;
grant daxenvo_rate_meter to current_user;
grant create on schema daxenvo_rate to daxenvo_rate_meter;
alter function daxenvo_rate.admit(text,text,text) owner to daxenvo_rate_meter;
-- Optional PostgREST db-pre-request hook; installation does not replace an existing hook.
-- Read-only transactions cannot persist counters. Rejected/failed mutations roll back.
create function daxenvo_rate.check_rest() returns void language plpgsql security definer
set search_path='' as $$
declare
  claims jsonb := nullif(current_setting('request.jwt.claims',true),'')::jsonb;
  delay integer;
begin
  if current_setting('transaction_read_only')='on' or claims->>'role' is distinct from 'authenticated' then return; end if;
  delay := daxenvo_rate.admit('rest_write',((claims->>'sub')::uuid)::text,((claims->>'sub')::uuid)::text);
  if delay>0 then
    raise sqlstate 'PGRST' using message='{"code":"RATE_LIMITED","message":"RATE_LIMITED","details":null,"hint":null}',
      detail=json_build_object('status',429,'headers',json_build_object('Retry-After',delay::text,'Cache-Control','private, no-store'))::text;
  end if;
end $$;
alter function daxenvo_rate.check_rest() owner to daxenvo_rate_meter;
revoke all on function daxenvo_rate.check_rest() from public,anon,authenticated,service_role;
grant usage on schema daxenvo_rate to anon,authenticated,service_role;
grant execute on function daxenvo_rate.check_rest() to anon,authenticated,service_role;
revoke create on schema daxenvo_rate from daxenvo_rate_meter;
revoke all on all tables in schema daxenvo_rate from public,anon,authenticated,service_role,daxenvo_rate_runtime;
revoke all on function daxenvo_rate.admit(text,text,text) from public,anon,authenticated,service_role;
grant execute on function daxenvo_rate.admit(text,text,text) to daxenvo_rate_runtime;
-- Keep ownership rights until the final function ACL has been applied.
revoke daxenvo_rate_meter from current_user;

-- Errors, rather than ASSERT (which can be disabled), abort the entire migration.
do $verify$
declare
  meter oid := 'daxenvo_rate_meter'::regrole;
  runtime oid := 'daxenvo_rate_runtime'::regrole;
  installer oid := current_user::regrole;
  clients oid[] := array['anon'::regrole,'authenticated'::regrole,'service_role'::regrole]::oid[];
  admit_fn oid := 'daxenvo_rate.admit(text,text,text)'::regprocedure;
  hook_fn oid := 'daxenvo_rate.check_rest()'::regprocedure;
  subject oid;
  tbl oid;
begin
  -- PG17 gives the non-superuser creator an administrative-only grant from the
  -- bootstrap superuser. It must not confer INHERIT or SET ROLE.
  if exists (select from pg_roles where oid in (meter,runtime) and
      (rolcanlogin or rolinherit or rolbypassrls or rolsuper or rolcreaterole or rolcreatedb or rolreplication))
    or exists (select from pg_auth_members m where m.member in (meter,runtime)
      or (m.roleid in (meter,runtime) and not (
        m.member=installer and m.admin_option and not m.inherit_option and not m.set_option
        and exists (select from pg_roles g where g.oid=m.grantor and g.rolsuper)))) then
    raise exception '012: unsafe role attributes or membership';
  end if;

  if (select nspowner<>installer from pg_namespace where oid='daxenvo_rate'::regnamespace)
    or exists (select from pg_proc where oid in (admit_fn,hook_fn)
      and (proowner<>meter or not prosecdef or not coalesce(proconfig @> array['search_path=""'],false))) then
    raise exception '012: unexpected owner or function security context';
  end if;

  -- Check grantees themselves, including PUBLIC (OID zero), before checking inherited rights.
  if exists (select from pg_proc p, lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where p.oid in (admit_fn,hook_fn) and a.grantee<>meter and
      (a.is_grantable or case when p.oid=admit_fn then a.grantee<>runtime
                            else a.grantee<>all(clients) end)) then
    raise exception '012: unexpected function ACL';
  end if;
  if exists (select from pg_roles r where not r.rolsuper and
    (has_function_privilege(r.oid,admit_fn,'EXECUTE') <> (r.oid in (meter,runtime))
    or has_function_privilege(r.oid,hook_fn,'EXECUTE') <>
       (r.oid=meter or exists (select from unnest(clients) c where pg_has_role(r.oid,c,'USAGE'))))) then
    raise exception '012: incorrect effective EXECUTE';
  end if;

  foreach subject in array clients || array[runtime,meter] loop
    if not has_schema_privilege(subject,'daxenvo_rate','USAGE') or
       has_schema_privilege(subject,'daxenvo_rate','CREATE') then
      raise exception '012: incorrect effective schema privilege';
    end if;
  end loop;
  foreach tbl in array array['daxenvo_rate.counter'::regclass,'daxenvo_rate.policy'::regclass] loop
    if (select relowner<>installer or not relrowsecurity from pg_class where oid=tbl) then
      raise exception '012: incorrect table owner or RLS';
    end if;
    -- Also inspect roles these clients can assume explicitly through SET ROLE.
    for subject in select r.oid from pg_roles r where exists (
      select from unnest(clients || array[runtime]) client where pg_has_role(client,r.oid,'SET')
    ) loop
      if has_table_privilege(subject,tbl,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
        or has_any_column_privilege(subject,tbl,'SELECT,INSERT,UPDATE,REFERENCES') then
        raise exception '012: client or runtime has table access';
      end if;
    end loop;
  end loop;
end
$verify$;
commit;
