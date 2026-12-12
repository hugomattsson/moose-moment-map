import type { SupabaseClient } from '@supabase/supabase-js';
import type { Bounds } from './risk-roads';
import { dedupeHistoricObservations, historicTileFresh, parseGbif, parseINaturalist, type HistoricCacheObservation, type HistoricObservation } from './historic-observations';

// The generated browser-workspace types predate this cache. The server route validates
// every cached row before returning it, so keep this privileged client narrowly scoped.
type CacheClient = SupabaseClient<any>;

async function fetchJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'MooseAlert/1.0 (wildlife safety map)' },
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Observation provider returned ${response.status}`);
  return response.json();
}

function fiveYearsAgo(now: Date): string {
  const date = new Date(Date.UTC(now.getUTCFullYear() - 5, now.getUTCMonth(), now.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

async function fetchINaturalist(bounds: Bounds, now: Date): Promise<HistoricCacheObservation[]> {
  const [south, west, north, east] = bounds;
  const shared = new URLSearchParams({
    taxon_name: 'Alces alces', quality_grade: 'research',
    swlat: String(south), swlng: String(west), nelat: String(north), nelng: String(east),
    d1: fiveYearsAgo(now), per_page: '200', order_by: 'observed_on', order: 'desc',
  });
  const first = await fetchJson(`https://api.inaturalist.org/v1/observations?${shared}&page=1`);
  const rows = [first];
  const count = first && typeof first === 'object' && 'total_results' in first ? Number(first.total_results) : 0;
  const pages = Math.min(5, Math.max(1, Math.ceil(count / 200)));
  if (pages > 1) {
    rows.push(...await Promise.all(Array.from({ length: pages - 1 }, (_, index) => fetchJson(`https://api.inaturalist.org/v1/observations?${shared}&page=${index + 2}`))));
  }
  return rows.flatMap(parseINaturalist);
}

async function fetchGbif(bounds: Bounds): Promise<HistoricCacheObservation[]> {
  const [south, west, north, east] = bounds;
  const geometry = `POLYGON((${west} ${south},${east} ${south},${east} ${north},${west} ${north},${west} ${south}))`;
  const query = new URLSearchParams({
    scientificName: 'Alces alces', country: 'SE', hasCoordinate: 'true', geometry,
    year: '2019,2026', limit: '300',
  });
  return parseGbif(await fetchJson(`https://api.gbif.org/v1/occurrence/search?${query}`));
}

function publicObservation(row: unknown): HistoricObservation | null {
  if (!row || typeof row !== 'object') return null;
  const value = row as Record<string, unknown>;
  if (typeof value['lat'] !== 'number' || typeof value['lng'] !== 'number' || typeof value['observed_at'] !== 'string' || (value['source'] !== 'iNaturalist' && value['source'] !== 'GBIF') || typeof value['url'] !== 'string') return null;
  return { lat: value['lat'], lng: value['lng'], observed_at: value['observed_at'], source: value['source'], url: value['url'] };
}

export async function getHistoricObservations(bounds: Bounds, areaKey: string) {
  const { supabaseAdmin } = await import('@/integrations/supabase/client.server');
  const cache = supabaseAdmin as unknown as CacheClient;
  const now = new Date();
  const { data: tile, error: tileError } = await cache.from('historic_observation_tiles').select('fetched_at').eq('area_key', areaKey).maybeSingle();
  if (tileError) throw new Error('Historical cache is unavailable');

  const readCache = async () => {
    const { data, error } = await cache.from('historic_observations').select('lat,lng,observed_at,source,url').eq('area_key', areaKey).limit(2000);
    if (error) throw new Error('Historical cache is unavailable');
    return (data as unknown[]).flatMap(row => { const observation = publicObservation(row); return observation ? [observation] : []; });
  };

  if (tile && historicTileFresh(String(tile.fetched_at), now.getTime())) {
    return { observations: await readCache(), cached: true, sourcesFailed: [] as string[] };
  }

  const { data: claimed, error: claimError } = await cache.rpc('claim_historic_observation_tile', { _area_key: areaKey, _claimed_at: now.toISOString() });
  if (claimError) throw new Error('Historical cache is unavailable');
  if (!claimed) return { observations: await readCache(), cached: true, sourcesFailed: [] as string[] };

  const results = await Promise.allSettled([fetchINaturalist(bounds, now), fetchGbif(bounds)]);
  const sourcesFailed = results.flatMap((result, index) => result.status === 'rejected' ? [index === 0 ? 'iNaturalist' : 'GBIF'] : []);
  if (sourcesFailed.length === 2) {
    const stale = await readCache();
    if (stale.length > 0) return { observations: stale, cached: true, sourcesFailed };
    throw new Error('Historical observation providers are unavailable');
  }

  const fetchedAt = now.toISOString();
  const observations = dedupeHistoricObservations(results.flatMap(result => result.status === 'fulfilled' ? result.value : []));
  if (observations.length > 0) {
    const rows = observations.map(observation => ({ ...observation, area_key: areaKey, fetched_at: fetchedAt }));
    for (let index = 0; index < rows.length; index += 400) {
      const { error } = await cache.from('historic_observations').upsert(rows.slice(index, index + 400), { onConflict: 'area_key,source,source_observation_id' });
      if (error) throw new Error('Historical cache could not be updated');
    }
  }
  const { error: deleteError } = await cache.from('historic_observations').delete().eq('area_key', areaKey).lt('fetched_at', fetchedAt);
  if (deleteError) throw new Error('Historical cache could not be updated');
  return { observations: observations.map(({ source_observation_id: _id, ...observation }) => observation), cached: false, sourcesFailed };
}
