-- Local sandbox only. Preserve the original projection and its membership checks.
begin;
do $$
begin
  if not (select rolsuper from pg_roles where rolname=current_user) and (pg_has_role(current_user,'daxenvo_dashboard_reader','SET') or pg_has_role(current_user,'daxenvo_dashboard_reader','USAGE')) then
    raise exception 'unexpected prior reader membership';
  end if;
end $$;
grant daxenvo_dashboard_reader to current_user with inherit true, set true;
grant create on schema public,daxenvo_private to daxenvo_dashboard_reader;
alter function daxenvo_private.client_dashboard(uuid,text,text,text,text,uuid) rename to original_dashboard;
revoke execute on function daxenvo_private.original_dashboard(uuid,text,text,text,text,uuid) from public, authenticated, anon, service_role;
create function daxenvo_private.client_dashboard(tenant uuid,panel text,term text,facet text,cursor_key text,related uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if panel='activite' then raise insufficient_privilege; end if;
  return daxenvo_private.original_dashboard(tenant,panel,term,facet,cursor_key,related);
end $$;
alter function daxenvo_private.client_dashboard(uuid,text,text,text,text,uuid) owner to daxenvo_dashboard_reader;
revoke all on function daxenvo_private.client_dashboard(uuid,text,text,text,text,uuid) from public,anon,service_role;
grant execute on function daxenvo_private.client_dashboard(uuid,text,text,text,text,uuid) to authenticated;

-- Only the verifier can read key material. No signing oracle.
create role proof_verifier nologin noinherit nobypassrls;
grant proof_verifier to current_user with inherit true, set true;
grant usage,create on schema daxenvo_private to proof_verifier;
-- extensions is managed on hosted PostgreSQL. Require existing usage.
do $$
begin
  if not has_schema_privilege('proof_verifier','extensions','USAGE') or
     not has_function_privilege('proof_verifier','extensions.hmac(bytea,bytea,text)','EXECUTE')
    then raise exception 'missing pgcrypto access'; end if;
end $$;
create table daxenvo_private.proof_key(
  kid integer primary key check(kid>0),
  secret bytea not null check(octet_length(secret)=32),
  valid_until timestamptz not null,
  revoked boolean not null default false
);
create table daxenvo_private.used_proof(nonce uuid primary key, expires bigint not null);
create index proof_expiry on daxenvo_private.used_proof(expires,nonce);
alter table daxenvo_private.proof_key enable row level security;
alter table daxenvo_private.used_proof enable row level security;
revoke all on daxenvo_private.proof_key,daxenvo_private.used_proof from public,authenticated,anon,daxenvo_dashboard_reader;
-- FOR SHARE needs UPDATE privilege. RLS rejects any actual replacement.
grant select,update(revoked) on daxenvo_private.proof_key to proof_verifier;
grant select,insert,delete,update(expires) on daxenvo_private.used_proof to proof_verifier;
create policy lock_key on daxenvo_private.proof_key for update to proof_verifier
  using(true) with check(false);
create policy read_key on daxenvo_private.proof_key for select to proof_verifier using(true);
create policy consume on daxenvo_private.used_proof for all to proof_verifier using(true) with check(true);

create function daxenvo_private.consume_activity(tenant uuid,kid integer,expires bigint,nonce uuid,mac text)
returns void language plpgsql volatile security definer set search_path='' set lock_timeout='2s' as $$
declare
  actor uuid := (current_setting('request.jwt.claims',true)::jsonb->>'sub')::uuid;
  ts bigint := floor(extract(epoch from clock_timestamp()));
  expected bytea;
  deadline timestamptz;
begin
  if actor is null or tenant is null or nonce is null or expires is null or kid is null
    or expires<=ts or expires>ts+15 or mac is null or mac !~ '^[0-9a-f]{64}$'
    then raise insufficient_privilege; end if;
  select extensions.hmac(convert_to(concat_ws('|','activity-v2',actor,tenant,k.kid,expires,nonce),'UTF8'),
    k.secret,'sha256'), k.valid_until into expected,deadline
    from daxenvo_private.proof_key k where k.kid=$2 and not k.revoked for share;
  if expected is null or deadline<=clock_timestamp() or sha256(expected)<>sha256(decode(mac,'hex'))
    then raise insufficient_privilege; end if;

  delete from daxenvo_private.used_proof u where u.nonce in (
    select p.nonce from daxenvo_private.used_proof p where p.expires<=ts
    order by p.expires,p.nonce limit 16 for update skip locked
  );
  insert into daxenvo_private.used_proof values(nonce,expires) on conflict do nothing;
  if not found or expires<=extract(epoch from clock_timestamp()) or deadline<=clock_timestamp()
    then raise insufficient_privilege; end if;
end $$;
alter function daxenvo_private.consume_activity(uuid,integer,bigint,uuid,text) owner to proof_verifier;
revoke all on function daxenvo_private.consume_activity(uuid,integer,bigint,uuid,text) from public,anon,authenticated,service_role;
grant execute on function daxenvo_private.consume_activity(uuid,integer,bigint,uuid,text) to daxenvo_dashboard_reader;

-- Projection fixed: no client-supplied filters, cursor, panel or object id.
create function public.signed_activity(tenant uuid,kid integer,expires bigint,nonce uuid,mac text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
begin
  perform daxenvo_private.consume_activity(tenant,kid,expires,nonce,mac);
  return daxenvo_private.original_dashboard(tenant,'activite','','','',null);
end $$;
alter function public.signed_activity(uuid,integer,bigint,uuid,text) owner to daxenvo_dashboard_reader;
revoke all on function public.signed_activity(uuid,integer,bigint,uuid,text) from public,anon,service_role;
grant execute on function public.signed_activity(uuid,integer,bigint,uuid,text) to authenticated;

-- Local pre-request simulation only. Never register this function.
-- The reserved route must have exactly one target, with no overload in any exposed schema.
create function daxenvo_rate.prototype_pre_request() returns void language plpgsql
security invoker set search_path='' as $$
begin
  if current_user='authenticated'
    and current_setting('request.method',true)='POST'
    and current_setting('request.path',true)='/rpc/signed_activity'
    and coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'content-profile','public')='public'
    and (select count(*)=1 and bool_and(p.oid='public.signed_activity(uuid,integer,bigint,uuid,text)'::regprocedure
         and p.proowner='daxenvo_dashboard_reader'::regrole and p.prosecdef)
         from pg_catalog.pg_proc p where p.proname='signed_activity') then
    return; -- Only a proof issued after Next read admission can succeed.
  end if;
  perform daxenvo_rate.check_rest();
end $$;
revoke all on function daxenvo_rate.prototype_pre_request() from public;
grant execute on function daxenvo_rate.prototype_pre_request() to authenticated;
revoke create on schema public,daxenvo_private from daxenvo_dashboard_reader;
revoke create on schema daxenvo_private from proof_verifier;
revoke daxenvo_dashboard_reader,proof_verifier from current_user;
do $$
begin
  if not (select rolsuper from pg_roles where rolname=current_user) and (pg_has_role(current_user,'daxenvo_dashboard_reader','SET') or pg_has_role(current_user,'daxenvo_dashboard_reader','USAGE'))
    or not (select rolsuper from pg_roles where rolname=current_user) and (pg_has_role(current_user,'proof_verifier','SET') or pg_has_role(current_user,'proof_verifier','USAGE'))
    or has_table_privilege('daxenvo_dashboard_reader','daxenvo_private.proof_key','SELECT')
    or has_function_privilege('authenticated','daxenvo_private.original_dashboard(uuid,text,text,text,text,uuid)','EXECUTE')
    then raise exception 'unexpected proof privileges'; end if;
end $$;
commit;
