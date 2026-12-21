import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import { createCheckinPhotoApi } from "../_shared/checkin-photos.ts";
const url=Deno.env.get("SUPABASE_URL")!;
const options={auth:{persistSession:false,autoRefreshToken:false}};
const admin=createClient(url,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,options);
Deno.serve(createCheckinPhotoApi(admin,token=>createClient(url,Deno.env.get("SUPABASE_ANON_KEY")!,{...options,global:{headers:{Authorization:"Bearer "+token}}})));
