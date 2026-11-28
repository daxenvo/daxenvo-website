begin;
grant daxenvo_ai_meter to current_user;
alter table daxenvo_private.ai_policy add column openai_enabled boolean not null default false;
alter table daxenvo_private.ai_attempt drop constraint ai_attempt_provider_check,
  add check(provider in ('simulation','openai')),
  add column provider_trace uuid unique,
  add column reconciled_at timestamptz,
  add column reconciliation_ref uuid,
  add column cached_input integer check(cached_input between 0 and input_used);
grant update(provider,provider_trace,cached_input) on daxenvo_private.ai_attempt to daxenvo_ai_meter;

alter table public.request_ai_qualifications add column provider text not null default 'simulation'
  check(provider in ('openai','simulation'));
alter table public.request_ai_qualifications drop constraint request_ai_qualifications_check,
  add check(jsonb_typeof(result)='object'
    and result ?& array['priorite','motif','actionRecommandee','informationsManquantes','analysePar','requiresHumanReview']
    and result->>'analysePar' is not distinct from
      (case when outcome<>'completed' then 'regles' when provider='openai' then 'ia' else 'simulation' end)
    and result->'requiresHumanReview'='true'::jsonb);

grant create on schema daxenvo_private to daxenvo_ai_meter;
set local role daxenvo_ai_meter;

create or replace function daxenvo_private.ai_reserve(op uuid,target uuid,fingerprint text,input_bound int)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 tenant uuid:=current_setting('daxenvo.ai_company')::uuid;
 who uuid:=current_setting('daxenvo.ai_actor')::uuid;
 p daxenvo_private.ai_policy; g daxenvo_private.ai_project; old daxenvo_private.ai_attempt;
 cost bigint; totals record; today timestamptz; month_start timestamptz;
begin
 if daxenvo_private.ai_source(target) is null then return '"NOT_FOUND"'; end if;
 if fingerprint is distinct from daxenvo_private.ai_source(target) then return '"SOURCE_CHANGED"'; end if;
 -- A physical update serializes reservations across workers and fails closed at stronger isolation.
 update daxenvo_private.ai_project set generation=generation+1 where singleton returning * into g;
 if not found then return '"NOT_CONFIGURED"'; end if;
 select * into p from daxenvo_private.ai_policy where company_id=tenant;
 if not found then return '"NOT_CONFIGURED"'; end if;
 select * into old from daxenvo_private.ai_attempt where operation=op;
 if found then
   if (old.company_id,old.actor,old.request_id,old.source) is distinct from (tenant,who,target,fingerprint) then return '"CONFLICT"'; end if;
   return jsonb_build_object('duplicate',old.state);
 end if;
 if input_bound is null or input_bound not between 1 and p.input_limit then return '"INPUT_LIMIT"'; end if;
 if exists(select from daxenvo_private.ai_attempt where company_id=tenant and request_id=target and
   ((state='reserved' and reconciled_at is null) or (source=fingerprint and (reconciled_at is not null or state in ('completed','timeout','unavailable'))))) then return '"CONFLICT"'; end if;
 if (select count(*) from daxenvo_private.ai_attempt where company_id=tenant and request_id=target and source=fingerprint)>=p.attempts then return '"ATTEMPT_LIMIT"'; end if;
 cost:=input_bound::bigint*p.input_rate+p.output_limit::bigint*p.output_rate;
 today:=date_trunc('day',clock_timestamp()); month_start:=date_trunc('month',today);
 -- Uncertain or interrupted work retains its full reservation across window boundaries.
 with usage as (select *,(reconciled_at is null and state in ('reserved','timeout','unavailable')) as pending,
   coalesce(input_used,input_max)::bigint+coalesce(output_used,output_max) as tokens,
   greatest(started,finished,reconciled_at) as stamp from daxenvo_private.ai_attempt)
 select count(*) filter(where pending) as running,count(*) filter(where pending and company_id=tenant) as local_running,
   count(*) filter(where actor=who and started>=today) as user_calls,count(*) filter(where company_id=tenant and started>=today) as tenant_calls,
   coalesce(sum(charge) filter(where pending or stamp>=today),0) as gd,coalesce(sum(charge),0) as gm,
   coalesce(sum(charge) filter(where company_id=tenant and (pending or stamp>=today)),0) as cd,
   coalesce(sum(charge) filter(where company_id=tenant),0) as cm,
   coalesce(sum(tokens) filter(where company_id=tenant and (pending or stamp>=today)),0) as td,
   coalesce(sum(tokens) filter(where company_id=tenant),0) as tm into totals from usage where pending or stamp>=month_start;
 if totals.running>=g.simultaneous or totals.local_running>=p.simultaneous or totals.user_calls>=p.user_daily
   or totals.tenant_calls>=p.company_daily or totals.td+input_bound+p.output_limit>p.daily_tokens
   or totals.tm+input_bound+p.output_limit>p.monthly_tokens then return '"QUOTA_LIMIT"'; end if;
 if totals.gd+cost>g.daily_budget or totals.gm+cost>g.monthly_budget or totals.cd+cost>p.daily_budget or totals.cm+cost>p.monthly_budget then return '"BUDGET_LIMIT"'; end if;
 insert into daxenvo_private.ai_attempt(operation,actor,company_id,request_id,source,provider,model,prompt_version,state,input_max,output_max,input_rate,output_rate,charge,reserved_cost)
 values(op,who,tenant,target,fingerprint,'simulation',p.model,'qualification-signals-v1','reserved',input_bound,p.output_limit,p.input_rate,p.output_rate,cost,cost);
 return jsonb_build_object('model',p.model,'outputLimit',p.output_limit);
