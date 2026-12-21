const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const root=path.join(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
const defaults=JSON.parse(read('tests/fixtures/checkin-default-form.json'));
const a='00000000-0000-4000-8000-000000000001',b='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003',home='00000000-0000-4000-8000-000000000004',away='00000000-0000-4000-8000-000000000005';
const uid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
let db,today;
const clone=()=>structuredClone(defaults);
const custom=(kind='text',extra={})=>({id:'custom_'+uid(90),label:'Private custom question',help:'Fixture only',kind,enabled:true,required:false,unit:'',min:null,max:null,step:null,options:[],notes:false,...extra});
before(async()=>{
 db=new PGlite();await db.exec(read('tests/fixtures/checkin-customization-schema.sql'));
 await db.exec(read('supabase/migrations/20261221033835_customizable_private_checkins.sql'));
 await db.exec(`insert into auth.users values('${a}'),('${b}'),('${other}');insert into households values('${home}','UTC'),('${away}','UTC');insert into household_members values('${home}','${a}','admin'),('${home}','${b}','admin'),('${away}','${other}','admin');`);
 today=(await db.query('select current_date::text as value')).rows[0].value;
});
beforeEach(async()=>db.exec('reset role;truncate health_entries,health_checkins,health_trackers,health_checkin_preferences,health_checkin_forms cascade'));
after(async()=>db.close());
async function asUser(id,fn){await db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);await db.exec('set role authenticated');try{return await fn();}finally{await db.exec('reset role');}}
async function rpc(name,args){return (await db.query('select public.'+name+'('+Object.keys(args).map((k,i)=>k+'=>$'+(i+1)).join(',')+') as value',Object.values(args))).rows[0].value;}
const get=(house=home)=>rpc('get_private_checkin_editor',{p_household:house,p_date:today});
const form=(p,version=0,house=home)=>rpc('save_private_checkin_form',{p_household:house,p_version:version,p_form:p});
const values=(p=defaults)=>Object.fromEntries(p.questions.filter(q=>q.enabled).map(q=>[q.id,{value:q.required?(q.kind==='choice'?q.options[0]:q.kind==='rating'?q.min:'Fixture'):null,notes:''}]));
const save=(answers,{version=0,updated=null,id=uid(30),house=home}={})=>rpc('save_private_checkin',{p_household:house,p_date:today,p_form_version:version,p_updated_at:updated,p_request_id:id,p_answers:answers});

