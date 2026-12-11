begin;
grant daxenvo_inviter to current_user;
create schema daxenvo_invitations;
revoke all on schema daxenvo_invitations from public, anon, authenticated, service_role;
grant usage, create on schema daxenvo_invitations to daxenvo_inviter;

-- Only the isolated fixture provisions this digest. An empty table disables the RPCs.
create table daxenvo_invitations.admission_key (
  singleton boolean primary key default true check (singleton),
  digest bytea not null check (octet_length(digest) = 32)
);
revoke all on daxenvo_invitations.admission_key from public, anon, authenticated, service_role;
grant select on daxenvo_invitations.admission_key to daxenvo_inviter;
create function daxenvo_invitations.require_admission() returns void
language plpgsql security invoker set search_path='' as $$
declare
  proof text := current_setting('request.headers',true)::jsonb->>'x-invitation-admission';
begin
  if proof is null or length(proof) <> 64 or not exists (
    select from daxenvo_invitations.admission_key where digest = sha256(convert_to(proof,'UTF8'))
  ) then
    raise insufficient_privilege;
  end if;
end $$;
revoke all on function daxenvo_invitations.require_admission() from public, anon, authenticated, service_role;
grant execute on function daxenvo_invitations.require_admission() to daxenvo_inviter;

alter function public.manage_team_invitation(uuid,text,text,uuid) set schema daxenvo_invitations;
alter function public.accept_team_invitation(text) set schema daxenvo_invitations;
revoke execute on function daxenvo_invitations.manage_team_invitation(uuid,text,text,uuid),
  daxenvo_invitations.accept_team_invitation(text) from authenticated;

create function public.manage_team_invitation(tenant uuid, recipient_email text, token_digest text, revoke_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform daxenvo_invitations.require_admission();
  return daxenvo_invitations.manage_team_invitation(tenant,recipient_email,token_digest,revoke_id);
end $$;

create function public.accept_team_invitation(invitation_code text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform daxenvo_invitations.require_admission();
  return daxenvo_invitations.accept_team_invitation(invitation_code);
end $$;

revoke all on function public.manage_team_invitation(uuid,text,text,uuid),public.accept_team_invitation(text)
  from public,anon,authenticated,service_role;
grant execute on function public.manage_team_invitation(uuid,text,text,uuid),public.accept_team_invitation(text) to authenticated;
grant create on schema public to daxenvo_inviter;
alter function public.manage_team_invitation(uuid,text,text,uuid) owner to daxenvo_inviter;
alter function public.accept_team_invitation(text) owner to daxenvo_inviter;
revoke create on schema public, daxenvo_invitations from daxenvo_inviter;
revoke daxenvo_inviter from current_user;
commit;
