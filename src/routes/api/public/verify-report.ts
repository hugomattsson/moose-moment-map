import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';
export const Route=createFileRoute('/api/public/verify-report')({server:{handlers:{POST:async({request})=>{
 const parsed=z.object({report_id:z.uuid()}).safeParse(await request.json().catch(()=>null));const token=request.headers.get('authorization')?.replace(/^Bearer /,'');if(!parsed.success||!token||!/^[a-f0-9]{64}$/.test(token))return Response.json({error:'Unauthorized'},{status:401});
 const {supabaseAdmin}=await import('@/integrations/supabase/client.server');const {hashToken,verifyReport}=await import('@/lib/verify-report.server');
 const {data:job}=await supabaseAdmin.from('report_verification_jobs').select('report_id').eq('report_id',parsed.data.report_id).eq('token_hash',await hashToken(token)).maybeSingle();if(!job)return Response.json({error:'Unauthorized'},{status:401});
 return Response.json(await verifyReport(job.report_id));
}}}});