test('default form has all eleven original questions and is read without seeding user records',async()=>{
 await asUser(a,async()=>{const r=await get();assert.deepEqual(r.form,defaults);assert.equal(r.version,0);assert.equal(r.record,null);assert.equal((await db.query('select count(*)::int as n from health_checkin_forms')).rows[0].n,0);});
});
test('question edits, ordering, optional/hidden flags and personal reminder controls save together',async()=>{
 const f=clone();f.title='My nightly review';f.questions[0].label='My own wording';f.questions[0].required=false;f.questions[1].enabled=false;f.questions.reverse();f.questions.push(custom());f.reminder_enabled=false;f.reminder_time='20:15';f.water_target_oz=64;
 await asUser(a,async()=>{const s=await form(f);assert.equal(s.version,1);assert.deepEqual((await get()).form,f);const p=(await db.query('select * from health_checkin_preferences')).rows[0];assert.equal(p.enabled,false);assert.equal(p.reminder_time,'20:15:00');assert.equal(Number(p.water_target_oz),64);});
});
test('another household administrator cannot read or modify a private form or saved answers',async()=>{
 await asUser(a,async()=>{await form(clone());await save(values(),{version:1});});
 await asUser(b,async()=>{assert.equal((await get()).record,null);assert.equal((await db.query('select * from health_checkin_forms')).rows.length,0);assert.equal((await db.query('select * from health_checkins')).rows.length,0);assert.equal((await db.query('update health_checkin_forms set form=$1 where owner_user_id=$2 returning *',[defaults,a])).rows.length,0);await assert.rejects(db.query('insert into health_checkin_forms(owner_user_id,household_id,form) values($1,$2,$3)',[a,home,defaults]),e=>e.code==='42501');});
 await asUser(other,()=>assert.rejects(get(home),/household/));
});
test('anonymous RPC/table access is denied and functions use invoker rights with an empty search path',async()=>{
 await db.exec('set role anon');try{await assert.rejects(get(),e=>e.code==='42501');await assert.rejects(db.query('select * from health_checkin_forms'),e=>e.code==='42501');}finally{await db.exec('reset role');}
 const rows=(await db.query("select prosecdef,proconfig from pg_proc where pronamespace='public'::regnamespace and proname in ('get_private_checkin_editor','save_private_checkin_form','save_private_checkin')")).rows;assert.equal(rows.length,3);assert(rows.every(r=>!r.prosecdef&&r.proconfig.some(v=>v.startsWith('search_path='))));
});
test('invalid schemas, duplicate question IDs, original metric type changes and empty forms are rejected',async()=>{
 const invalid=[];let f=clone();f.questions.push({...f.questions[0]});invalid.push(f);f=clone();f.questions[3].kind='text';invalid.push(f);f=clone();f.questions.forEach(q=>q.enabled=false);invalid.push(f);f=clone();f.questions.pop();invalid.push(f);f=clone();f.reminder_time='24:00';invalid.push(f);f=clone();f.water_target_oz=0;invalid.push(f);f=clone();f.questions.push(custom('choice',{options:['Same','Same']}));invalid.push(f);f=clone();f.questions.push(custom('number',{min:10,max:0,step:1}));invalid.push(f);
 await asUser(a,async()=>{for(const p of invalid)await assert.rejects(form(p));assert.equal((await get()).version,0);});
});
test('stale form saves cannot overwrite another device and direct writes still validate/increment versions',async()=>{
 await asUser(a,async()=>{await form(clone());await assert.rejects(form(clone(),0),/another device/);await assert.rejects(db.query('update health_checkin_forms set form=$1',[{...defaults,title:''}]));await db.query('update health_checkin_forms set form=$1',[{...defaults,title:'Changed directly'}]);assert.equal((await get()).version,2);});
});
test('all six custom answer types save privately while built-in entries still feed existing trends',async()=>{
 const f=clone();f.questions.push(custom('text'),custom('number',{id:'custom_'+uid(91),min:0,max:100,step:0.5,unit:'cups'}),custom('yesno',{id:'custom_'+uid(92)}),custom('choice',{id:'custom_'+uid(93),options:['A','B']}),custom('rating',{id:'custom_'+uid(94),min:0,max:10,step:1}),custom('duration',{id:'custom_'+uid(95),min:0,max:24,step:null,unit:'hours'}));
 const v=values(f);const vs=['A private note',2.5,false,'B',10,7.5];f.questions.slice(-6).forEach((q,i)=>v[q.id]={value:vs[i],notes:''});v.sleep={value:7.5,notes:''};v.water={value:0,notes:''};
 await asUser(a,async()=>{await form(f);const s=await save(v,{version:1});assert(s.saved);const r=await get();assert.deepEqual(r.record.answers,v);assert.deepEqual(r.record.form,f);const rows=(await db.query('select e.*,t.checkin_key from health_entries e join health_trackers t on t.id=e.tracker_id')).rows;assert.equal(Number(rows.find(x=>x.checkin_key==='sleep').value_number),7.5);assert.equal(Number(rows.find(x=>x.checkin_key==='water').value_number),0);assert(rows.every(x=>x.owner_user_id===a&&!x.checkin_key.startsWith('custom_')));});
});
test('required, choice, range, step, rating and duration validation fails before replacing answers',async()=>{
 await asUser(a,async()=>{const v=values();await save(v);const before=(await get()).record;for(const bad of [{...v,hunger:{value:null,notes:''}},{...v,planned_meals:{value:'not an option',notes:''}},{...v,water:{value:301,notes:''}},{...v,water:{value:1.5,notes:''}},{...v,mood:{value:1.2,notes:''}},{...v,sleep:{value:24.1,notes:''}},{...v,unknown:{value:'extra',notes:''}}])await assert.rejects(save(bad,{updated:before.updated_at,id:uid(31)}));assert.deepEqual((await get()).record,before);});
});
test('identical interrupted retries reuse one save; changed requests and stale record edits are rejected',async()=>{
 await asUser(a,async()=>{const v=values();const first=await save(v),second=await save(v);assert.equal(first.id,second.id);assert.equal(second.replayed,true);assert.equal((await db.query('select count(*)::int as n from health_checkins')).rows[0].n,1);await assert.rejects(save({...v,sleep:{value:8,notes:''}}),/different answers/);const next=await save({...v,sleep:{value:8,notes:''}},{updated:first.updated_at,id:uid(32)});await assert.rejects(save(v,{updated:first.updated_at,id:uid(33)}),/another device/);assert.notEqual(next.updated_at,first.updated_at);});
});
test('saved forms keep original labels/types when the current customization changes',async()=>{
 await asUser(a,async()=>{await form(clone());await save(values(),{version:1});const f=clone();f.questions[0].label='New future wording';f.questions[0].enabled=false;await form(f,1);const r=await get();assert.equal(r.form.questions[0].label,'New future wording');assert.equal(r.record.form.questions[0].label,defaults.questions[0].label);assert.equal(r.record.form.questions[0].enabled,true);assert.equal((await save(values(),{version:1})).replayed,true);});
});
test('new check-ins reject an outdated form version',async()=>{
 await asUser(a,async()=>{await form(clone());await assert.rejects(save(values(),{version:0}),/questions changed/);assert.equal((await get()).record,null);});
});
test('legacy answers and additional metrics survive the first atomic customized edit',async()=>{
 await db.query('insert into health_checkins(id,owner_user_id,household_id,checkin_date) values($1,$2,$3,$4)',[uid(50),a,home,today]);
 await db.query("insert into health_trackers(id,owner_user_id,household_id,name,value_kind,checkin_key) values($1,$2,$3,'Sleep','number','sleep'),($4,$2,$3,'Extra private metric','text',null)",[uid(51),a,home,uid(52)]);
 await db.query('insert into health_entries(tracker_id,owner_user_id,household_id,checkin_id,value_number,value_text,notes) values($1,$2,$3,$4,7.33,null,null),($5,$2,$3,$4,null,\'Extra answer\',\'Keep this\')',[uid(51),a,home,uid(50),uid(52)]);
 await asUser(a,async()=>{const r=await get();assert.equal(r.record.answers.sleep.value,7.33);const v=values();v.sleep={value:7.33,notes:''};await save(v,{updated:r.record.updated_at,id:uid(53)});assert.equal((await db.query("select value_text from health_entries where tracker_id=$1",[uid(52)])).rows[0].value_text,'Extra answer');assert.equal((await get()).record.answers.sleep.value,7.33);});
});
test('a downstream insert failure rolls back the snapshot and every original entry',async()=>{
 await asUser(a,async()=>{await save(values());});const before=await asUser(a,get);
 await db.exec("create function public.fixture_fail_answer() returns trigger language plpgsql as $$begin if new.notes='force failure' then raise exception 'Synthetic write failure'; end if;return new;end$$;create trigger fixture_fail_answer before insert on health_entries for each row execute function fixture_fail_answer()");
 try{await asUser(a,async()=>{const v=values();v.workout={value:true,notes:'force failure'};await assert.rejects(save(v,{updated:before.record.updated_at,id:uid(70)}),/Synthetic/);assert.deepEqual((await get()).record,before.record);});}finally{await db.exec('drop trigger fixture_fail_answer on health_entries;drop function fixture_fail_answer()');}
});
test('existing entry edits/deletion update snapshots and reject stale open check-ins without losing custom answers',async()=>{
 const f=clone();f.questions.push(custom());const v=values(f);v[custom().id]={value:'Keep my private custom answer',notes:''};v.sleep={value:7.5,notes:''};
 await asUser(a,async()=>{
  await form(f);await save(v,{version:1});const before=(await get()).record;
  const e=(await db.query("select h.id from health_entries h join health_trackers t on t.id=h.tracker_id where t.checkin_key='sleep'")).rows[0];
  await db.query("update health_entries set value_number=8.25,notes='Edited in Recent entries',updated_at=clock_timestamp() where id=$1",[e.id]);
  let r=(await get()).record;assert.equal(r.answers.sleep.value,8.25);assert.equal(r.answers.sleep.notes,'Edited in Recent entries');assert.equal(r.answers[custom().id].value,v[custom().id].value);
  await assert.rejects(save(v,{version:1,updated:before.updated_at,id:uid(80)}),/another device/);
  await db.query('delete from health_entries where id=$1',[e.id]);r=(await get()).record;assert.equal(r.answers.sleep.value,null);assert.equal(r.answers[custom().id].value,v[custom().id].value);
 });
});
test('reminder settings retain delivery markers, and older check-in/standalone entries are untouched by customization',async()=>{
 await db.query('insert into health_checkin_preferences(owner_user_id,household_id,last_reminder_on) values($1,$2,current_date)',[a,home]);
 await db.query("insert into health_trackers(id,owner_user_id,household_id,name,value_kind) values($1,$2,$3,'Standalone','number')",[uid(81),a,home]);
 await db.query('insert into health_entries(id,tracker_id,owner_user_id,household_id,value_number) values($1,$2,$3,$4,42)',[uid(82),uid(81),a,home]);
 await asUser(a,async()=>{await form(clone());assert.equal((await db.query('select last_reminder_on::text as day from health_checkin_preferences')).rows[0].day,today);assert.equal(Number((await db.query('select value_number from health_entries where id=$1',[uid(82)])).rows[0].value_number),42);});
});
test('a new snapshot uses existing personal reminder/water preferences even before a form is customized',async()=>{
 await db.query("insert into health_checkin_preferences(owner_user_id,household_id,water_target_oz,reminder_time,enabled) values($1,$2,64,'20:15',false)",[a,home]);
 await asUser(a,async()=>{const opened=await get();await save(values());const saved=(await get()).record;assert.deepEqual(saved.form,opened.form);assert.equal(saved.form.water_target_oz,64);assert.equal(saved.form.reminder_enabled,false);});
});
