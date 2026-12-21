import jpeg from "npm:jpeg-js@0.4.4";

export const PHOTO_BUCKET="private-checkin-photos";
export const PHOTO_MAX_BYTES=1048576;
const uuid=(s:unknown)=>typeof s==="string"&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
class PhotoError extends Error{constructor(public status:number,message:string){super(message);}}

export function jpegDimensions(bytes:Uint8Array){
 if(bytes.length<4||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)throw new PhotoError(400,"Choose a valid JPEG photo.");
 let pos=2,width=0,height=0;
 while(pos<bytes.length-2){
  if(bytes[pos++]!==255)throw new PhotoError(400,"The photo could not be read.");
  while(bytes[pos]===255)pos++;const marker=bytes[pos++];if(marker===218)break;
  if(marker===216||marker===217||marker===0)throw new PhotoError(400,"The photo could not be read.");
  if(marker===1||marker>=208&&marker<=215)continue;
  const length=(bytes[pos]<<8)|bytes[pos+1];if(length<2||pos+length>bytes.length)throw new PhotoError(400,"The photo is incomplete.");
  if([192,193,194].includes(marker)){height=(bytes[pos+3]<<8)|bytes[pos+4];width=(bytes[pos+5]<<8)|bytes[pos+6];}
  pos+=length;
 }
 if(width<1||height<1||width>1200||height>1200)throw new PhotoError(400,"Resize the photo to at most 1200 pixels on each side.");
 return {width,height};
}

export function sanitizeCheckinPhoto(bytes:Uint8Array){
 if(bytes.length>PHOTO_MAX_BYTES)throw new PhotoError(413,"The prepared photo must be smaller than 1 MB.");
 const dimensions=jpegDimensions(bytes);
 try{
  const decoded=jpeg.decode(bytes,{useTArray:true,maxResolutionInMP:2,maxMemoryUsageInMB:64,tolerantDecoding:false});
  if(decoded.width!==dimensions.width||decoded.height!==dimensions.height)throw new Error("Dimensions changed");
  // Encode only pixels: source EXIF, location, comments and other metadata are omitted.
  const encoded=jpeg.encode({data:decoded.data,width:decoded.width,height:decoded.height},80);
  if(encoded.data.length>PHOTO_MAX_BYTES)throw new PhotoError(413,"The photo is too large. Choose a smaller image.");
  return {...dimensions,bytes:new Uint8Array(encoded.data)};
 }catch(error){if(error instanceof PhotoError)throw error;throw new PhotoError(400,"The photo is damaged or unsupported. Choose another JPEG or PNG.");}
}

async function boundedBody(req:Request,max:number){
 if(Number(req.headers.get("Content-Length"))>max)throw new PhotoError(413,"The photo request is too large.");
 const reader=req.body?.getReader();if(!reader)throw new PhotoError(400,"Missing photo request.");
 const chunks:Uint8Array[]=[];let size=0;
 for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw new PhotoError(413,"The photo request is too large.");}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
async function checked(query:any){const {data,error}=await query;if(error)throw new PhotoError(409,"The photo or check-in changed. Reopen the check-in and try again.");return data;}

