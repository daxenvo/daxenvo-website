begin;
alter table public.company_setup
  add column custom_rules boolean not null default false,
  add column review_all boolean not null default false,
  add constraint configured_rules check (not custom_rules or
    (minimum_budget is not null and urgent_days is not null and services is not null
     and services !~ '(^|,)[[:space:]]*(,|$)'));
grant update(custom_rules,review_all) on public.company_setup to authenticated;

-- The existing signed writer can consult only the fields needed for this decision.
grant select(company_id,revision,services,minimum_budget,urgent_days,custom_rules,review_all)
  on public.company_setup to daxenvo_qualification_writer;
create policy writer_read_setup on public.company_setup for select to daxenvo_qualification_writer
  using (company_id in (select company_id from public.company_memberships));

alter table public.request_qualifications add column business_revision integer;
create function daxenvo_private.apply_business_rules() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  settings record;
  source record;
  deadline_days int;
  missing jsonb := new.result->'informationsManquantes';
  signals jsonb := new.result->'signaux';
  priority text := new.result->>'priorite';
  reason text := new.result->>'motif';
  recommendation text := new.result->>'actionRecommandee';
  review boolean;
begin
  select revision,services,minimum_budget,urgent_days,review_all into settings
    from public.company_setup where company_id=new.company_id and custom_rules;
  if not found then return new; end if;
  -- The signed recording function already locked this exact request and verified its fingerprint.
  select project_type,budget,requested_timeline into strict source
    from public.quote_requests where company_id=new.company_id and id=new.request_id;
  deadline_days := substring(lower(btrim(source.requested_timeline))
    from '^(?:dans +|sous +)?([0-9]{1,4}) +jours?$')::int;
  if deadline_days is not null then
    missing := missing - 'delai';
    if not (signals ? 'Calendrier déclaré') then signals := signals || '["Calendrier déclaré"]'; end if;
    if deadline_days <= settings.urgent_days then
      priority := 'elevee';
      reason := format('Délai annoncé de %s j dans le seuil urgent de %s j.',deadline_days,settings.urgent_days);
      recommendation := 'Vérifier rapidement la faisabilité du délai.';
    else
      priority := 'moyenne';
      reason := format('Délai annoncé de %s j au-delà du seuil urgent de %s j.',deadline_days,settings.urgent_days);
      recommendation := 'Planifier une prise de contact adaptée au délai annoncé.';
    end if;
  end if;
  review := settings.review_all or jsonb_array_length(missing)>0 or priority='a_preciser';
  if btrim(source.project_type)<>'' and not exists(
    select from unnest(string_to_array(settings.services,',')) s
      where lower(btrim(s))=lower(btrim(source.project_type))) then
    priority := 'a_preciser';
    reason := 'La prestation demandée ne correspond pas au catalogue configuré.';
    recommendation := 'Faire confirmer le périmètre de la prestation.';
    review := true;
  elsif source.budget>0 and source.budget<settings.minimum_budget then
    priority := 'a_preciser';
    reason := format('Budget déclaré inférieur au minimum configuré de %s €.',settings.minimum_budget);
    recommendation := 'Vérifier avec le prospect si le budget ou le périmètre peut être ajusté.';
    review := true;
  end if;
  new.business_revision := settings.revision;
  new.result := new.result || jsonb_build_object('priorite',priority,'motif',reason,
    'actionRecommandee',recommendation,'requiresHumanReview',review,
    'informationsManquantes',missing,'signaux',signals);
  return new;
end $$;
revoke all on function daxenvo_private.apply_business_rules() from public,anon,authenticated,service_role;
create trigger apply_business_rules before insert on public.request_qualifications
  for each row execute function daxenvo_private.apply_business_rules();
commit;