end $$;

create function daxenvo_private.ai_reserve_openai(op uuid,target uuid,fingerprint text,input_bound int)
returns jsonb language plpgsql security definer set search_path='' as $$
declare policy daxenvo_private.ai_policy; decision jsonb; trace uuid;
begin
  -- Reserve using the common atomic project lock and the same tenant, user and source checks.
  -- Validate the actual rates copied into the reservation, inside the same transaction.
  select * into policy from daxenvo_private.ai_policy where company_id=current_setting('daxenvo.ai_company')::uuid;
  if not found or not policy.openai_enabled or policy.model<>'gpt-5.4-mini-2026-03-17'
    or policy.input_rate<1 or policy.output_rate<5 or policy.output_limit<16 then return '"NOT_CONFIGURED"'; end if;
  decision:=daxenvo_private.ai_reserve(op,target,fingerprint,input_bound);
  if decision ? 'model' then
    trace:=gen_random_uuid();
    update daxenvo_private.ai_attempt set provider='openai',provider_trace=trace,prompt_version='qualification-openai-v1'
      where operation=op and model=policy.model and input_rate>=1 and output_rate>=5 and output_max>=16
        and exists(select from daxenvo_private.ai_policy where company_id=policy.company_id and openai_enabled);
    if not found then raise exception 'OpenAI configuration changed' using errcode='40001'; end if;
    return decision || jsonb_build_object('trace',trace);
  end if;
  return decision;
end $$;

