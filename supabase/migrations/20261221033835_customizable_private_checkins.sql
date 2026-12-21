-- Personal, versioned check-in forms. This migration reads/writes no existing Health answers.
create function public.default_private_checkin_form() returns jsonb
language sql immutable security invoker set search_path='' as $fn$
 select $form${
  "title": "Evening Health & Wellbeing Check-in",
  "description": "A quick look at nutrition, hydration, activity, sleep, hunger, energy, mood, and what helped today.",
  "questions": [
    {
      "id": "planned_meals",
      "label": "Followed planned meals?",
      "help": "",
      "kind": "choice",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [
        "yes",
        "mostly",
        "no"
      ],
      "notes": false
    },
    {
      "id": "vegetables_fiber",
      "label": "Vegetables and fiber?",
      "help": "",
      "kind": "choice",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [
        "yes",
        "partly",
        "no"
      ],
      "notes": false
    },
    {
      "id": "protein_target",
      "label": "Protein adequate for your approved target?",
      "help": "",
      "kind": "choice",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [
        "yes",
        "no",
        "unsure"
      ],
      "notes": false
    },
    {
      "id": "water",
      "label": "Water",
      "help": "",
      "kind": "number",
      "enabled": true,
      "required": false,
      "unit": "oz",
      "min": 0,
      "max": 300,
      "step": 1,
      "options": [],
      "notes": false
    },
    {
      "id": "workout",
      "label": "Walk or workout?",
      "help": "",
      "kind": "yesno",
      "enabled": true,
      "required": false,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [],
      "notes": true
    },
    {
      "id": "hunger",
      "label": "Hunger",
      "help": "1 = very low; 5 = very high",
      "kind": "rating",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": 1,
      "max": 5,
      "step": 1,
      "options": [],
      "notes": false
    },
    {
      "id": "energy",
      "label": "Energy",
      "help": "1 = very low; 5 = very high",
      "kind": "rating",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": 1,
      "max": 5,
      "step": 1,
      "options": [],
      "notes": false
    },
    {
      "id": "mood",
      "label": "Mood",
      "help": "1 = very low; 5 = very good",
      "kind": "rating",
      "enabled": true,
      "required": true,
      "unit": "",
      "min": 1,
      "max": 5,
      "step": 1,
      "options": [],
      "notes": false
    },
    {
      "id": "sleep",
      "label": "Sleep last night",
      "help": "",
      "kind": "duration",
      "enabled": true,
      "required": false,
      "unit": "hours",
      "min": 0,
      "max": 24,
      "step": null,
      "options": [],
      "notes": false
    },
    {
      "id": "biggest_win",
      "label": "Biggest win today",
      "help": "",
      "kind": "text",
      "enabled": true,
      "required": false,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [],
      "notes": false
    },
    {
      "id": "obstacle",
      "label": "One obstacle",
      "help": "",
      "kind": "text",
      "enabled": true,
      "required": false,
      "unit": "",
      "min": null,
      "max": null,
      "step": null,
      "options": [],
      "notes": false
    }
  ],
  "reminder_enabled": true,
  "reminder_time": "21:30",
  "water_target_oz": 80
}$form$::jsonb;
$fn$;

