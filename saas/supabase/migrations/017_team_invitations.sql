begin;
create role daxenvo_inviter nologin noinherit nobypassrls;
grant daxenvo_inviter to current_user;
grant usage on schema public,daxenvo_onboarding to daxenvo_inviter;
grant execute on function daxenvo_onboarding.actor_id() to daxenvo_inviter;
grant select(id,email,verified) on daxenvo_onboarding.identities to daxenvo_inviter;
create policy invitation_self on daxenvo_onboarding.identities for select to daxenvo_inviter
  using (id=daxenvo_onboarding.actor_id() and verified);
grant select,update(role),insert(company_id,user_id,role) on public.company_memberships to daxenvo_inviter;
create policy invite_read_self on public.company_memberships for select to daxenvo_inviter
  using(user_id=(select daxenvo_onboarding.actor_id()));
-- Row-lock privilege only. No membership update can pass WITH CHECK.
create policy invite_lock_owner on public.company_memberships for update to daxenvo_inviter
  using(user_id=daxenvo_onboarding.actor_id() and role='owner') with check(false);
create policy invite_join_self on public.company_memberships for insert to daxenvo_inviter
  with check(user_id=(select daxenvo_onboarding.actor_id()) and role='member');

create table public.team_invitations(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  recipient text not null check(length(recipient) between 3 and 254 and recipient=lower(btrim(recipient))
    and recipient ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  digest bytea not null unique check(octet_length(digest)=32),
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp()+interval '24 hours',
  state text not null default 'pending' check(state in ('pending','accepted','revoked','expired'))
);
create unique index team_invites_pending on public.team_invitations(company_id,recipient) where state='pending';
create index team_invites_recent on public.team_invitations(company_id,issued_at desc);
alter table public.team_invitations enable row level security;
revoke all on public.team_invitations from public,anon,authenticated,service_role;
grant select(id,company_id,recipient,issued_at,expires_at,state) on public.team_invitations to authenticated;
create policy invite_owner_list on public.team_invitations for select to authenticated using (
  exists(select from public.company_memberships m where m.company_id=team_invitations.company_id
  and m.user_id=auth.uid() and m.role='owner'));
grant select,insert,update(state) on public.team_invitations to daxenvo_inviter;
create policy invite_internal on public.team_invitations to daxenvo_inviter using(true) with check(true);

create function public.manage_team_invitation(tenant uuid, recipient_email text, token_digest text, revoke_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare invitation uuid;
begin
  perform 1 from public.company_memberships where user_id=daxenvo_onboarding.actor_id() and company_id=tenant and role='owner' for share;
  if not found then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(tenant::text,17));
  if revoke_id is not null then
    update public.team_invitations set state='revoked' where id=revoke_id and company_id=tenant and state='pending'
      returning id into invitation;
    if not found then raise exception using errcode='PT404',message='UNAVAILABLE_INVITATION'; end if;
  else
    if token_digest is null or token_digest !~ '^[0-9a-f]{64}$' then raise invalid_parameter_value; end if;
    if (select count(*) from public.team_invitations where company_id=tenant and issued_at>clock_timestamp()-interval '1 hour')>=20 then
      raise exception using errcode='PT429',message='INVITATION_LIMIT';
    end if;
    update public.team_invitations set state='expired' where company_id=tenant and recipient=recipient_email
      and state='pending' and expires_at<=clock_timestamp();
    insert into public.team_invitations(company_id,recipient,digest) values(tenant,recipient_email,decode(token_digest,'hex'))
      returning id into invitation;
  end if;
  return invitation;
end $$;

create function public.accept_team_invitation(invitation_code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := daxenvo_onboarding.actor_id();
  email_address text;
  invitation public.team_invitations;
begin
  select lower(email) into email_address from daxenvo_onboarding.identities where id=actor and verified;
  if email_address is null then raise insufficient_privilege; end if;
  if length(invitation_code)=64 and invitation_code ~ '^[0-9a-f]+$' then
    select * into invitation from public.team_invitations where digest=sha256(convert_to(invitation_code,'UTF8'))
      and recipient=email_address and state='pending' for update;
  end if;
  if invitation.id is null or invitation.expires_at<=clock_timestamp() then
    raise exception using errcode='PT404',message='UNAVAILABLE_INVITATION';
  end if;
  insert into public.company_memberships(company_id,user_id,role) values(invitation.company_id,actor,'member')
    on conflict(company_id,user_id) do nothing;
  update public.team_invitations set state='accepted' where id=invitation.id;
  return invitation.company_id;
end $$;

revoke all on function public.manage_team_invitation(uuid,text,text,uuid),public.accept_team_invitation(text)
  from public,anon,authenticated,service_role;
grant execute on function public.manage_team_invitation(uuid,text,text,uuid),public.accept_team_invitation(text) to authenticated;
grant create on schema public to daxenvo_inviter;
alter function public.manage_team_invitation(uuid,text,text,uuid) owner to daxenvo_inviter;
alter function public.accept_team_invitation(text) owner to daxenvo_inviter;
revoke create on schema public from daxenvo_inviter;
revoke daxenvo_inviter from current_user;
commit;
