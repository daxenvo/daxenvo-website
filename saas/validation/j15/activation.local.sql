-- Isolated development fixture only. Never installed by remote migrations.
begin;
create table public.local_activation(
  company_id uuid primary key references public.companies on delete cascade,
  request_id uuid not null unique default gen_random_uuid(),
  setup_revision int not null,
  bindings jsonb not null
);
alter table public.local_activation enable row level security;
revoke all on public.local_activation from public,anon,authenticated,service_role;
grant select,insert(company_id,setup_revision,bindings) on public.local_activation to authenticated;
create policy activation_owner on public.local_activation to authenticated
  using (exists(select from public.company_memberships m where m.company_id=local_activation.company_id
    and m.user_id=auth.uid() and m.role='owner'));

create function daxenvo_onboarding.seed_local_request() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  profile public.company_setup;
  person uuid := pg_catalog.gen_random_uuid();
  actual jsonb;
begin
  -- A one-process local test capability, not an API credential or privileged role.
  if encode(sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-local-activation','UTF8')),'hex') is distinct from '__LOCAL_DIGEST__' then
    raise insufficient_privilege;
  end if;
  select * into profile from public.company_setup where company_id=new.company_id
    and revision=new.setup_revision and timezone is not null for share;
  if not found then raise exception using errcode='PT409',message='CONFIG_CHANGED'; end if;
  select jsonb_object_agg(service,revision) into actual from (
    select service,revision from public.setup_services where company_id=new.company_id
      and selection<>'off' order by service for share
  ) locked;
  if actual is distinct from new.bindings or not (actual ?& array['calendar','intake','reply']) then
    raise exception using errcode='PT409',message='CONFIG_CHANGED';
  end if;
  insert into public.prospects(id,company_id,name,sector,city)
    values(person,new.company_id,'Prospect fictif · Découverte',profile.sector,profile.city);
  insert into public.quote_requests(id,company_id,prospect_id,title,description,city,project_type)
    values(new.request_id,new.company_id,person,'Demande fictive · Découverte',
    'Exemple local pour découvrir le suivi des devis. Aucun contact réel.',profile.city,left(profile.services,200));
  return new;
end $$;
revoke all on function daxenvo_onboarding.seed_local_request() from public,anon,authenticated,service_role;
create trigger seed_local after insert on public.local_activation
  for each row execute function daxenvo_onboarding.seed_local_request();
commit;