create function daxenvo_private.ai_settle_history(op uuid,target uuid,outcome text,used_in int,used_out int,analysis jsonb,expected_provider text,cached int)
returns text language plpgsql security invoker set search_path='' as $$
declare attempt daxenvo_private.ai_attempt; settled text; next_revision integer; authorized boolean;
begin
 select * into attempt from daxenvo_private.ai_attempt where operation=op and request_id=target
   and provider=expected_provider and actor=current_setting('daxenvo.ai_actor')::uuid and company_id=current_setting('daxenvo.ai_company')::uuid for update;
 if not found then return 'NOT_FOUND'; end if;
 if expected_provider='openai' and (cached is null or cached<0 or cached>used_in) then
   outcome:='unavailable'; used_in:=null; used_out:=null;
 end if;
 perform 1 from public.company_memberships where user_id=attempt.actor and company_id=attempt.company_id for share;
 authorized:=found;
 if authorized then
   perform 1 from public.quote_requests where id=target and company_id=attempt.company_id for no key update;
   authorized:=found;
 end if;
 if attempt.reconciled_at is not null or attempt.state<>'reserved' then
   if not authorized then return 'NOT_FOUND'; end if;
   return attempt.state;
 end if;
 settled:=daxenvo_private.ai_finish(op,target,outcome,used_in,used_out);
 -- Actual standard-tier micro-USD, rounded upward once. Output includes reasoning.
 if expected_provider='openai' then
   update daxenvo_private.ai_attempt set cached_input=cached,
     charge=ceil(((input_used-cached)*750::numeric+cached*75::numeric+output_used*4500::numeric)/1000)::bigint
     where operation=op and input_used is not null and output_used is not null;
 end if;
 if not authorized then return 'NOT_FOUND'; end if;
 if settled in ('NOT_FOUND','stale') then return settled; end if;
 if settled<>outcome or attempt.prompt_version<>(case when expected_provider='openai' then 'qualification-openai-v1' else 'qualification-signals-v2' end) then raise invalid_parameter_value; end if;
 select coalesce(max(revision),0)+1 into next_revision from public.request_ai_qualifications
 where company_id=attempt.company_id and request_id=target;
 insert into public.request_ai_qualifications(company_id,request_id,revision,operation,created_by,model,prompt_version,outcome,result,provider)
 values(attempt.company_id,target,next_revision,op,attempt.actor,attempt.model,attempt.prompt_version,outcome,analysis,expected_provider);
 return settled;
end $$;

create or replace function daxenvo_private.ai_finish_analysis(op uuid,target uuid,outcome text,used_in int,used_out int,analysis jsonb)
returns text language sql security definer set search_path='' as $$
  select daxenvo_private.ai_settle_history(op,target,outcome,used_in,used_out,analysis,'simulation',0)
$$;
create function daxenvo_private.ai_finish_openai(op uuid,target uuid,outcome text,used_in int,used_out int,analysis jsonb,cached int)
returns text language sql security definer set search_path='' as $$
  select daxenvo_private.ai_settle_history(op,target,outcome,used_in,used_out,analysis,'openai',cached)
$$;
revoke all on function daxenvo_private.ai_settle_history(uuid,uuid,text,int,int,jsonb,text,int),
  daxenvo_private.ai_reserve_openai(uuid,uuid,text,int),
  daxenvo_private.ai_finish_openai(uuid,uuid,text,int,int,jsonb,int) from public,anon,authenticated,service_role,daxenvo_ai_gateway;
grant execute on function daxenvo_private.ai_reserve_openai(uuid,uuid,text,int),
  daxenvo_private.ai_finish_openai(uuid,uuid,text,int,int,jsonb,int) to daxenvo_ai_gateway;
reset role;
revoke create on schema daxenvo_private from daxenvo_ai_meter;
revoke daxenvo_ai_meter from current_user;

-- Operator-only, one externally evidenced operation. Preserve the technical outcome,
-- original reservation, and history. No online role can reconcile or reset usage.
create function daxenvo_private.ai_reconcile_openai(op uuid,trace uuid,evidence uuid,used_in int,cached int,used_out int)
returns void language plpgsql security invoker set search_path='' as $$
begin
 if evidence is null or used_in is null or cached is null or used_out is null then raise invalid_parameter_value; end if;
 perform 1 from daxenvo_private.ai_project where singleton for update;
 update daxenvo_private.ai_attempt set reconciled_at=clock_timestamp(),reconciliation_ref=evidence,
   input_used=used_in,cached_input=cached,output_used=used_out,
   charge=ceil(((used_in-cached)*750::numeric+cached*75::numeric+used_out*4500::numeric)/1000)::bigint
 where operation=op and provider_trace=trace and provider='openai' and model='gpt-5.4-mini-2026-03-17'
   and state in ('reserved','timeout','unavailable') and reconciled_at is null
   and used_in between 0 and input_max and cached between 0 and used_in and used_out between 0 and output_max;
 if not found then raise invalid_parameter_value; end if;
end $$;
revoke all on function daxenvo_private.ai_reconcile_openai(uuid,uuid,uuid,int,int,int)
 from public,anon,authenticated,service_role,daxenvo_ai_gateway,daxenvo_ai_meter;
commit;
