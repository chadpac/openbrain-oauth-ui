import { strict as assert } from "node:assert";
import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import jpeg from "npm:jpeg-js@0.4.4";
import { createCheckinPhotoApi,jpegDimensions,sanitizeCheckinPhoto,PHOTO_BUCKET } from "../supabase/functions/_shared/checkin-photos.ts";
const uid=(n:number)=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const owner=uid(1),other=uid(2),house=uid(3),id=uid(4),draft=uid(5);
const pixels=new Uint8Array(16).fill(180);
const fixtureJpeg=()=>new Uint8Array(jpeg.encode({data:pixels,width:2,height:2},80).data);
function setup(){
 const state={calls:[] as any[],row:null as any,bytes:null as Uint8Array|null,authOwner:owner,failUpload:false,failComplete:false,cleanup:[] as any[]};
 const transport:typeof fetch=async(input,init)=>{
  const req=new Request(input,init),u=new URL(req.url);assert.equal(u.hostname,"photos-fixture.supabase.co");
  const auth=req.headers.get("authorization");state.calls.push({path:u.pathname,method:req.method,auth,query:u.search});
  const json=(data:any,status=200)=>Response.json(data,{status});
  if(u.pathname==="/auth/v1/user")return auth==="Bearer caller-jwt"?json({id:state.authOwner}):json({message:"Invalid JWT"},401);
  if(u.pathname==="/rest/v1/household_members")return json([{user_id:owner}]);
  if(u.pathname==="/rest/v1/rpc/reserve_private_checkin_photo"){
   assert.equal(auth,"Bearer service-key");const p=await req.json();assert.equal(p.p_owner,owner);assert.equal(p.p_question,"biggest_win");
   if(!state.row)state.row={id:p.p_id,owner_user_id:owner,status:"pending",object_path:owner+"/"+id+".jpg"};
   return json(state.row);
  }
  if(u.pathname==="/rest/v1/rpc/authorize_open_brain_scheduler")return json((await req.json()).p_token==="scheduler-token");
  if(u.pathname==="/rest/v1/rpc/private_checkin_photo_cleanup")return json(state.cleanup);
  if(u.pathname==="/rest/v1/health_checkin_photos"){
   if(req.method==="PATCH"){
    assert.equal(auth,"Bearer service-key");if(state.failComplete)return json({message:"Synthetic database failure"},503);state.row.status="ready";return json([{id}]);
   }
   if(req.method==="DELETE"){assert.equal(auth,"Bearer service-key");assert.equal(u.searchParams.get("status"),"eq.deleting");return new Response(null,{status:204});}
   assert.equal(auth,"Bearer caller-jwt");assert.equal(u.searchParams.get("owner_user_id"),"eq."+state.authOwner);
   return json(state.row?.owner_user_id===state.authOwner&&["ready","attached"].includes(state.row.status)?[state.row]:[]);
  }
  if(u.pathname==="/storage/v1/object/"+PHOTO_BUCKET+"/"+owner+"/"+id+".jpg"){
   assert.equal(auth,"Bearer service-key");if(state.failUpload)return json({error:"Synthetic Storage failure"},503);state.bytes=new Uint8Array(await req.arrayBuffer());return json({Key:state.row.object_path,Id:id});
  }
  if(u.pathname==="/storage/v1/object/authenticated/"+PHOTO_BUCKET+"/"+owner+"/"+id+".jpg"){assert.equal(auth,"Bearer service-key");return new Response(state.bytes?new Uint8Array(state.bytes):null,{headers:{"Content-Type":"image/jpeg"}});}
  if(u.pathname==="/storage/v1/object/"+PHOTO_BUCKET){assert.equal(auth,"Bearer service-key");assert.deepEqual((await req.json()).prefixes,state.cleanup.map(x=>x.object_path));return json([]);}
  throw Error("Unexpected fixture request "+req.method+" "+u.pathname);
 };
 const options={auth:{persistSession:false,autoRefreshToken:false},global:{fetch:transport}};
 const admin=createClient("https://photos-fixture.supabase.co","service-key",options);
 const api=createCheckinPhotoApi(admin,token=>createClient("https://photos-fixture.supabase.co","publishable-key",{...options,global:{...options.global,headers:{Authorization:"Bearer "+token}}}));
 const request=(body:BodyInit,token="caller-jwt",type?:string)=>api(new Request("https://edge-fixture.invalid",{method:"POST",headers:{Authorization:"Bearer "+token,Origin:"https://chadpac.github.io",...(type?{"Content-Type":type}:{})},body}));
 const upload=(bytes=fixtureJpeg(),type="image/jpeg")=>{const body=new FormData();body.set("metadata",JSON.stringify({id,draft_id:draft,household_id:house,date:"2026-12-21",question_id:"biggest_win",form_version:0,updated_at:null}));body.set("photo",new Blob([bytes],{type}),"private-original-name.jpg");return request(body);};
 return {state,api,request,upload};
}
Deno.test("JPEG validation bounds decoded dimensions, rejects malformed files and strips location metadata",()=>{
 const raw:any={data:pixels,width:2,height:2,exifBuffer:new Uint8Array(new TextEncoder().encode("Exif\0\0GPS PRIVATE LOCATION"))};
 const input=new Uint8Array(jpeg.encode(raw,80).data);assert(new TextDecoder().decode(input).includes("PRIVATE LOCATION"));
 const clean=sanitizeCheckinPhoto(input);assert.equal(clean.width,2);assert(!new TextDecoder().decode(clean.bytes).includes("PRIVATE LOCATION"));assert.deepEqual(jpegDimensions(clean.bytes),{width:2,height:2});
 for(const data of [new Uint8Array([1,2,3]),input.subarray(0,input.length-2),new Uint8Array(1048577)])assert.throws(()=>sanitizeCheckinPhoto(data));
 const oversized=fixtureJpeg();const offset=oversized.findIndex((v,i)=>v===255&&oversized[i+1]===192);oversized[offset+5]=255;oversized[offset+6]=255;assert.throws(()=>sanitizeCheckinPhoto(oversized),/1200/);
});
Deno.test("upload verifies the caller, stores only canonical JPEG and retries one stable photo ID",async()=>{
 const {state,upload}=setup();let r=await upload();assert.equal(r.status,200);assert.equal((await r.json()).id,id);assert.equal(state.row.status,"ready");assert(state.bytes);assert.equal(state.row.object_path,owner+"/"+id+".jpg");
 const uploads=state.calls.filter(x=>x.path.startsWith("/storage/")).length;r=await upload();assert.equal(r.status,200);assert.equal(state.calls.filter(x=>x.path.startsWith("/storage/")).length,uploads);
});
Deno.test("protected downloads use caller RLS, never a public/signed URL, and forbid another owner",async()=>{
 const {state,request,upload}=setup();await upload();let r=await request(JSON.stringify({action:"view",id}),"caller-jwt","application/json");assert.equal(r.status,200);assert.equal(r.headers.get("Cache-Control"),"no-store");assert.equal(r.headers.get("Content-Type"),"image/jpeg");assert.equal(r.headers.get("X-Content-Type-Options"),"nosniff");assert((await r.arrayBuffer()).byteLength>0);
 state.authOwner=other;const before=state.calls.filter(x=>x.path.startsWith("/storage/")).length;r=await request(JSON.stringify({action:"view",id}),"caller-jwt","application/json");assert.equal(r.status,404);assert.equal(state.calls.filter(x=>x.path.startsWith("/storage/")).length,before);
});
Deno.test("anonymous/invalid callers and malformed, oversized or non-image requests cannot upload",async()=>{
 const {state,api,request,upload}=setup();assert.equal((await request(JSON.stringify({action:"view",id}),"bad-token","application/json")).status,401);
 assert.equal((await api(new Request("https://edge-fixture.invalid",{method:"POST",body:"{}"}))).status,401);
 assert.equal((await upload(new TextEncoder().encode("<svg onload=alert(1)>"),"image/svg+xml")).status,400);
 assert.equal((await upload(new Uint8Array([255,216,0,0,255,217]))).status,400);
 assert.equal((await request(new Uint8Array(1100001),"caller-jwt","multipart/form-data; boundary=x")).status,413);
 assert(!state.calls.some(x=>x.path.startsWith("/storage/")));
});
Deno.test("failed Storage/completion operations are retryable and never claim a saved answer",async()=>{
 const {state,upload}=setup();state.failUpload=true;assert.equal((await upload()).status,409);assert.equal(state.row.status,"pending");state.failUpload=false;state.failComplete=true;assert.equal((await upload()).status,409);state.failComplete=false;assert.equal((await upload()).status,200);
});
Deno.test("cleanup requires the scheduler token and removes only its claimed paths",async()=>{
 const {state,request}=setup();let r=await request(JSON.stringify({action:"cleanup"}),"caller-jwt","application/json");assert.equal(r.status,401);assert(!state.calls.some(x=>x.path==="/rest/v1/rpc/private_checkin_photo_cleanup"));
 state.cleanup=[{id,object_path:owner+"/"+id+".jpg"}];r=await request(JSON.stringify({action:"cleanup"}),"scheduler-token","application/json");assert.equal(r.status,200);assert.equal((await r.json()).removed,1);
});