create function public.validate_private_checkin_form(p jsonb) returns void
language plpgsql immutable security invoker set search_path='' as $$
declare q jsonb; b jsonb; ids text[]:='{}'; enabled_count int:=0; option_count int; k text;
begin
 if p is null or jsonb_typeof(p)<>'object' or octet_length(p::text)>65536 then raise exception 'Invalid check-in form'; end if;
 if exists(select 1 from jsonb_object_keys(p) x where x not in ('title','description','questions','reminder_enabled','reminder_time','water_target_oz')) then raise exception 'Unknown form field'; end if;
 if jsonb_typeof(p->'title') is distinct from 'string' or length(trim(p->>'title')) not between 1 and 100
 or jsonb_typeof(p->'description') is distinct from 'string' or length(p->>'description')>500
 or jsonb_typeof(p->'reminder_enabled') is distinct from 'boolean'
 or coalesce(p->>'reminder_time','')!~'^([01][0-9]|2[0-3]):[0-5][0-9]$'
 or jsonb_typeof(p->'water_target_oz') is distinct from 'number' then raise exception 'Check the form title, reminder time and water target'; end if;
 if (p->>'water_target_oz')::numeric not between 1 and 300 then raise exception 'Water target must be 1 to 300 oz'; end if;
 if jsonb_typeof(p->'questions') is distinct from 'array' then raise exception 'Questions must be a list'; end if;
 if jsonb_array_length(p->'questions') not between 11 and 40 then raise exception 'Keep the original questions (hide any you do not use) and at most 40 total questions'; end if;
 for q in select value from jsonb_array_elements(p->'questions') loop
  if jsonb_typeof(q)<>'object' or not (q ?& array['id','label','help','kind','enabled','required','unit','min','max','step','options','notes']) or exists(select 1 from jsonb_object_keys(q) x where x not in ('id','label','help','kind','enabled','required','unit','min','max','step','options','notes')) then raise exception 'Invalid question'; end if;
  k:=q->>'id';
  if k is null or k=any(ids) then raise exception 'Question IDs must be unique'; end if; ids:=array_append(ids,k);
  if jsonb_typeof(q->'label') is distinct from 'string' or length(trim(q->>'label')) not between 1 and 160
   or jsonb_typeof(q->'help') is distinct from 'string' or length(q->>'help')>500
   or jsonb_typeof(q->'unit') is distinct from 'string' or length(q->>'unit')>30
   or jsonb_typeof(q->'enabled') is distinct from 'boolean' or jsonb_typeof(q->'required') is distinct from 'boolean'
   or jsonb_typeof(q->'notes') is distinct from 'boolean' or coalesce(q->>'kind','') not in ('text','number','yesno','choice','rating','duration') then raise exception 'Check question wording and answer type'; end if;
  if (q->>'enabled')::boolean then enabled_count:=enabled_count+1; end if;
  select value into b from jsonb_array_elements(public.default_private_checkin_form()->'questions') where value->>'id'=k;
  if b is not null then
   if (q-array['label','help','enabled','required','notes']) is distinct from (b-array['label','help','enabled','required','notes']) then raise exception 'Original metrics keep their answer types, units and scales. Add a new question for another measure'; end if;
  elsif k!~'^custom_[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then raise exception 'Invalid custom question ID';
  end if;
  if jsonb_typeof(q->'options') is distinct from 'array' then raise exception 'Choices must be a list'; end if;
  if q->>'kind'='choice' then
   option_count:=jsonb_array_length(q->'options');
   if option_count not between 2 and 12 or exists(select 1 from jsonb_array_elements(q->'options') o where jsonb_typeof(o)<>'string' or length(trim(o#>>'{}')) not between 1 and 80 or trim(o#>>'{}')<>(o#>>'{}'))
    or (select count(distinct value) from jsonb_array_elements(q->'options'))<>option_count then raise exception 'Use 2 to 12 unique nonempty choices'; end if;
  elsif jsonb_array_length(q->'options')<>0 then raise exception 'Only choice questions have choices'; end if;
  if q->>'kind' in ('number','rating','duration') then
   if jsonb_typeof(q->'min') is distinct from 'number' or jsonb_typeof(q->'max') is distinct from 'number' then raise exception 'Numeric questions need limits'; end if;
   if (q->>'min')::numeric < -1000000 or (q->>'max')::numeric >1000000 or (q->>'min')::numeric >= (q->>'max')::numeric then raise exception 'Invalid answer range'; end if;
   if q->>'kind'='duration' then
    if (q->>'min')::numeric<>0 or (q->>'max')::numeric<>24 or q->'step'<>'null'::jsonb or q->>'unit'<>'hours' then raise exception 'Durations use 0 to 24 hours'; end if;
   else
    if jsonb_typeof(q->'step') is distinct from 'number' then raise exception 'Numeric questions need a step'; end if;
    if (q->>'step')::numeric<=0 or (q->>'step')::numeric>1000000 then raise exception 'Invalid answer step'; end if;
    if q->>'kind'='rating' and ((q->>'min')::numeric<0 or (q->>'max')::numeric>10 or trunc((q->>'min')::numeric)<>(q->>'min')::numeric or trunc((q->>'max')::numeric)<>(q->>'max')::numeric or (q->>'step')::numeric<>1) then raise exception 'Rating scales use whole numbers between 0 and 10'; end if;
   end if;
  elsif q->'min'<>'null'::jsonb or q->'max'<>'null'::jsonb or q->'step'<>'null'::jsonb then raise exception 'This answer type has no numeric range'; end if;
 end loop;
 if enabled_count=0 then raise exception 'Show at least one question'; end if;
 if exists(select 1 from jsonb_array_elements(public.default_private_checkin_form()->'questions') original where not (original->>'id'=any(ids))) then raise exception 'Hide original questions instead of removing their metric IDs'; end if;
end $$;

create table public.health_checkin_forms (
 owner_user_id uuid primary key references auth.users(id) on delete cascade,
 household_id uuid not null references public.households(id) on delete cascade,
 version integer not null default 1 check(version>0),
 form jsonb not null,
 updated_at timestamptz not null default clock_timestamp()
);
create index health_checkin_forms_household_idx on public.health_checkin_forms(household_id);
alter table public.health_checkin_forms enable row level security;
revoke all on public.health_checkin_forms from public,anon,authenticated;
grant select,insert,update on public.health_checkin_forms to authenticated;
grant all on public.health_checkin_forms to service_role;
create policy checkin_form_read on public.health_checkin_forms for select to authenticated
 using(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()));
create policy checkin_form_insert on public.health_checkin_forms for insert to authenticated
 with check(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()));
create policy checkin_form_update on public.health_checkin_forms for update to authenticated
 using(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()))
 with check(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()));
