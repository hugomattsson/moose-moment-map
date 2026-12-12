import type { SupabaseClient } from '@supabase/supabase-js';
import { parseTrafikverketCameras, roadCameraFeedFresh, roadCameraImagePath, type RoadCamera, type RoadCameraCacheRow } from './road-cameras';

type CameraClient = SupabaseClient<any>;
const PUBLIC_COLUMNS = 'id,name,lat,lng,bearing_deg,photo_time,active,image_path,image_photo_time,ai_attempt_photo_time,last_job_seen_at,last_ai_checked_at,last_ai_confidence,last_ai_wildlife_present,last_ai_species,last_ai_status';
const FULL_COLUMNS = `${PUBLIC_COLUMNS},photo_url,fetched_at`;

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]!);
}

async function fetchTrafikverketCameras(): Promise<RoadCameraCacheRow[]> {
  const key = process.env['TRAFIKVERKET_API_KEY'];
  if (!key) throw new Error('Trafikverket API key is not configured');
  const fields = ['Id', 'Name', 'Geometry', 'Direction', 'PhotoUrl', 'PhotoTime', 'Active', 'Deleted'];
  const body = `<REQUEST><LOGIN authenticationkey="${escapeXml(key)}"/><QUERY objecttype="Camera" schemaversion="1" limit="5000"><FILTER><EQ name="Deleted" value="false"/></FILTER>${fields.map(field => `<INCLUDE>${field}</INCLUDE>`).join('')}</QUERY></REQUEST>`;
  const response = await fetch('https://api.trafikinfo.trafikverket.se/v2/data.json', {
    method: 'POST', headers: { 'Content-Type': 'application/xml', Accept: 'application/json' }, body,
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error('Trafikverket camera feed is unavailable');
  return parseTrafikverketCameras(await response.json(), new Date().toISOString());
}

export async function getRoadCameraFeed() {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const client = supabaseAdmin as unknown as CameraClient;
  const readCameras = async () => {
    const { data, error } = await client.from('road_cameras').select(PUBLIC_COLUMNS).order('name').limit(2000);
    if (error) throw new Error('Road camera cache is unavailable');
    return (data ?? []) as RoadCamera[];
  };
  const respond = async (result: { cameras: RoadCamera[]; cached: boolean; stale?: boolean }) => {
    const { data: job } = await client.from('road_camera_job_state').select('status,pause_reason').eq('id', 'road-camera-ai').maybeSingle();
    return { ...result, aiJob: { status: String(job?.status ?? 'active'), reason: job?.pause_reason ? String(job.pause_reason) : null } };
  };
  const { data: state, error: stateError } = await client.from('road_camera_feed_state').select('fetched_at').eq('id', 'trafikverket').maybeSingle();
  if (stateError) throw new Error('Road camera cache is unavailable');
  const now = Date.now();
  if (state && roadCameraFeedFresh(String(state.fetched_at), now)) return respond({ cameras: await readCameras(), cached: true });

  const { data: claimed, error: claimError } = await client.rpc('claim_road_camera_feed', { _now: new Date(now).toISOString() });
  if (claimError) throw new Error('Road camera cache is unavailable');
  if (!claimed) return respond({ cameras: await readCameras(), cached: true });
  try {
    const cameras = await fetchTrafikverketCameras();
    const metadata = cameras.map(camera => ({ id: camera.id, name: camera.name, lat: camera.lat, lng: camera.lng, bearing_deg: camera.bearing_deg, photo_url: camera.photo_url, photo_time: camera.photo_time, active: camera.active, fetched_at: camera.fetched_at, updated_at: new Date().toISOString() }));
    for (let index = 0; index < metadata.length; index += 300) {
      const { error } = await client.from('road_cameras').upsert(metadata.slice(index, index + 300), { onConflict: 'id' });
      if (error) throw new Error('Road camera cache could not be updated');
    }
    const fetchedAt = cameras[0]?.fetched_at ?? new Date(now).toISOString();
    const { error: retireError } = await client.from('road_cameras').update({ active: false, updated_at: new Date().toISOString() }).lt('fetched_at', fetchedAt);
    if (retireError) throw new Error('Road camera cache could not be updated');
    return respond({ cameras: await readCameras(), cached: false });
  } catch (error) {
    const stale = await readCameras();
    if (stale.length > 0) return respond({ cameras: stale, cached: true, stale: true });
    throw error;
  }
}

export async function ensureRoadCameraImage(client: CameraClient, camera: RoadCameraCacheRow) {
  if (!camera.photo_url || !camera.photo_time) throw new Error('No camera image is available');
  if (camera.image_path && camera.image_photo_time === camera.photo_time) {
    const { data, error } = await client.storage.from('report-images').download(camera.image_path);
    if (error || !data) throw new Error('Camera image is unavailable');
    return { path: camera.image_path, bytes: new Uint8Array(await data.arrayBuffer()), contentType: data.type || 'image/jpeg' };
  }
  const response = await fetch(camera.photo_url, { signal: AbortSignal.timeout(15000), headers: { Accept: 'image/jpeg' } });
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('image/jpeg')) throw new Error('Camera image is unavailable');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 4 || bytes.length > 10 * 1024 * 1024) throw new Error('Camera image is unavailable');
  const path = roadCameraImagePath(camera.id, camera.photo_time);
  const { error } = await client.storage.from('report-images').upload(path, bytes, { contentType: 'image/jpeg', upsert: true });
  if (error) throw new Error('Camera image could not be stored');
  const { error: updateError } = await client.from('road_cameras').update({ image_path: path, image_photo_time: camera.photo_time, updated_at: new Date().toISOString() }).eq('id', camera.id);
  if (updateError) throw new Error('Camera image could not be saved');
  return { path, bytes, contentType: 'image/jpeg' };
}

export async function getRoadCameraImage(id: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const client = supabaseAdmin as unknown as CameraClient;
  const { data, error } = await client.from('road_cameras').select(FULL_COLUMNS).eq('id', id).eq('active', true).maybeSingle();
  if (error || !data) throw new Error('Road camera is unavailable');
  const image = await ensureRoadCameraImage(client, data as RoadCameraCacheRow);
  const { data: signed, error: signError } = await client.storage.from('report-images').createSignedUrl(image.path, 300);
  if (signError || !signed) throw new Error('Camera image is unavailable');
  return { url: signed.signedUrl, photoTime: data.photo_time as string };
}
