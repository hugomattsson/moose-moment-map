import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { z } from 'zod';
import { confirmationEligibility } from './confirmation-rules';
export const confirmEvent=createServerFn({method:'POST'}).middleware([requireSupabaseAuth]).inputValidator(z.object({report_id:z.uuid(),lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180),safe_to_report:z.literal(true)})).handler(async({data,context})=>{
 const {data:original,error}=await context.supabase.from('reports').select('id,lat,lng,observed_at,status,trust_score,reporter_id').eq('id',data.report_id).single();
 if(error||!original)throw new Error('This event is unavailable.');
 const eligibility=confirmationEligibility(original,context.userId,Date.now());if(eligibility)throw new Error(eligibility);
 const {distance}=await import('@turf/distance');if(distance([original.lng,original.lat],[data.lng,data.lat])>1)throw new Error('The confirmation position is too far from this event.');
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');
 const {data:existing}=await supabaseAdmin.from('reports').select('id').eq('reporter_id',context.userId).eq('confirms_report_id',original.id).maybeSingle();if(existing)return {id:existing.id};
 const {data:report,error:saveError}=await supabaseAdmin.from('reports').insert({reporter_id:context.userId,confirms_report_id:original.id,lat:data.lat,lng:data.lng,position_source:'manual',source:'quick',subject:'place',bearing_source:'none',status:'active'}).select('id').single();if(saveError)throw new Error('Confirmation could not be saved.');return {id:report.id};
});
