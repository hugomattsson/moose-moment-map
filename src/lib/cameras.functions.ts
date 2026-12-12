import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
const cameraSchema=z.object({name:z.string().trim().min(1).max(80),lat:z.number().min(-85).max(85),lng:z.number().min(-180).max(180),bearing_deg:z.number().min(0).lt(360),fov_deg:z.number().min(10).max(160),range_m:z.number().min(10).max(500),is_public_location:z.boolean()});
export const listCameras=createServerFn({method:'GET'}).middleware([requireSupabaseAuth]).handler(async({context})=>{const {data,error}=await context.supabase.from('cameras').select('id,name,lat,lng,bearing_deg,fov_deg,range_m,is_public_location,active,created_at').eq('owner_id',context.userId).order('created_at',{ascending:false});if(error)throw new Error('Cameras could not load.');return {cameras:data??[]};});
export const registerCamera=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(cameraSchema).handler(async({context,data})=>{
 const token=[...crypto.getRandomValues(new Uint8Array(32))].map(b=>b.toString(16).padStart(2,'0')).join('');const {hashToken}=await import('./verify-report.server');const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const {data:camera,error}=await supabaseAdmin.from('cameras').insert({...data,owner_id:context.userId,ingest_token:await hashToken(token),active:true}).select('id').single();if(error)throw new Error('Camera could not be registered.');return {id:camera.id,token};
});
export const setCameraActive=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({id:z.uuid(),active:z.boolean()})).handler(async({context,data})=>{const {data:camera,error}=await context.supabase.from('cameras').update({active:data.active}).eq('id',data.id).eq('owner_id',context.userId).select('id').maybeSingle();if(error||!camera)throw new Error('Camera could not be updated.');return {id:camera.id};});
