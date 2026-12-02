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
revoke daxenvo_rate_meter from current_user;
revoke all on all tables in schema daxenvo_rate from public,anon,authenticated,service_role,daxenvo_rate_runtime;
revoke all on function daxenvo_rate.admit(text,text,text) from public,anon,authenticated,service_role;
grant execute on function daxenvo_rate.admit(text,text,text) to daxenvo_rate_runtime;
commit;
