begin;
create role daxenvo_team_manager nologin noinherit nobypassrls;
grant daxenvo_team_manager to current_user;
grant usage on schema public,daxenvo_onboarding,daxenvo_invitations to daxenvo_team_manager;
grant execute on function daxenvo_onboarding.actor_id(),daxenvo_invitations.require_admission() to daxenvo_team_manager;
grant select on daxenvo_invitations.admission_key to daxenvo_team_manager;
grant select(id,email) on daxenvo_onboarding.identities to daxenvo_team_manager;
grant select(id) on public.companies to daxenvo_team_manager;
create policy team_existing_company on public.companies for select to daxenvo_team_manager using (true);
grant select,update(role),delete on public.company_memberships to daxenvo_team_manager;
create policy team_internal_members on public.company_memberships to daxenvo_team_manager using (true) with check (true);
create policy team_identity_read on daxenvo_onboarding.identities for select to daxenvo_team_manager
  using (exists (
    select from public.company_memberships mine
    join public.company_memberships teammate on teammate.company_id=mine.company_id
    where mine.user_id=daxenvo_onboarding.actor_id() and teammate.user_id=identities.id
  ));
grant select(company_id,recipient,state),update(state) on public.team_invitations to daxenvo_team_manager;
create policy team_pending_read on public.team_invitations for select to daxenvo_team_manager using (state='pending' or state='revoked');
create policy team_cancel_pending on public.team_invitations for update to daxenvo_team_manager
  using (state='pending') with check (state='revoked');

-- All owner removals, including an auth-user cascade, must leave a successor.
create function daxenvo_invitations.keep_owner() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if current_setting('transaction_isolation') <> 'read committed' then
    raise serialization_failure;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(old.company_id::text,17));
  if exists(select from public.companies where id=old.company_id)
    and not exists(select from public.company_memberships where company_id=old.company_id and role='owner') then
    raise exception using errcode='PT409',message='LAST_OWNER';
  end if;
  return null;
end $$;
create trigger team_owner_removed after delete on public.company_memberships
  for each row when (old.role='owner') execute function daxenvo_invitations.keep_owner();
create trigger team_owner_demoted after update of role on public.company_memberships
  for each row when (old.role='owner' and new.role<>'owner') execute function daxenvo_invitations.keep_owner();

create function public.team_roster(tenant uuid, after_user uuid default null)
returns table(user_id uuid, email text, role text) language plpgsql stable security definer set search_path='' as $$
begin
  perform daxenvo_invitations.require_admission();
  if not exists(select from public.company_memberships m where m.company_id=tenant and m.user_id=daxenvo_onboarding.actor_id() and m.role='owner') then
    raise insufficient_privilege;
  end if;
  return query select m.user_id,u.email::text,m.role from public.company_memberships m
    join daxenvo_onboarding.identities u on u.id=m.user_id where m.company_id=tenant and (after_user is null or m.user_id>after_user)
    order by m.user_id limit 26;
end $$;

create function public.change_team_access(tenant uuid, target_user uuid, expected_role text, new_role text)
returns void language plpgsql security definer set search_path='' as $$
declare actual text;
begin
  perform daxenvo_invitations.require_admission();
  if current_setting('transaction_isolation') <> 'read committed' then raise serialization_failure; end if;
  perform pg_advisory_xact_lock(hashtextextended(tenant::text,17));
  if not exists(select from public.company_memberships where company_id=tenant and user_id=daxenvo_onboarding.actor_id() and role='owner') then
    raise insufficient_privilege;
  end if;
  select role into actual from public.company_memberships where company_id=tenant and user_id=target_user for update;
  if not found then raise exception using errcode='PT404',message='NOT_FOUND'; end if;
  if actual is distinct from expected_role then raise exception using errcode='PT409',message='ROLE_CHANGED'; end if;
  if new_role is null then
    update public.team_invitations set state='revoked' where company_id=tenant and state='pending'
      and recipient=(select lower(email) from daxenvo_onboarding.identities where id=target_user);
    delete from public.company_memberships where company_id=tenant and user_id=target_user;
  elsif new_role in ('owner','admin','member') then
    update public.company_memberships set role=new_role where company_id=tenant and user_id=target_user;
  else
    raise invalid_parameter_value;
  end if;
end $$;

-- Use the same lock order when an invitation races a revocation.
grant daxenvo_inviter to current_user;
create or replace function public.manage_team_invitation(tenant uuid, recipient_email text, token_digest text, revoke_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform daxenvo_invitations.require_admission();
  perform pg_advisory_xact_lock(hashtextextended(tenant::text,17));
  return daxenvo_invitations.manage_team_invitation(tenant,recipient_email,token_digest,revoke_id);
end $$;
revoke daxenvo_inviter from current_user;

revoke all on function public.team_roster(uuid,uuid),public.change_team_access(uuid,uuid,text,text),
  daxenvo_invitations.keep_owner() from public,anon,authenticated,service_role;
grant execute on function public.team_roster(uuid,uuid),public.change_team_access(uuid,uuid,text,text) to authenticated;
grant create on schema public,daxenvo_invitations to daxenvo_team_manager;
alter function public.team_roster(uuid,uuid) owner to daxenvo_team_manager;
alter function public.change_team_access(uuid,uuid,text,text) owner to daxenvo_team_manager;
alter function daxenvo_invitations.keep_owner() owner to daxenvo_team_manager;
revoke create on schema public,daxenvo_invitations from daxenvo_team_manager;
revoke daxenvo_team_manager from current_user;
commit;
