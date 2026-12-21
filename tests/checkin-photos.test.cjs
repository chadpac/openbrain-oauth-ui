const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const migration=fs.readdirSync(path.join(root,'supabase/migrations')).find(p=>p.endsWith('_private_checkin_photos.sql'));
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const a=uid(1),b=uid(2),home=uid(3),away=uid(4),draft=uid(5),request=uid(6);
let db,today;
const defaults=JSON.parse(read('tests/fixtures/checkin-default-form.json'));
test('the service worker never handles private API requests or object-URL photo previews',()=>{
 const vm=require('node:vm'),handlers={};
 vm.runInNewContext(read('sw.js'),{URL,self:{location:{origin:'https://chadpac.github.io'},addEventListener:(name,fn)=>handlers[name]=fn},caches:{open:()=>{throw Error('Unexpected private cache access');}},console});
 for(const request of [{method:'GET',url:'blob:https://chadpac.github.io/fixture'},{method:'POST',url:'https://prctfnpbftjepdckwpao.supabase.co/functions/v1/private-checkin-photos'},{method:'GET',url:'https://prctfnpbftjepdckwpao.supabase.co/storage/v1/object/authenticated/private-checkin-photos/x'}])handlers.fetch({request,respondWith:()=>{throw Error('Private request intercepted');}});
});
const values=()=>Object.fromEntries(defaults.questions.map(q=>[q.id,{value:q.required?(q.kind==='choice'?q.options[0]:3):null,notes:''}]));
async function role(name,id,fn){await db.exec('reset role');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id||'']);await db.exec('set role '+name);try{return await fn();}finally{await db.exec('reset role');}}
const asUser=(id,fn)=>role('authenticated',id,fn),service=fn=>role('service_role',null,fn);
const query=async(q,args=[])=>(await db.query(q,args)).rows;
async function rpc(name,args){return (await query('select public.'+name+'('+Object.keys(args).map((k,i)=>k+'=>$'+(i+1)).join(',')+') as result',Object.values(args)))[0].result;}
const save=(ids=[],extra={})=>rpc('save_private_checkin_with_photos',{p_household:home,p_date:today,p_form_version:0,p_updated_at:null,p_request_id:request,p_answers:values(),p_photo_ids:ids,...extra});
const reserve=(id=uid(10),extra={})=>rpc('reserve_private_checkin_photo',{p_owner:a,p_household:home,p_date:today,p_question:'biggest_win',p_form_version:0,p_updated_at:null,p_id:id,p_draft:draft,p_digest:'a'.repeat(64),p_bytes:400,p_width:10,p_height:10,...extra});
async function ready(id=uid(10),extra={}){await service(async()=>{await reserve(id,extra);await query("update health_checkin_photos set status='ready' where id=$1",[id]);});return id;}
before(async()=>{
 db=new PGlite();await db.exec(read('tests/fixtures/checkin-customization-schema.sql'));await db.exec(read('supabase/migrations/20261221040043_customizable_private_checkins.sql'));
 await db.exec("create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,created_at timestamptz default now());alter table storage.objects enable row level security;grant usage on schema auth,private,storage to service_role;grant all on all tables in schema public,auth,storage to service_role;grant execute on all functions in schema public,auth,private to service_role;");
 await db.exec(read('supabase/migrations/'+migration).split('-- BEGIN PHOTO CLEANUP SCHEDULE')[0]);
 await db.exec(`insert into auth.users values('${a}'),('${b}');insert into households values('${home}','UTC'),('${away}','UTC');insert into household_members values('${home}','${a}','admin'),('${home}','${b}','admin');`);
 today=(await query('select current_date::text as day'))[0].day;
});
beforeEach(async()=>db.exec('truncate health_checkin_photos,health_entries,health_checkins,health_trackers,health_checkin_preferences,health_checkin_forms,storage.objects cascade'));
after(async()=>db.close());
test('private bucket, invoker RPCs, authenticated ownership and server-only bytes/reservations',async()=>{
 const bucket=(await query('select * from storage.buckets'))[0];assert.equal(bucket.public,false);assert.equal(Number(bucket.file_size_limit),1048576);
 const id=await ready();
 await asUser(b,async()=>{assert.deepEqual(await query('select id from health_checkin_photos'),[]);assert.deepEqual(await query("update health_checkin_photos set status='deleting' where id=$1 returning id",[id]),[]);});
 await asUser(a,async()=>{await assert.rejects(reserve(),e=>e.code==='42501');await assert.rejects(query('select object_path,content_digest from health_checkin_photos'),e=>e.code==='42501');await assert.rejects(query('select * from storage.objects'),e=>e.code==='42501');await assert.rejects(query("update health_checkin_photos set status='ready' where id=$1",[id]),/not ready/);});
 await role('anon',null,()=>assert.rejects(save(),e=>e.code==='42501'));
 const functions=await query("select prosecdef from pg_proc where proname in('save_private_checkin_with_photos','get_private_checkin_editor_with_photos','reserve_private_checkin_photo','private_checkin_photo_cleanup')");assert.equal(functions.length,4);assert(functions.every(x=>!x.prosecdef));
});
test('several photos attach atomically to the question, keep order and replay without duplication',async()=>{
 const ids=[await ready(uid(10)),await ready(uid(11)),await ready(uid(12))];
 await asUser(a,async()=>{const first=await save(ids);const second=await save(ids);assert(first.saved&&second.replayed);const r=await rpc('get_private_checkin_editor_with_photos',{p_household:home,p_date:today});assert.deepEqual(r.photos.map(x=>x.id),ids);assert(r.photos.every(x=>x.question_id==='biggest_win'&&x.owner_user_id===a));await assert.rejects(save(ids.slice(1)),/different photos/);});
});
test('five per question, twenty total, unique ready IDs, household and question validation',async()=>{
 const ids=[];for(let n=10;n<16;n++)ids.push(await ready(uid(n)));
 await asUser(a,async()=>{for(const p of [ids,[ids[0],ids[0]],[uid(99)]])await assert.rejects(save(p));assert.equal((await query('select id from health_checkins')).length,0);});
 await service(async()=>{await assert.rejects(reserve(uid(20),{p_household:away}),/household/);await assert.rejects(reserve(uid(20),{p_question:'not-a-question'}),/visible/);await assert.rejects(reserve(uid(20),{p_form_version:2}),/changed/);});
});
test('foreign-owner, wrong-date and hidden-question photos cannot be attached',async()=>{
 const id=await ready();await asUser(b,()=>assert.rejects(save([id]),/unavailable/));
 await service(()=>query('update health_checkin_photos set checkin_date=current_date-1 where id=$1',[id]));await asUser(a,()=>assert.rejects(save([id]),/unavailable/));
 await service(()=>query('update health_checkin_photos set checkin_date=current_date where id=$1',[id]));
 const f=structuredClone(defaults);f.questions.find(q=>q.id==='biggest_win').enabled=false;
 await asUser(a,async()=>{await rpc('save_private_checkin_form',{p_household:home,p_version:0,p_form:f});await assert.rejects(save([id],{p_form_version:1}),/hidden/);});
});
test('failed answer/attachment saves preserve the previous answers and photo associations',async()=>{
 const id=await ready();let saved;await asUser(a,async()=>saved=await save([id]));
 await asUser(a,async()=>{const bad=values();bad.hunger.value=null;await assert.rejects(save([],{p_updated_at:saved.updated_at,p_request_id:uid(7),p_answers:bad}));const r=await rpc('get_private_checkin_editor_with_photos',{p_household:home,p_date:today});assert.deepEqual(r.photos.map(x=>x.id),[id]);});
 await db.exec("create function fixture_fail_photo() returns trigger language plpgsql as $$begin if new.status='deleting' then raise exception 'Synthetic photo failure';end if;return new;end$$;create trigger fixture_fail_photo before update on health_checkin_photos for each row execute function fixture_fail_photo()");
 try{await asUser(a,()=>assert.rejects(save([],{p_updated_at:saved.updated_at,p_request_id:uid(7)}),/Synthetic/));assert.equal((await query('select save_request_id from health_checkins'))[0].save_request_id,request);}finally{await db.exec('drop trigger fixture_fail_photo on health_checkin_photos;drop function fixture_fail_photo()');}
});
test('removing saved photos immediately revokes image access and queues delayed Storage deletion',async()=>{
 const id=await ready();await asUser(a,async()=>{const s=await save([id]);await save([],{p_updated_at:s.updated_at,p_request_id:uid(7)});assert.deepEqual((await rpc('get_private_checkin_editor_with_photos',{p_household:home,p_date:today})).photos,[]);const row=(await query('select status,checkin_id from health_checkin_photos where id=$1',[id]))[0];assert.equal(row.status,'deleting');assert.equal(row.checkin_id,null);});
 await service(async()=>{assert.deepEqual(await rpc('private_checkin_photo_cleanup',{}),[]);await query("update health_checkin_photos set delete_after=now()-interval '1 minute' where id=$1",[id]);assert.equal((await rpc('private_checkin_photo_cleanup',{}))[0].id,id);});
});
test('stable upload IDs reject changed content/ownership and cleanup expires staged/orphan objects only',async()=>{
 const id=await ready();await service(async()=>{assert.equal((await reserve()).status,'ready');await assert.rejects(reserve(id,{p_digest:'b'.repeat(64)}),/changed/);await assert.rejects(reserve(id,{p_owner:b}),/changed/);});
 await asUser(a,()=>save([id]));await service(async()=>{
  await reserve(uid(11),{p_updated_at:(await query('select updated_at from health_checkins'))[0].updated_at});await query("update health_checkin_photos set created_at=now()-interval '25 hours' where id=$1",[uid(11)]);
  await query("insert into storage.objects(bucket_id,name,created_at) values('private-checkin-photos','orphan.jpg',now()-interval '25 hours')");const cleanup=await rpc('private_checkin_photo_cleanup',{});assert(cleanup.some(x=>x.object_path==='orphan.jpg'));assert(!cleanup.some(x=>x.id===id));assert.equal((await query('select status from health_checkin_photos where id=$1',[uid(11)]))[0].status,'deleting');
 });
});
