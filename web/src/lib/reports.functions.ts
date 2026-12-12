import { createServerFn } from '@tanstack/react-start';
import { createClient } from '@supabase/supabase-js';
import { publicPhotoAllowed } from './report-trust';
import type { Sighting } from './reports';

type ReportRow = Sighting & {
  camera_id: string | null;
  road_camera_id: string | null;
  verification_status: string;
  people_visible: boolean | null;
  plates_visible: boolean | null;
  road_camera: { name: string } | null;
};

export const getReports = createServerFn({ method: 'GET' }).handler(async () => {
  const key = process.env['SUPABASE_PUBLISHABLE_KEY']!;
  // The browser-workspace generated types are refreshed separately from the Cloud schema;
  // validate the narrow projection through ReportRow instead of exposing extra columns.
  const client = createClient(process.env['SUPABASE_URL']!, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      if (key.startsWith('sb_') && headers.get('Authorization') === `Bearer ${key}`) headers.delete('Authorization');
      headers.set('apikey', key);
      return fetch(input, { ...init, headers });
    } },
  });
  const { data, error } = await client.from('reports').select('id,created_at,observed_at,lat,lng,moose_count,status,bearing_deg,distance_band,moose_heading_deg,subject,source,trust_score,image_path,camera_id,road_camera_id,road_camera:road_cameras(name),verification_status,people_visible,plates_visible,observer_range_m,observer_fov_deg,confirms_report_id').eq('status', 'active').gte('trust_score', .2).gt('created_at', new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString()).order('created_at', { ascending: false }).limit(500);
  if (error) { console.error('Unable to load sightings', error.message); return { reports: [], unavailable: true }; }
  return {
    reports: ((data ?? []) as unknown as ReportRow[]).map(row => ({
      id: row.id, created_at: row.created_at, observed_at: row.observed_at, lat: row.lat, lng: row.lng,
      moose_count: row.moose_count, status: row.status, bearing_deg: row.bearing_deg, distance_band: row.distance_band,
      moose_heading_deg: row.moose_heading_deg, subject: row.subject, source: row.source, trust_score: row.trust_score,
      confirms_report_id: row.confirms_report_id ?? null, observer_range_m: row.observer_range_m ?? null, observer_fov_deg: row.observer_fov_deg ?? null,
      road_camera_id: row.road_camera_id ?? null, road_camera_name: row.road_camera?.name ?? null,
      image_path: publicPhotoAllowed(row) ? row.image_path : null,
    } satisfies Sighting)), unavailable: false,
  };
});
