"""Isolated dashboard + synthetic RPC transport. Never contacts a live backend."""
import json, os, threading
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
root=Path(__file__).resolve().parents[1]
defaults=json.loads((root/'tests/fixtures/checkin-default-form.json').read_text())
class Handler(SimpleHTTPRequestHandler):
 def do_GET(self):
  target=root/self.path.split('?')[0].removeprefix('/openbrain-oauth-ui/')
  if target.is_dir():target=target/'index.html'
  if not target.is_file():self.send_error(404);return
  body=target.read_bytes()
  if target==root/'dashboard/index.html':
   body=body.replace(b'    start();',b'    loadData=async()=>{};renderAll=()=>{};invalidateHealthHistory=()=>{};window.checkinTest={state,openHealthCheckin,saveHealthCheckinForm,openCheckinCustomization,resetCheckinCustomization,renderHealthCheckinCard,renderHealthHistory,openHealthHistoryDetail,aiPageContext,showLogin,historyAnswerValue,formatHealthValue};')
  self.send_response(200);self.send_header('Content-Type','text/html' if target.suffix=='.html' else 'application/octet-stream');self.end_headers();self.wfile.write(body)
 def log_message(self,*args):pass
module='''export function createClient(){return {auth:{
 onAuthStateChange(fn){window.fixtureAuthChanged=fn},
 async getSession(){if(window.holdSession)await new Promise(r=>window.releaseSession=r);return {data:{session:{user:{id:window.fixtureAuthOwner},access_token:'synthetic-token-'+window.fixtureAuthOwner}}}},
 async getUser(token){window.verifiedTokens.push(token);return {data:{user:{id:window.fixtureVerifiedOwner||window.fixtureAuthOwner}}}}
},from(table){throw Error('Unexpected table access '+table)}}}'''
fixture='''window.fixtureAuthOwner='fixture-owner';window.verifiedTokens=[];window.requests=[];window.writes=[];window.fixtureVersion=0;window.fixtureRecord=null;window.fixtureStamp=0;
window.fixtureForm=structuredClone(window.fixtureDefaults);window.fixtureUploadedPhotos=new Map();window.photoRequests=[];
window.fetch=async(url,init)=>{
 if(url==='https://prctfnpbftjepdckwpao.supabase.co/functions/v1/private-checkin-photos'){
  if(init.headers.Authorization!=='Bearer synthetic-token-fixture-owner')throw Error('Wrong pinned photo owner');
  if(init.body instanceof FormData){
   const metadata=JSON.parse(init.body.get('metadata'));const file=init.body.get('photo');photoRequests.push({action:'upload',metadata,bytes:file.size,type:file.type,cache:init.cache});
   fixtureUploadedPhotos.set(metadata.id,{...metadata,file});
   if(window.holdUpload)await new Promise(resolve=>window.releaseUpload=()=>{window.holdUpload=false;resolve()});
   if(window.loseUploadResponse){window.loseUploadResponse=false;throw Error('Synthetic upload interrupted');}
   return {ok:true,json:async()=>({id:metadata.id,owner_user_id:'fixture-owner',ready:true})};
  }
  const body=JSON.parse(init.body);photoRequests.push({action:body.action,id:body.id,cache:init.cache});
  if(window.holdPhoto)await new Promise(resolve=>window.releasePhoto=()=>{window.holdPhoto=false;resolve()});
  const photo=fixtureUploadedPhotos.get(body.id);if(!photo)return {ok:false,json:async()=>({error:'Unavailable'})};
  return {ok:true,blob:async()=>photo.file};
 }

 if(!url.startsWith('https://prctfnpbftjepdckwpao.supabase.co/rest/v1/rpc/'))throw Error('Unexpected fetch '+url);
 const name=url.split('/').at(-1),args=JSON.parse(init.body);requests.push({name,args,headers:init.headers,cache:init.cache,credentials:init.credentials,redirect:init.redirect});
 if(init.headers.Authorization!=='Bearer synthetic-token-fixture-owner'||args.p_household!=='fixture-household')throw Error('Wrong pinned owner/household');
 if(window.holdRpc)await new Promise(r=>window.releaseRpc=()=>{window.holdRpc=false;r()});
 const fail=message=>({ok:false,status:400,json:async()=>({message})});
 if(window.failRpc)return fail('Synthetic unavailable');
 if(name==='get_private_checkin_editor'||name==='get_private_checkin_editor_with_photos')return {ok:true,status:200,json:async()=>structuredClone({owner_user_id:window.foreignResponse?'another-owner':'fixture-owner',household_id:'fixture-household',version:fixtureVersion,form:fixtureForm,defaults:fixtureDefaults,record:fixtureRecord,photos:(fixtureRecord?.photo_ids||[]).map(id=>({id,owner_user_id:'fixture-owner',question_id:window.fixtureUploadedPhotos.get(id).question_id,sort_order:fixtureRecord.photo_ids.indexOf(id)}))})};
 if(name==='save_private_checkin_form'){
  if(args.p_version!==fixtureVersion)return fail('Your check-in form changed on another device. Reload before saving');
  fixtureVersion++;fixtureForm=structuredClone(args.p_form);writes.push({name,args});
  return {ok:true,status:200,json:async()=>structuredClone({owner_user_id:'fixture-owner',household_id:'fixture-household',version:fixtureVersion,form:fixtureForm})};
 }
 if(name==='save_private_checkin'||name==='save_private_checkin_with_photos'){
  if(fixtureRecord?.request===args.p_request_id){
   if(JSON.stringify(fixtureRecord.answers)!==JSON.stringify(args.p_answers))return fail('Different answers for same request');
   return {ok:true,status:200,json:async()=>({saved:true,replayed:true,id:'fixture-checkin',updated_at:fixtureRecord.updated_at})};
  }
  if(args.p_form_version!==(fixtureRecord?.form_version??fixtureVersion))return fail('The questions changed. Reload the check-in before saving');
  if(args.p_updated_at!==(fixtureRecord?.updated_at??null))return fail('This check-in changed on another device. Reload before saving');
  const form=structuredClone(fixtureRecord?.form||fixtureForm);fixtureRecord={id:'fixture-checkin',checkin_date:args.p_date,updated_at:'fixture-stamp-'+(++fixtureStamp),form,form_version:args.p_form_version,answers:structuredClone(args.p_answers),request:args.p_request_id,photo_ids:structuredClone(args.p_photo_ids||[])};
  writes.push({name,args});
  checkinTest.state.healthEntries=Object.entries(args.p_answers).filter(([key,a])=>a.value!==null&&!key.startsWith('custom_')).map(([key,a])=>({owner_user_id:'fixture-owner',household_id:'fixture-household',tracker_id:'tracker-'+key,checkin_id:'fixture-checkin',value_number:typeof a.value==='number'?a.value:null,notes:a.notes}));
  if(window.loseSaveResponse){window.loseSaveResponse=false;throw Error('Synthetic connection lost after save');}
  return {ok:true,status:200,json:async()=>({saved:true,replayed:false,id:'fixture-checkin',updated_at:fixtureRecord.updated_at})};
 }
 throw Error('Unexpected RPC '+name);
};'''
def open_fixture(playwright):
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
 browser=playwright.chromium.launch(headless=True,executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'))
 context=browser.new_context(service_workers='block',timezone_id='America/Denver');page=context.new_page();errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 context.route('https://cdn.jsdelivr.net/**',lambda route:route.fulfill(content_type='text/javascript',body=module))
 context.route('https://prctfnpbftjepdckwpao.supabase.co/**',lambda route:route.abort())
 page.add_init_script('window.fixtureDefaults='+json.dumps(defaults)+';'+fixture)
 page.goto(f'http://127.0.0.1:{server.server_port}/openbrain-oauth-ui/dashboard/');page.wait_for_function('window.checkinTest')
 page.evaluate('''()=>{const s=checkinTest.state;s.user={id:'fixture-owner'};s.member={user_id:'fixture-owner',household_id:'fixture-household'};
 document.getElementById('loginScreen').classList.add('hidden');document.getElementById('app').classList.remove('hidden');}''')
 return server,browser,context,page,errors
def complete_required(page):
 for key,value in [('planned_meals','yes'),('vegetables_fiber','yes'),('protein_target','yes'),('hunger','3'),('energy','3'),('mood','3')]:
  row=page.locator(f'#checkinQuestions input[name="checkin_{key}"][value="{value}"]')
  if row.count():row.check()
def save_answers(page):
 page.locator('#saveHealthCheckin').click();page.wait_for_function('!document.getElementById("saveHealthCheckin").disabled || !document.getElementById("healthCheckinDialog").open')
