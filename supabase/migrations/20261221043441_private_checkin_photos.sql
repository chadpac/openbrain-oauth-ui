-- Images are private; only the authenticated Edge API reads/writes object bytes.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('private-checkin-photos','private-checkin-photos',false,1048576,array['image/jpeg']);
create policy checkin_photo_bytes_server_only on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'private-checkin-photos') with check(bucket_id<>'private-checkin-photos');

create table public.health_checkin_photos (
 id uuid primary key,
 owner_user_id uuid not null references auth.users(id) on delete cascade,
 household_id uuid not null references public.households(id) on delete cascade,
 checkin_date date not null,
 question_id text not null check(length(question_id) between 1 and 60),
 checkin_id uuid references public.health_checkins(id) on delete cascade,
 draft_id uuid not null,
 object_path text not null unique,
 content_digest text not null check(content_digest~'^[a-f0-9]{64}$'),
 status text not null default 'pending' check(status in('pending','ready','attached','deleting')),
 sort_order integer not null default 0 check(sort_order between 0 and 19),
 byte_size integer not null check(byte_size between 1 and 1048576),
 width integer not null check(width between 1 and 1200),
 height integer not null check(height between 1 and 1200),
 created_at timestamptz not null default clock_timestamp(),
 delete_after timestamptz,
 check(object_path=owner_user_id::text||'/'||id::text||'.jpg'),
 check((status='attached')=(checkin_id is not null))
);
create index health_checkin_photos_checkin_idx on public.health_checkin_photos(checkin_id,question_id,sort_order);
create index health_checkin_photos_owner_date_idx on public.health_checkin_photos(owner_user_id,checkin_date);
create index health_checkin_photos_household_idx on public.health_checkin_photos(household_id);
alter table public.health_checkin_photos enable row level security;
revoke all on public.health_checkin_photos from public,anon,authenticated;
grant select(id,owner_user_id,household_id,checkin_date,question_id,checkin_id,status,sort_order,width,height,byte_size,created_at) on public.health_checkin_photos to authenticated;
grant update(checkin_id,status,sort_order) on public.health_checkin_photos to authenticated;
grant all on public.health_checkin_photos to service_role;
create policy checkin_photo_read on public.health_checkin_photos for select to authenticated
 using(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()));
create policy checkin_photo_update on public.health_checkin_photos for update to authenticated
 using(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()))
 with check(owner_user_id=(select auth.uid()) and household_id in(select private.my_households()));

alter table public.health_checkins add column photo_save_ids uuid[];

create function public.validate_private_checkin_photo_row() returns trigger
language plpgsql security invoker set search_path='' as $$
declare c public.health_checkins;
begin
 if current_user='authenticated' then
  if tg_op<>'UPDATE' then raise exception 'Use the private photo upload API';end if;
  if (to_jsonb(new)-array['checkin_id','status','sort_order','delete_after']) is distinct from (to_jsonb(old)-array['checkin_id','status','sort_order','delete_after']) then raise exception 'Uploaded photo metadata is immutable';end if;
  if not (old.status in('ready','attached') and new.status in('attached','deleting')) then raise exception 'This photo is not ready to attach';end if;
  if new.status='attached' then
   select * into c from public.health_checkins where id=new.checkin_id and owner_user_id=new.owner_user_id and household_id=new.household_id and checkin_date=new.checkin_date;
   if c.id is null or not (new.id=any(coalesce(c.photo_save_ids,'{}'))) or not exists(select 1 from jsonb_array_elements(c.form_snapshot->'form'->'questions') q where q->>'id'=new.question_id and (q->>'enabled')::boolean) then raise exception 'Save the photo with its own check-in question';end if;
  end if;
 end if;
 if new.status='deleting' then new.checkin_id:=null;new.delete_after:=coalesce(new.delete_after,clock_timestamp()+interval '10 minutes');end if;
 return new;
end $$;
revoke all on function public.validate_private_checkin_photo_row() from public,anon,authenticated;
create trigger checkin_photo_validate before insert or update on public.health_checkin_photos for each row execute function public.validate_private_checkin_photo_row();