create function public.validate_private_checkin_form_row() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='UPDATE' and (new.owner_user_id<>old.owner_user_id or new.household_id<>old.household_id) then raise exception 'A check-in form cannot change owner or household'; end if;
 perform public.validate_private_checkin_form(new.form);
 new.version:=case when tg_op='INSERT' then 1 else old.version+1 end;
 new.updated_at:=clock_timestamp(); return new;
end $$;
create trigger checkin_form_validate before insert or update on public.health_checkin_forms
 for each row execute function public.validate_private_checkin_form_row();

alter table public.health_checkins add column form_snapshot jsonb,
 add column answers jsonb,
 add column save_request_id uuid,
 add constraint checkin_snapshot_object check(form_snapshot is null or jsonb_typeof(form_snapshot)='object'),
 add constraint checkin_answers_object check(answers is null or jsonb_typeof(answers)='object');

create function public.private_checkin_member(p_household uuid) returns uuid
language plpgsql stable security invoker set search_path='' as $$
declare me uuid:=auth.uid();
begin
 if me is null or p_household is null or not exists(select 1 from public.household_members where user_id=me and household_id=p_household) then raise exception 'Your signed-in household could not be verified'; end if;
 return me;
end $$;

create function public.get_private_checkin_editor(p_household uuid,p_date date) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare me uuid; f public.health_checkin_forms; p public.health_checkin_preferences; c public.health_checkins;
 config jsonb; record_form jsonb; a jsonb:='{}'; q jsonb; e public.health_entries; v jsonb;
begin
 me:=public.private_checkin_member(p_household);
 if p_date is null then raise exception 'Choose a check-in date'; end if;
 select * into f from public.health_checkin_forms where owner_user_id=me and household_id=p_household;
 config:=coalesce(f.form,public.default_private_checkin_form());
 select * into p from public.health_checkin_preferences where owner_user_id=me and household_id=p_household;
 if found then config:=config||jsonb_build_object('reminder_enabled',p.enabled,'reminder_time',to_char(p.reminder_time,'HH24:MI'),'water_target_oz',p.water_target_oz); end if;
 select * into c from public.health_checkins where owner_user_id=me and household_id=p_household and checkin_date=p_date;
 if c.id is not null then
  record_form:=coalesce(c.form_snapshot->'form',public.default_private_checkin_form());
  if c.answers is not null then a:=c.answers;
  else
   for q in select value from jsonb_array_elements(record_form->'questions') loop
    select h.* into e from public.health_entries h join public.health_trackers t on t.id=h.tracker_id and t.owner_user_id=me and t.household_id=p_household
     where h.checkin_id=c.id and h.owner_user_id=me and h.household_id=p_household and t.checkin_key=q->>'id' order by h.updated_at desc,h.id limit 1;
    v:=case when e.id is null then 'null'::jsonb when q->>'kind'='yesno' then to_jsonb(e.value_text='yes') when q->>'kind' in ('number','duration') then to_jsonb(e.value_number) when q->>'kind'='rating' then to_jsonb(e.rating) else to_jsonb(e.value_text) end;
    a:=a||jsonb_build_object(q->>'id',jsonb_build_object('value',coalesce(v,'null'::jsonb),'notes',coalesce(e.notes,'')));
   end loop;
  end if;
 end if;
 return jsonb_build_object('owner_user_id',me,'household_id',p_household,'version',coalesce(f.version,0),'form',config,'defaults',public.default_private_checkin_form(),
  'record',case when c.id is null then null else jsonb_build_object('id',c.id,'checkin_date',c.checkin_date,'updated_at',c.updated_at,'form',record_form,'form_version',coalesce((c.form_snapshot->>'version')::int,0),'answers',a) end);
