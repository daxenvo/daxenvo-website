begin;
create role daxenvo_onboard nologin noinherit nobypassrls;
grant daxenvo_onboard to current_user;
create schema daxenvo_onboarding;
revoke all on schema daxenvo_onboarding from public,anon,authenticated,service_role;
grant usage on schema daxenvo_onboarding,public,auth to daxenvo_onboard;
grant execute on function auth.uid() to daxenvo_onboard;
grant select(id,email,email_confirmed_at,is_anonymous,deleted_at) on auth.users to daxenvo_onboard;

-- One bootstrap per identity, even if an operator later removes the membership.
create table daxenvo_onboarding.receipt(
  actor uuid primary key references auth.users(id) on delete cascade,
  company uuid not null unique
);
alter table daxenvo_onboarding.receipt enable row level security;
revoke all on daxenvo_onboarding.receipt from public,anon,authenticated,service_role;
grant select,insert on daxenvo_onboarding.receipt to daxenvo_onboard;
create policy own_receipt on daxenvo_onboarding.receipt to daxenvo_onboard
  using(actor=auth.uid()) with check(actor=auth.uid());
grant insert(id,name) on public.companies to daxenvo_onboard;
grant select,insert(company_id,user_id,role) on public.company_memberships to daxenvo_onboard;
create policy bootstrap_read on public.company_memberships for select to daxenvo_onboard using(user_id=auth.uid());
create policy bootstrap_company on public.companies for insert to daxenvo_onboard
  with check(exists(select from daxenvo_onboarding.receipt r where r.company=id and r.actor=auth.uid()));
create policy bootstrap_owner on public.company_memberships for insert to daxenvo_onboard
  with check(user_id=auth.uid() and role='owner' and exists(
    select from daxenvo_onboarding.receipt r where r.company=company_id and r.actor=user_id));

create function public.create_first_company(company_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := auth.uid();
  target uuid;
  label text := btrim(company_name);
begin
  if who is null or not exists(select from auth.users u where u.id=who
      and u.email_confirmed_at is not null and nullif(u.email,'') is not null
      and u.is_anonymous is false and u.deleted_at is null) then
    raise insufficient_privilege using message='VERIFICATION_REQUIRED';
  end if;
  if label is null or char_length(label) not between 2 and 160
      or label ~ '[[:cntrl:]]' or label !~ '[^[:space:]]' then
    raise exception using errcode='22023',message='INVALID_NAME';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(who::text,15));
  select r.company into target from daxenvo_onboarding.receipt r
    join public.company_memberships m on m.company_id=r.company and m.user_id=r.actor
    where r.actor=who and m.role='owner';
  if found then return target; end if;
  if exists(select from public.company_memberships where user_id=who)
    or exists(select from daxenvo_onboarding.receipt where actor=who) then
    raise insufficient_privilege using message='ALREADY_ASSOCIATED';
  end if;
  target := pg_catalog.gen_random_uuid();
  insert into daxenvo_onboarding.receipt values(who,target);
  insert into public.companies(id,name) values(target,label);
  insert into public.company_memberships(company_id,user_id,role) values(target,who,'owner');
  return target;
end $$;
revoke all on function public.create_first_company(text) from public,anon,authenticated,service_role;
grant execute on function public.create_first_company(text) to authenticated;
grant create on schema public to daxenvo_onboard;
alter function public.create_first_company(text) owner to daxenvo_onboard;
revoke create on schema public from daxenvo_onboard;
revoke daxenvo_onboard from current_user;
commit;