create function public.get_private_checkin_editor_with_photos(p_household uuid,p_date date) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; photos jsonb;
begin
 result:=public.get_private_checkin_editor(p_household,p_date);
 select coalesce(jsonb_agg(jsonb_build_object('id',id,'question_id',question_id,'sort_order',sort_order,'owner_user_id',owner_user_id) order by sort_order),'[]') into photos
 from public.health_checkin_photos where owner_user_id=auth.uid() and household_id=p_household and checkin_date=p_date and status='attached';
 return result||jsonb_build_object('photos',photos);
end $$;

create function public.save_private_checkin_with_photos(p_household uuid,p_date date,p_form_version integer,p_updated_at timestamptz,p_request_id uuid,p_answers jsonb,p_photo_ids uuid[]) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare me uuid; c public.health_checkins; config jsonb; result jsonb; photo record; pid uuid; n integer:=0;
begin
 me:=public.private_checkin_member(p_household);
 if p_photo_ids is null or cardinality(p_photo_ids)>20 or (select count(distinct x) from unnest(p_photo_ids) x)<>cardinality(p_photo_ids) then raise exception 'Choose at most 20 photos per check-in, without duplicates';end if;
 perform pg_advisory_xact_lock(hashtextextended('health-form:'||me::text,0));
 perform pg_advisory_xact_lock(hashtextextended('health-answer:'||me::text||':'||p_date::text,0));
 perform pg_advisory_xact_lock(hashtextextended('health-photos:'||me::text||':'||p_date::text,0));
 select * into c from public.health_checkins where owner_user_id=me and household_id=p_household and checkin_date=p_date for update;
 if c.save_request_id=p_request_id and coalesce(c.photo_save_ids,'{}') is distinct from p_photo_ids then raise exception 'This save request already has different photos. Reopen to verify the saved check-in';end if;
 config:=coalesce(c.form_snapshot->'form',case when c.id is not null then public.default_private_checkin_form() else (select form from public.health_checkin_forms where owner_user_id=me and household_id=p_household) end,public.default_private_checkin_form());
 foreach pid in array p_photo_ids loop
  select id,checkin_id,question_id into photo from public.health_checkin_photos where id=pid and owner_user_id=me and household_id=p_household and checkin_date=p_date and status in('ready','attached') for update;
  if photo.id is null or (photo.checkin_id is not null and photo.checkin_id is distinct from c.id) then raise exception 'A photo is unavailable. Reopen the check-in to verify it';end if;
  if not exists(select 1 from jsonb_array_elements(config->'questions') q where q->>'id'=photo.question_id and (q->>'enabled')::boolean) then raise exception 'A photo belongs to a hidden or changed question';end if;
 end loop;
 if exists(select 1 from public.health_checkin_photos where id=any(p_photo_ids) group by question_id having count(*)>5) then raise exception 'Choose at most five photos for each question';end if;
 result:=public.save_private_checkin(p_household,p_date,p_form_version,p_updated_at,p_request_id,p_answers);
 if (result->>'replayed')::boolean then return result;end if;
 update public.health_checkins set photo_save_ids=p_photo_ids where id=(result->>'id')::uuid and owner_user_id=me returning * into c;
 update public.health_checkin_photos set status='deleting',checkin_id=null where checkin_id=c.id and owner_user_id=me and not (id=any(p_photo_ids));
 foreach pid in array p_photo_ids loop
  update public.health_checkin_photos set status='attached',checkin_id=c.id,sort_order=n where id=pid and owner_user_id=me;n:=n+1;
 end loop;
 return result;
end $$;

