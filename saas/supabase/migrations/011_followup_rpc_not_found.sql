-- Translate only the missing request at the PostgREST boundary.
-- CREATE OR REPLACE preserves the invoker functions' ownership and ACL.
begin;
create or replace function public.followup_automation_event(
  tenant uuid, target uuid, operation uuid, kind text, value text default null
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform daxenvo_private.followup_automation_event(tenant,target,operation,kind,value);
exception when no_data_found then
  raise exception using errcode = 'PT404', message = 'NOT_FOUND';
end
$$;
create or replace function public.followup_automation_status(
  tenant uuid, target uuid, before_id bigint default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  return daxenvo_private.followup_automation_status(tenant,target,before_id);
exception when no_data_found then
  raise exception using errcode = 'PT404', message = 'NOT_FOUND';
end
$$;
commit;
