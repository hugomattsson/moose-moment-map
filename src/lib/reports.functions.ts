import { createServerFn } from '@tanstack/react-start';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/integrations/supabase/types';
export const getReports = createServerFn({ method: 'GET' }).handler(async () => {
  const key = process.env['SUPABASE_PUBLISHABLE_KEY']!;
  const client = createClient<Database>(process.env['SUPABASE_URL']!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (key.startsWith('sb_') && headers.get('Authorization') === `Bearer ${key}`) headers.delete('Authorization');
      headers.set('apikey', key);
      return fetch(input, { ...init, headers });
    } },
  });
  const { data, error } = await client.from('reports').select('id,created_at,observed_at,lat,lng,moose_count,status,bearing_deg,distance_band,moose_heading_deg,subject,source,trust_score,image_path,camera_id,verification_status,people_visible,plates_visible,observer_range_m,observer_fov_deg,confirms_report_id').eq('status', 'active').gte('trust_score',.2).gt('created_at', new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()).order('created_at', { ascending: false }).limit(500);
  if (error) { console.error('Unable to load sightings', error.message); return { reports: [], unavailable: true }; }
  return { reports: (data ?? []).map(r=>({...r,image_path:r.camera_id===null&&r.verification_status==='verified'&&r.people_visible===false&&r.plates_visible===false?r.image_path:null})), unavailable: false };
});
