import { createServerFn } from '@tanstack/react-start';
import { requireSupabaseAuth } from '@/integrations/supabase/auth-middleware';
import { reportSchema } from './report-schema';
export const submitReport = createServerFn({ method: 'POST' }).middleware([requireSupabaseAuth]).inputValidator(reportSchema).handler(async ({ data, context }) => {
  const { safe_to_report, ...row } = data;
  if (row.image_path !== null && row.image_path !== `${context.userId}/${row.id}.jpg`) throw new Error('The photo does not belong to this report.');
  if (Date.parse(row.observed_at) > Date.now() + 60000) throw new Error('The observation time is in the future.');
  if (row.image_path) {
    const { data: image, error } = await context.supabase.storage.from('report-images').list(context.userId, { search: `${row.id}.jpg` });
    if (error || !image?.some(file => file.name === `${row.id}.jpg` && file.metadata?.['mimetype'] === 'image/jpeg')) throw new Error('The prepared photo was not found. Please try uploading again.');
  }
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const { data: existing } = await supabaseAdmin.from('reports').select('reporter_id').eq('id',row.id).maybeSingle();
  if(existing && existing.reporter_id !== context.userId) throw new Error('This report belongs to another user.');
  const { error } = await supabaseAdmin.from('reports').upsert({ ...row, reporter_id: context.userId }, { onConflict: 'id', ignoreDuplicates: true });
  if (error) throw new Error('The report could not be saved. Please try again.');
  if(row.image_path){const {verifyReport}=await import('./verify-report.server');await verifyReport(row.id);}
  return { id: row.id, lat: row.lat, lng: row.lng };
});