-- Service-only reservations have stable IDs/digests for interrupted-upload retry.
create function public.reserve_private_checkin_photo(p_owner uuid,p_household uuid,p_date date,p_question text,p_form_version integer,p_updated_at timestamptz,p_id uuid,p_draft uuid,p_digest text,p_bytes integer,p_width integer,p_height integer) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c public.health_checkins; f public.health_checkin_forms; config jsonb; photo public.health_checkin_photos; version integer;
begin
 if p_owner is null or not exists(select 1 from public.household_members where user_id=p_owner and household_id=p_household) then raise exception 'Your signed-in household could not be verified';end if;
 if p_date is null or abs(p_date-(now() at time zone coalesce((select timezone from public.households where id=p_household),'America/Denver'))::date)>1 then raise exception 'Photos can be added to the current local check-in only';end if;
 if p_id is null or p_draft is null then raise exception 'Invalid photo request';end if;
 perform pg_advisory_xact_lock(hashtextextended('health-photos:'||p_owner::text||':'||p_date::text,0));
 select * into c from public.health_checkins where owner_user_id=p_owner and household_id=p_household and checkin_date=p_date;
 select * into f from public.health_checkin_forms where owner_user_id=p_owner and household_id=p_household;
 config:=coalesce(c.form_snapshot->'form',case when c.id is not null then public.default_private_checkin_form() else f.form end,public.default_private_checkin_form());
 version:=case when c.id is not null then coalesce((c.form_snapshot->>'version')::int,0) else coalesce(f.version,0) end;
 if p_form_version is distinct from version or p_updated_at is distinct from c.updated_at then raise exception 'The check-in changed. Reopen before adding photos';end if;
 if not exists(select 1 from jsonb_array_elements(config->'questions') q where q->>'id'=p_question and (q->>'enabled')::boolean) then raise exception 'Choose a visible check-in question';end if;
 select * into photo from public.health_checkin_photos where id=p_id for update;
 if photo.id is not null then
  if photo.owner_user_id<>p_owner or photo.household_id<>p_household or photo.checkin_date<>p_date or photo.question_id<>p_question or photo.draft_id<>p_draft or photo.content_digest<>p_digest or photo.status='deleting' then raise exception 'Photo request changed or expired. Choose the photo again';end if;
 else
  if (select count(*) from public.health_checkin_photos where owner_user_id=p_owner and checkin_date=p_date and status in('pending','ready'))>=40 then raise exception 'Too many unsaved photos. Discard unused photos or try again after cleanup';end if;
  insert into public.health_checkin_photos(id,owner_user_id,household_id,checkin_date,question_id,draft_id,object_path,content_digest,byte_size,width,height)
   values(p_id,p_owner,p_household,p_date,p_question,p_draft,p_owner::text||'/'||p_id::text||'.jpg',p_digest,p_bytes,p_width,p_height) returning * into photo;
 end if;
 return jsonb_build_object('id',photo.id,'object_path',photo.object_path,'status',photo.status);
end $$;

create function public.private_checkin_photo_cleanup() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
 update public.health_checkin_photos set status='deleting' where checkin_id is null and status in('pending','ready') and created_at<now()-interval '24 hours';
 select coalesce(jsonb_agg(x),'[]') into result from (
  select id,object_path from public.health_checkin_photos where status='deleting' and delete_after<now() order by delete_after limit 100
 ) x;
 -- Cascading owner/check-in deletion may leave only an object; remove it via the Storage API.
 select result||coalesce(jsonb_agg(x),'[]') into result from (
  select null::uuid as id,name as object_path from storage.objects s where bucket_id='private-checkin-photos' and created_at<now()-interval '24 hours'
   and not exists(select 1 from public.health_checkin_photos p where p.object_path=s.name) limit 100
 ) x;
 return result;
end $$;

revoke all on function public.get_private_checkin_editor_with_photos(uuid,date),public.save_private_checkin_with_photos(uuid,date,integer,timestamptz,uuid,jsonb,uuid[]),public.reserve_private_checkin_photo(uuid,uuid,date,text,integer,timestamptz,uuid,uuid,text,integer,integer,integer),public.private_checkin_photo_cleanup() from public,anon,authenticated;
grant execute on function public.get_private_checkin_editor_with_photos(uuid,date),public.save_private_checkin_with_photos(uuid,date,integer,timestamptz,uuid,jsonb,uuid[]) to authenticated;
grant execute on function public.reserve_private_checkin_photo(uuid,uuid,date,text,integer,timestamptz,uuid,uuid,text,integer,integer,integer),public.private_checkin_photo_cleanup() to service_role;

grant execute on function public.default_private_checkin_form() to service_role;

-- BEGIN PHOTO CLEANUP SCHEDULE (hosted only)
select cron.schedule('cleanup-private-checkin-photos','17 * * * *',$job$
 select net.http_post(
  url:='https://prctfnpbftjepdckwpao.supabase.co/functions/v1/private-checkin-photos',
  headers:=jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||
   (select decrypted_secret from vault.decrypted_secrets where name='open_brain_scheduler_token' limit 1)),
  body:='{"action":"cleanup"}'::jsonb,timeout_milliseconds:=30000);
$job$);
