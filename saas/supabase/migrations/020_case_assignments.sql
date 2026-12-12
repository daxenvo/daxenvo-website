begin;
grant daxenvo_team_manager to current_user;
grant create on schema public,daxenvo_invitations to daxenvo_team_manager;

-- Existing records without a row are unassigned at revision zero.
create table public.case_assignments (
  company_id uuid not null,
  kind text not null check (kind in ('prospects','demandes')),
  record_id uuid not null,
  prospect_id uuid generated always as (case when kind='prospects' then record_id end) stored,
  request_id uuid generated always as (case when kind='demandes' then record_id end) stored,
  responsible uuid,
  revision integer not null default 1,
  primary key(company_id,kind,record_id),
  foreign key(company_id,prospect_id) references public.prospects(company_id,id) on delete cascade,
  foreign key(company_id,request_id) references public.quote_requests(company_id,id) on delete cascade,
  foreign key(company_id,responsible) references public.company_memberships(company_id,user_id)
    on delete set null (responsible)
);
create index assignment_by_user on public.case_assignments(company_id,responsible,kind,record_id);
create table public.assignment_history (
  company_id uuid not null, kind text not null, record_id uuid not null,
  revision integer not null, previous_user uuid, next_user uuid, actor uuid,
  changed_at timestamptz not null default clock_timestamp(),
  primary key(company_id,kind,record_id,revision),
  foreign key(company_id,kind,record_id) references public.case_assignments on delete cascade
);
alter table public.case_assignments enable row level security;
alter table public.assignment_history enable row level security;
revoke all on public.case_assignments,public.assignment_history from public,anon,authenticated,service_role;
grant select on public.case_assignments,public.assignment_history to authenticated;
create policy assignment_read on public.case_assignments for select to authenticated using
  (company_id in (select company_id from public.company_memberships where user_id=auth.uid()));
create policy history_read on public.assignment_history for select to authenticated using
  (company_id in (select company_id from public.company_memberships where user_id=auth.uid()));
grant select,insert,update(responsible) on public.case_assignments to daxenvo_team_manager;
grant insert on public.assignment_history to daxenvo_team_manager;
create policy assignment_internal on public.case_assignments to daxenvo_team_manager using(true) with check(true);
create policy history_append on public.assignment_history for insert to daxenvo_team_manager with check(true);

-- FK-driven release and manual reassignment share the same revision and audit path.
create function daxenvo_invitations.assignment_event() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if tg_when='BEFORE' then
    new.revision := old.revision+1;
  else
    insert into public.assignment_history(company_id,kind,record_id,revision,previous_user,next_user,actor)
      values(new.company_id,new.kind,new.record_id,new.revision,old.responsible,new.responsible,daxenvo_onboarding.actor_id());
  end if;
  return new;
end $$;
create trigger assignment_revision before update on public.case_assignments
  for each row execute function daxenvo_invitations.assignment_event();
create trigger assignment_audit after insert or update on public.case_assignments
  for each row execute function daxenvo_invitations.assignment_event();

create function public.assignment_people(tenant uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform daxenvo_invitations.require_admission();
  if not exists(select from public.company_memberships where company_id=tenant and user_id=daxenvo_onboarding.actor_id()) then
    raise insufficient_privilege;
  end if;
  return (select jsonb_object_agg(m.user_id,coalesce(u.email,m.user_id::text))
    from public.company_memberships m join daxenvo_onboarding.identities u on u.id=m.user_id where m.company_id=tenant);
end $$;

create function public.assign_case(tenant uuid, panel text, dossier uuid, assignee uuid, expected integer)
returns integer language plpgsql security definer set search_path='' as $$
declare current_row public.case_assignments;
begin
  perform daxenvo_invitations.require_admission();
  perform pg_advisory_xact_lock(hashtextextended(tenant::text,17));
  perform from public.company_memberships where company_id=tenant and user_id=daxenvo_onboarding.actor_id() and role in ('owner','admin') for share;
  if not found then raise insufficient_privilege; end if;
  if assignee is not null then
    perform from public.company_memberships where company_id=tenant and user_id=assignee for share;
    if not found then raise exception using errcode='PT404',message='NOT_FOUND'; end if;
  end if;
  select * into current_row from public.case_assignments
    where company_id=tenant and kind=panel and record_id=dossier for update;
  if coalesce(current_row.revision,0) is distinct from expected then
    raise exception using errcode='PT409',message='ASSIGNMENT_CHANGED';
  end if;
  if current_row.revision is null then
    if assignee is null then raise exception using errcode='PT409',message='ASSIGNMENT_CHANGED'; end if;
    insert into public.case_assignments(company_id,kind,record_id,responsible) values(tenant,panel,dossier,assignee);
  elsif current_row.responsible is not distinct from assignee then
    return expected;
  else
    update public.case_assignments set responsible=assignee where company_id=tenant and kind=panel and record_id=dossier;
  end if;
  return expected+1;
exception when foreign_key_violation then
  raise exception using errcode='PT404',message='NOT_FOUND';
end $$;

revoke all on function public.assign_case(uuid,text,uuid,uuid,integer),public.assignment_people(uuid),
  daxenvo_invitations.assignment_event() from public,anon,authenticated,service_role;
grant execute on function public.assign_case(uuid,text,uuid,uuid,integer),public.assignment_people(uuid) to authenticated;
alter function public.assign_case(uuid,text,uuid,uuid,integer) owner to daxenvo_team_manager;
alter function public.assignment_people(uuid) owner to daxenvo_team_manager;
alter function daxenvo_invitations.assignment_event() owner to daxenvo_team_manager;
revoke create on schema public,daxenvo_invitations from daxenvo_team_manager;
revoke daxenvo_team_manager from current_user;

-- Apply responsibility before the existing dashboard cursor and page size.
create function public.case_directory(tenant uuid,panel text,term text,facet text,cursor_key text,related uuid,manager text)
returns jsonb language sql stable security invoker set search_path='' as $$
  with items(key,id,request_id,title,detail,state,stamp,priority,reason) as (
      select p.id::text,p.id,null::uuid,p.name,p.city,p.sector,null::text,null::text,null::text
        from public.prospects p where panel='prospects' and p.company_id=tenant and (facet='' or lower(p.sector)=lower(facet))
      union all select r.id::text,r.id,r.id,r.title,p.name,r.status,r.created_at::text,q.result->>'priorite',
        case when q.result->>'requiresHumanReview'='true' then 'qualification_review' end
        from public.quote_requests r join public.prospects p on (p.company_id,p.id)=(r.company_id,r.prospect_id)
        left join lateral (select result from public.request_qualifications where company_id=tenant and request_id=r.id order by revision desc limit 1) q on true
        where panel='demandes' and r.company_id=tenant and (related is null or r.prospect_id=related)
        and (facet='' or r.status=facet or (facet='attention' and q.result->>'requiresHumanReview'='true'))
  )
  select coalesce(jsonb_agg(to_jsonb(page) order by key),'[]') from (
    select items.*,a.responsible from items left join public.case_assignments a
      on a.company_id=tenant and a.kind=panel and a.record_id=items.id
    where key>cursor_key and strpos(lower(title||' '||detail),lower(term))>0
      and (manager='' or coalesce(a.responsible::text,'none')=manager)
    order by key limit 26
  ) page
$$;
revoke all on function public.case_directory(uuid,text,text,text,text,uuid,text) from public,anon,service_role;
grant execute on function public.case_directory(uuid,text,text,text,text,uuid,text) to authenticated;
commit;