export function createCheckinPhotoApi(admin:any,callerFactory:(token:string)=>any){
 return async(req:Request)=>{
  const origin=req.headers.get("Origin");
  const allowed=!origin||origin==="https://chadpac.github.io"||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const cors={"Access-Control-Allow-Origin":allowed?(origin||"https://chadpac.github.io"):"https://chadpac.github.io","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
  const json=(value:unknown,status=200)=>Response.json(value,{status,headers:cors});
  if(!allowed)return json({error:"Origin not allowed."},403);
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors});
  if(req.method!=="POST")return json({error:"Use POST."},405);
  try{
   const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!token)throw new PhotoError(401,"Sign in to use private check-in photos.");
   const multipart=(req.headers.get("Content-Type")||"").startsWith("multipart/form-data;");
   if(!multipart){
    const body=JSON.parse(new TextDecoder().decode(await boundedBody(req,16384)));
    if(body.action==="cleanup"){
     const {data:authorized,error}=await admin.rpc("authorize_open_brain_scheduler",{p_token:token});
     if(error||authorized!==true)throw new PhotoError(401,"Unauthorized.");
     if(body.dry_run===true)return json({ok:true,dry_run:true});
     const items=await checked(admin.rpc("private_checkin_photo_cleanup"));
     if(items.length){
      await checked(admin.storage.from(PHOTO_BUCKET).remove(items.map((x:any)=>x.object_path)));
      const ids=items.map((x:any)=>x.id).filter(Boolean);
      if(ids.length)await checked(admin.from("health_checkin_photos").delete().in("id",ids).eq("status","deleting"));
     }
     return json({ok:true,removed:items.length});
    }
    const {data:auth,error}=await admin.auth.getUser(token);if(error||!uuid(auth?.user?.id))throw new PhotoError(401,"Sign in to use private check-in photos.");
    const owner=auth.user.id,caller=callerFactory(token);
    if(body.action!=="view"||!uuid(body.id))throw new PhotoError(400,"Choose a valid photo.");
    const photo=await checked(caller.from("health_checkin_photos").select("id,owner_user_id,status").eq("id",body.id).eq("owner_user_id",owner).in("status",["ready","attached"]).maybeSingle());
    if(!photo||photo.owner_user_id!==owner)throw new PhotoError(404,"This private photo is unavailable.");
    const file=await checked(admin.storage.from(PHOTO_BUCKET).download(owner+"/"+photo.id+".jpg"));
    return new Response(file,{headers:{...cors,"Content-Type":"image/jpeg","Content-Disposition":"inline; filename=check-in-photo.jpg","Content-Security-Policy":"default-src 'none'; sandbox"}});
   }
   const {data:auth,error}=await admin.auth.getUser(token);if(error||!uuid(auth?.user?.id))throw new PhotoError(401,"Sign in to add private check-in photos.");
   const raw=await boundedBody(req,1100000);
   const form=await new Response(raw,{headers:{"Content-Type":req.headers.get("Content-Type")!}}).formData();
   const data=JSON.parse(String(form.get("metadata")||"{}")),file=form.get("photo");
   if(!uuid(data.id)||!uuid(data.draft_id)||!uuid(data.household_id)||!/^\d{4}-\d{2}-\d{2}$/.test(data.date)||typeof data.question_id!=="string"||!Number.isInteger(data.form_version)||!(file instanceof File)||file.type!=="image/jpeg")throw new PhotoError(400,"Choose a valid check-in photo.");
   const member=await checked(admin.from("household_members").select("user_id").eq("user_id",auth.user.id).eq("household_id",data.household_id).maybeSingle());
   if(!member)throw new PhotoError(403,"Your signed-in household could not be verified.");
   const image=sanitizeCheckinPhoto(new Uint8Array(await file.arrayBuffer()));
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",image.bytes))).map(n=>n.toString(16).padStart(2,"0")).join("");
   const photo=await checked(admin.rpc("reserve_private_checkin_photo",{p_owner:auth.user.id,p_household:data.household_id,p_date:data.date,p_question:data.question_id,p_form_version:data.form_version,p_updated_at:data.updated_at??null,p_id:data.id,p_draft:data.draft_id,p_digest:digest,p_bytes:image.bytes.length,p_width:image.width,p_height:image.height}));
   if(photo.status==="pending"){
    await checked(admin.storage.from(PHOTO_BUCKET).upload(photo.object_path,image.bytes,{contentType:"image/jpeg",cacheControl:"0",upsert:true}));
    const completed=await checked(admin.from("health_checkin_photos").update({status:"ready"}).eq("id",photo.id).eq("owner_user_id",auth.user.id).eq("status","pending").select("id"));
    if(completed.length!==1){
     const concurrent=await checked(admin.from("health_checkin_photos").select("status").eq("id",photo.id).eq("owner_user_id",auth.user.id).maybeSingle());
     if(!concurrent||!["ready","attached"].includes(concurrent.status))throw new PhotoError(409,"The photo upload expired. Choose it again.");
    }
   }
   return json({id:photo.id,owner_user_id:auth.user.id,ready:true});
  }catch(error){
   if(error instanceof PhotoError)return json({error:error.message},error.status);
   if(error instanceof SyntaxError)return json({error:"Invalid photo request."},400);
   return json({error:"The photo could not be processed. Your answers have not been changed; try again."},503);
  }
 };
}
