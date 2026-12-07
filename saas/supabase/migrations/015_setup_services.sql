begin;
-- Selections only. Never store credentials or assert a real provider connection.
create table public.setup_services (
  company_id uuid not null references public.companies(id) on delete cascade,
  service text not null check(service in ('calendar','intake','reply')),
  selection text not null,
  revision uuid not null default gen_random_uuid(),
  primary key (company_id,service),
  check(selection='off' or
    (service='calendar' and selection in ('calendly_30','calendly_60')) or
    (service='intake' and selection='quote_form') or
    (service='reply' and selection='email'))
);
alter table public.setup_services enable row level security;
revoke all on public.setup_services from public,anon,authenticated,service_role;
grant select,insert(company_id,service,selection),update(selection) on public.setup_services to authenticated;
create policy service_owner on public.setup_services for all to authenticated
  using (exists(select from public.company_memberships m where m.company_id=setup_services.company_id
    and m.user_id=(select auth.uid()) and m.role='owner'));
create function daxenvo_onboarding.service_revision() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  new.revision := pg_catalog.gen_random_uuid();
  return new;
end $$;
revoke all on function daxenvo_onboarding.service_revision() from public,anon,authenticated,service_role;
create trigger service_revision before update on public.setup_services
  for each row execute function daxenvo_onboarding.service_revision();
commit;
