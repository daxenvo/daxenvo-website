begin;
create table public.company_setup (
  company_id uuid primary key references public.companies(id) on delete cascade,
  revision integer not null check (revision > 0),
  city text not null check (char_length(btrim(city)) between 2 and 100 and city !~ '[[:cntrl:]]'),
  sector text check (char_length(btrim(sector)) between 2 and 100 and sector !~ '[[:cntrl:]]'),
  services text check (char_length(btrim(services)) between 2 and 500 and services !~ '[[:cntrl:]]'),
  minimum_budget integer check (minimum_budget between 0 and 1000000000),
  urgent_days integer check (urgent_days between 1 and 365),
  timezone text,
  weekdays integer[] check (array_ndims(weekdays)=1 and cardinality(weekdays) between 1 and 7
    and weekdays <@ array[1,2,3,4,5,6,7]),
  opens text check (opens ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  closes text check (closes ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and closes > opens),
  check ((sector is null) = (services is null)),
  check ((minimum_budget is null) = (urgent_days is null) and (urgent_days is null or sector is not null)),
  check (num_nonnulls(timezone,weekdays,opens,closes) in (0,4) and (timezone is null or urgent_days is not null))
);
alter table public.company_setup enable row level security;
revoke all on public.company_setup from public,anon,authenticated,service_role;
grant select,insert,update(revision,city,sector,services,minimum_budget,urgent_days,timezone,weekdays,opens,closes)
  on public.company_setup to authenticated;
create policy setup_owner on public.company_setup for all to authenticated
  using (exists (select from public.company_memberships m where m.company_id=company_setup.company_id
    and m.user_id=(select auth.uid()) and m.role='owner'));

create function daxenvo_onboarding.validate_setup() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.revision <> (case when tg_op='INSERT' then 1 else old.revision+1 end) then
    raise exception using errcode='PT409',message='STALE_SETUP';
  end if;
  if new.timezone is not null and (
    (new.timezone <> 'UTC' and position('/' in new.timezone)=0)
    or not exists(select from pg_catalog.pg_timezone_names where name=new.timezone)
    or cardinality(new.weekdays) <> (select count(distinct d) from unnest(new.weekdays) d)
  ) then
    raise exception using errcode='22023',message='INVALID_SCHEDULE';
  end if;
  return new;
end $$;
revoke all on function daxenvo_onboarding.validate_setup() from public,anon,authenticated,service_role;
create trigger validate_setup before insert or update on public.company_setup
  for each row execute function daxenvo_onboarding.validate_setup();
commit;