end $$;

create function public.save_private_checkin_form(p_household uuid,p_version integer,p_form jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare me uuid; f public.health_checkin_forms;
begin
 me:=public.private_checkin_member(p_household);
 perform pg_advisory_xact_lock(hashtextextended('health-form:'||me::text,0));
 perform public.validate_private_checkin_form(p_form);
 select * into f from public.health_checkin_forms where owner_user_id=me for update;
 if f.owner_user_id is not null and f.household_id<>p_household then raise exception 'Your form belongs to another household'; end if;
 if p_version is null or p_version<>coalesce(f.version,0) then raise exception 'Your check-in form changed on another device. Reload before saving'; end if;
 insert into public.health_checkin_forms(owner_user_id,household_id,form) values(me,p_household,p_form)
  on conflict(owner_user_id) do update set form=excluded.form returning * into f;
 insert into public.health_checkin_preferences(owner_user_id,household_id,enabled,reminder_time,water_target_oz,updated_at)
  values(me,p_household,(p_form->>'reminder_enabled')::boolean,(p_form->>'reminder_time')::time,(p_form->>'water_target_oz')::numeric,clock_timestamp())
  on conflict(owner_user_id) do update set enabled=excluded.enabled,reminder_time=excluded.reminder_time,water_target_oz=excluded.water_target_oz,updated_at=excluded.updated_at;
 return jsonb_build_object('owner_user_id',me,'household_id',p_household,'version',f.version,'form',f.form);
end $$;

create function public.save_private_checkin(p_household uuid,p_date date,p_form_version integer,p_updated_at timestamptz,p_request_id uuid,p_answers jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare me uuid; f public.health_checkin_forms; prefs public.health_checkin_preferences; c public.health_checkins; config jsonb; v integer; q jsonb; a jsonb; n numeric; answer jsonb; normalized jsonb:='{}'; ids text[]:='{}'; tracker public.health_trackers; stamp timestamptz:=clock_timestamp();
begin
 me:=public.private_checkin_member(p_household);
 if p_date is null or p_request_id is null or p_form_version is null or jsonb_typeof(p_answers) is distinct from 'object' or octet_length(p_answers::text)>160000 then raise exception 'Invalid check-in request'; end if;
 if abs(p_date-(now() at time zone coalesce((select timezone from public.households where id=p_household),'America/Denver'))::date)>1 then raise exception 'This editor saves the current local day only'; end if;
 perform pg_advisory_xact_lock(hashtextextended('health-form:'||me::text,0));
 perform pg_advisory_xact_lock(hashtextextended('health-answer:'||me::text||':'||p_date::text,0));
 select * into c from public.health_checkins where owner_user_id=me and household_id=p_household and checkin_date=p_date for update;
 if c.id is not null then
  config:=coalesce(c.form_snapshot->'form',public.default_private_checkin_form());
  v:=coalesce((c.form_snapshot->>'version')::int,0);
 else
  select * into f from public.health_checkin_forms where owner_user_id=me and household_id=p_household;
  config:=coalesce(f.form,public.default_private_checkin_form());v:=coalesce(f.version,0);
  select * into prefs from public.health_checkin_preferences where owner_user_id=me and household_id=p_household;
  if found then config:=config||jsonb_build_object('reminder_enabled',prefs.enabled,'reminder_time',to_char(prefs.reminder_time,'HH24:MI'),'water_target_oz',prefs.water_target_oz); end if;
 end if;
 if p_form_version<>v then raise exception 'The questions changed. Reload the check-in before saving'; end if;
 for q in select value from jsonb_array_elements(config->'questions') where (value->>'enabled')::boolean loop
  ids:=array_append(ids,q->>'id'); a:=coalesce(p_answers->(q->>'id'),jsonb_build_object('value',null,'notes',''));
  if jsonb_typeof(a)<>'object' or exists(select 1 from jsonb_object_keys(a) k where k not in ('value','notes')) then raise exception 'Invalid answer'; end if;
  if jsonb_typeof(a->'notes') is distinct from 'string' or length(a->>'notes')>1000 then raise exception 'Check the answer notes'; end if;
  answer:=coalesce(a->'value','null'::jsonb);
  if answer='null'::jsonb or (jsonb_typeof(answer)='string' and length(trim(answer#>>'{}'))=0) then
   if (q->>'required')::boolean then raise exception 'Please answer: %',q->>'label'; end if; answer:='null'::jsonb;
  elsif q->>'kind' in ('number','rating','duration') then
   if jsonb_typeof(answer)<>'number' then raise exception 'A number is required: %',q->>'label'; end if;
   n:=(answer#>>'{}')::numeric;
   if n<(q->>'min')::numeric or n>(q->>'max')::numeric then raise exception 'Answer is outside the allowed range: %',q->>'label'; end if;
   if q->>'kind'='rating' and n<>trunc(n) then raise exception 'Choose a whole-number rating'; end if;
   if q->>'kind'='number' and mod(n-(q->>'min')::numeric,(q->>'step')::numeric)<>0 then raise exception 'Use the configured numeric step'; end if;
   if q->>'kind'='duration' and abs(n*60-round(n*60))>0.00001 and not exists(select 1 from public.health_entries h join public.health_trackers t on t.id=h.tracker_id where c.id is not null and h.checkin_id=c.id and h.owner_user_id=me and t.owner_user_id=me and t.checkin_key=q->>'id' and h.value_number=n) then raise exception 'Enter whole minutes for the duration'; end if;
  elsif q->>'kind'='yesno' then
   if jsonb_typeof(answer)<>'boolean' then raise exception 'Choose Yes or No'; end if;
  elsif q->>'kind'='choice' then
   if jsonb_typeof(answer)<>'string' or not (q->'options' @> jsonb_build_array(answer)) then raise exception 'Choose an available option'; end if;
  else
   if jsonb_typeof(answer)<>'string' or length(answer#>>'{}')>2000 then raise exception 'Text answers can contain at most 2000 characters'; end if;
   answer:=to_jsonb(trim(answer#>>'{}'));
  end if;
  normalized:=normalized||jsonb_build_object(q->>'id',jsonb_build_object('value',answer,'notes',trim(a->>'notes')));
 end loop;
 if exists(select 1 from jsonb_object_keys(p_answers) k where not (k=any(ids))) then raise exception 'An answer belongs to a hidden or unknown question'; end if;
 if c.save_request_id=p_request_id then
  if c.answers is distinct from normalized then raise exception 'This save request already has different answers. Reload to verify the saved check-in'; end if;
  return jsonb_build_object('id',c.id,'updated_at',c.updated_at,'saved',true,'replayed',true);
 end if;
 if c.id is not null and (p_updated_at is null or p_updated_at<>c.updated_at) then raise exception 'This check-in changed on another device. Reload before saving'; end if;
 if c.id is null and p_updated_at is not null then raise exception 'The saved check-in is no longer available. Reload'; end if;
 insert into public.health_checkins(owner_user_id,household_id,checkin_date,logged_at,updated_at,form_snapshot,answers,save_request_id)
  values(me,p_household,p_date,stamp,stamp,jsonb_build_object('version',v,'form',config),normalized,p_request_id)
  on conflict(owner_user_id,checkin_date) do update set logged_at=excluded.logged_at,updated_at=excluded.updated_at,form_snapshot=excluded.form_snapshot,answers=excluded.answers,save_request_id=excluded.save_request_id returning * into c;
 -- Only this caller's check-in entries are replaced, inside the same transaction.
 delete from public.health_entries h using public.health_trackers t
  where h.checkin_id=c.id and h.owner_user_id=me and h.household_id=p_household and t.id=h.tracker_id and t.owner_user_id=me
  and t.checkin_key in(select value->>'id' from jsonb_array_elements(config->'questions') where value->>'id' not like 'custom_%');
 for q in select value from jsonb_array_elements(config->'questions') where (value->>'enabled')::boolean and value->>'id' not like 'custom_%' loop
  a:=normalized->(q->>'id'); answer:=a->'value'; if answer='null'::jsonb then continue; end if;
  insert into public.health_trackers(owner_user_id,household_id,name,category,value_kind,unit,checkin_key)
   values(me,p_household,q->>'label','wellbeing',case when q->>'kind' in ('number','duration') then 'number' when q->>'kind'='rating' then 'rating' else 'text' end,nullif(q->>'unit',''),q->>'id')
   on conflict(owner_user_id,checkin_key) where checkin_key is not null do nothing;
  select * into strict tracker from public.health_trackers where owner_user_id=me and household_id=p_household and checkin_key=q->>'id';
  insert into public.health_entries(checkin_id,tracker_id,household_id,owner_user_id,logged_at,updated_at,value_number,rating,value_text,notes)
   values(c.id,tracker.id,p_household,me,stamp,stamp,
    case when q->>'kind' in ('number','duration') then (answer#>>'{}')::numeric end,
    case when q->>'kind'='rating' then (answer#>>'{}')::smallint end,
    case when q->>'kind'='yesno' then case when (answer#>>'{}')::boolean then 'yes' else 'no' end when q->>'kind' in ('text','choice') then answer#>>'{}' end,
    nullif(a->>'notes',''));
 end loop;
 update public.health_checkins set answers=normalized,updated_at=clock_timestamp() where id=c.id and owner_user_id=me returning * into c;
 return jsonb_build_object('id',c.id,'updated_at',c.updated_at,'saved',true,'replayed',false);
end $$;

revoke all on function public.default_private_checkin_form(),public.validate_private_checkin_form(jsonb),public.private_checkin_member(uuid),public.get_private_checkin_editor(uuid,date),public.save_private_checkin_form(uuid,integer,jsonb),public.save_private_checkin(uuid,date,integer,timestamptz,uuid,jsonb),public.validate_private_checkin_form_row() from public,anon,authenticated;
grant execute on function public.default_private_checkin_form(),public.validate_private_checkin_form(jsonb),public.private_checkin_member(uuid),public.get_private_checkin_editor(uuid,date),public.save_private_checkin_form(uuid,integer,jsonb),public.save_private_checkin(uuid,date,integer,timestamptz,uuid,jsonb) to authenticated;

-- Keep the existing Recent entries editor and older clients consistent with saved
-- snapshots. Entry changes also invalidate a form already open on another device.
create function public.sync_private_checkin_entry() returns trigger
language plpgsql security invoker set search_path='' as $$
declare cid uuid; c public.health_checkins; q jsonb; e public.health_entries; answer jsonb; ids uuid[]:='{}'; keys text[]:='{}';
begin
 if tg_op<>'INSERT' then ids:=array_append(ids,old.checkin_id);select array_append(keys,checkin_key) into keys from public.health_trackers where id=old.tracker_id;end if;
 if tg_op<>'DELETE' then ids:=array_append(ids,new.checkin_id);select array_append(coalesce(keys,'{}'),checkin_key) into keys from public.health_trackers where id=new.tracker_id;end if;
 for cid in select distinct x from unnest(ids) x where x is not null loop
  select * into c from public.health_checkins where id=cid and owner_user_id=auth.uid() for update;
  if c.id is null then continue;end if;
  if c.form_snapshot is not null and c.answers is not null then
   for q in select value from jsonb_array_elements(c.form_snapshot->'form'->'questions') where value->>'id'=any(keys) and (value->>'enabled')::boolean loop
    select h.* into e from public.health_entries h join public.health_trackers t on t.id=h.tracker_id
     where h.checkin_id=cid and h.owner_user_id=c.owner_user_id and h.household_id=c.household_id and t.owner_user_id=c.owner_user_id and t.checkin_key=q->>'id'
     order by h.updated_at desc,h.id limit 1;
    answer:=case when e.id is null then 'null'::jsonb when q->>'kind'='yesno' then to_jsonb(e.value_text='yes') when q->>'kind' in ('number','duration') then to_jsonb(e.value_number) when q->>'kind'='rating' then to_jsonb(e.rating) else to_jsonb(e.value_text) end;
    c.answers:=jsonb_set(c.answers,array[q->>'id'],jsonb_build_object('value',coalesce(answer,'null'::jsonb),'notes',coalesce(e.notes,'')));
   end loop;
  end if;
  update public.health_checkins set answers=c.answers,updated_at=clock_timestamp() where id=cid and owner_user_id=c.owner_user_id;
 end loop;
 return null;
end $$;
revoke all on function public.sync_private_checkin_entry() from public,anon,authenticated;
create trigger private_checkin_entry_sync after insert or update or delete on public.health_entries
 for each row execute function public.sync_private_checkin_entry();
