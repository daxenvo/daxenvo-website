begin;
create role daxenvo_onboard nologin noinherit nobypassrls;
grant daxenvo_onboard to current_user;
create schema daxenvo_onboarding;
revoke all on schema daxenvo_onboarding from public,anon,authenticated,service_role;
grant usage on schema daxenvo_onboarding,public to daxenvo_onboard;

-- As in 003b, trust only the subject installed by PostgREST after JWT verification.
create function daxenvo_onboarding.actor_id() returns uuid
language sql stable security invoker set search_path='' as $$
  select nullif(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid
$$;
revoke all on function daxenvo_onboarding.actor_id() from public,anon,authenticated,service_role;
grant execute on function daxenvo_onboarding.actor_id() to daxenvo_onboard;

-- Only the installer reads existing Auth rows. Fail closed on a filtered backfill.
do $$
begin
  if row_security_active('auth.users'::regclass) then
    raise insufficient_privilege using message='AUTH_BACKFILL_REQUIRES_FULL_VISIBILITY';
  end if;
end $$;

create table daxenvo_onboarding.identities (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  verified boolean not null
);
alter table daxenvo_onboarding.identities enable row level security;
revoke all on daxenvo_onboarding.identities from public,anon,authenticated,service_role;
grant select(id,verified) on daxenvo_onboarding.identities to daxenvo_onboard;
create policy bootstrap_self on daxenvo_onboarding.identities for select to daxenvo_onboard
  using (id=daxenvo_onboarding.actor_id());

-- The trigger owner cannot connect, read Auth, read email addresses or change IDs.
create role daxenvo_identity_sync nologin noinherit nobypassrls;
grant daxenvo_identity_sync to current_user;
grant usage,create on schema daxenvo_onboarding to daxenvo_identity_sync;
grant select(id),insert(id,email,verified),update(email,verified)
  on daxenvo_onboarding.identities to daxenvo_identity_sync;
create policy identity_sync on daxenvo_onboarding.identities to daxenvo_identity_sync
  using (true) with check (true);

create function daxenvo_onboarding.sync_identity() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  address text := case when new.deleted_at is null then new.email end;
  confirmed boolean := new.email_confirmed_at is not null and nullif(address,'') is not null
    and new.is_anonymous is false;
begin
  if tg_op='INSERT' then
    insert into daxenvo_onboarding.identities(id,email,verified) values(new.id,address,confirmed);
  else
    update daxenvo_onboarding.identities set email=address, verified=confirmed where id=new.id;
    if not found then raise exception 'IDENTITY_MISSING'; end if;
  end if;
  return new;
end $$;
revoke all on function daxenvo_onboarding.sync_identity() from public,anon,authenticated,service_role;
-- Install before backfill in one transaction so concurrent changes cannot be missed.
create trigger daxenvo_identity_sync after insert or update of email,email_confirmed_at,is_anonymous,deleted_at
  on auth.users for each row execute function daxenvo_onboarding.sync_identity();
alter function daxenvo_onboarding.sync_identity() owner to daxenvo_identity_sync;
revoke create on schema daxenvo_onboarding from daxenvo_identity_sync;
revoke daxenvo_identity_sync from current_user;

insert into daxenvo_onboarding.identities(id,email,verified)
  select id,case when deleted_at is null then email end,
    email_confirmed_at is not null and nullif(email,'') is not null
    and is_anonymous is false and deleted_at is null
  from auth.users;

-- One bootstrap per identity, even if an operator later removes the membership.
create table daxenvo_onboarding.receipt(
  actor uuid primary key references auth.users(id) on delete cascade,
  company uuid not null unique
);
alter table daxenvo_onboarding.receipt enable row level security;
revoke all on daxenvo_onboarding.receipt from public,anon,authenticated,service_role;
grant select,insert on daxenvo_onboarding.receipt to daxenvo_onboard;
create policy own_receipt on daxenvo_onboarding.receipt to daxenvo_onboard
  using(actor=daxenvo_onboarding.actor_id()) with check(actor=daxenvo_onboarding.actor_id());
grant insert(id,name) on public.companies to daxenvo_onboard;
grant select,insert(company_id,user_id,role) on public.company_memberships to daxenvo_onboard;
create policy bootstrap_read on public.company_memberships for select to daxenvo_onboard using(user_id=daxenvo_onboarding.actor_id());
create policy bootstrap_company on public.companies for insert to daxenvo_onboard
  with check(exists(select from daxenvo_onboarding.receipt r where r.company=id and r.actor=daxenvo_onboarding.actor_id()));
create policy bootstrap_owner on public.company_memberships for insert to daxenvo_onboard
  with check(user_id=daxenvo_onboarding.actor_id() and role='owner' and exists(
    select from daxenvo_onboarding.receipt r where r.company=company_id and r.actor=user_id));

create function public.create_first_company(company_name text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  who uuid := daxenvo_onboarding.actor_id();
  target uuid;
  label text := btrim(company_name);
begin
  if who is null or not exists(select from daxenvo_onboarding.identities where id=who and verified) then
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
