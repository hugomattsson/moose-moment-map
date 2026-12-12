import * as turf from '@turf/turf';
import { z } from 'zod';
import type { Bounds } from './risk-roads';

export type HistoricSource = 'iNaturalist' | 'GBIF';
export type HistoricObservation = {
  lat: number;
  lng: number;
  observed_at: string;
  source: HistoricSource;
  url: string;
};
export type HistoricCacheObservation = HistoricObservation & { source_observation_id: string };

export const historicObservationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  observed_at: z.iso.datetime(),
  source: z.enum(['iNaturalist', 'GBIF']),
  url: z.url(),
});

export function historicAreaKey(bounds: Bounds, zoom: number): string | null {
  if (zoom < 9) return null;
  const step = 0.1;
  return [
    Math.floor(bounds[0] / step) * step,
    Math.floor(bounds[1] / step) * step,
    Math.ceil(bounds[2] / step) * step,
    Math.ceil(bounds[3] / step) * step,
  ].map(value => value.toFixed(1)).join(',');
}

export function historicTileFresh(fetchedAt: string, now: number): boolean {
  const fetched = Date.parse(fetchedAt);
  return Number.isFinite(fetched) && now - fetched < 24 * 60 * 60 * 1000;
}

function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00.000Z` : value;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

function validCoordinate(lat: unknown, lng: unknown): lat is number {
  return typeof lat === 'number' && Number.isFinite(lat) && lat >= -90 && lat <= 90 && typeof lng === 'number' && Number.isFinite(lng) && lng >= -180 && lng <= 180;
}

export function parseINaturalist(value: unknown): HistoricCacheObservation[] {
  if (!value || typeof value !== 'object' || !('results' in value) || !Array.isArray(value.results)) return [];
  return value.results.flatMap((row: unknown): HistoricCacheObservation[] => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    const location = typeof item['location'] === 'string' ? item['location'].split(',').map(Number) : [];
    const lat = location[0], lng = location[1];
    const observed_at = validDate(item['time_observed_at'] ?? item['observed_on']);
    const id = item['id'];
    if (!validCoordinate(lat, lng) || !observed_at || (typeof id !== 'number' && typeof id !== 'string')) return [];
    return [{ lat, lng: lng as number, observed_at, source: 'iNaturalist', source_observation_id: String(id), url: `https://www.inaturalist.org/observations/${String(id)}` }];
  });
}

export function parseGbif(value: unknown): HistoricCacheObservation[] {
  if (!value || typeof value !== 'object' || !('results' in value) || !Array.isArray(value.results)) return [];
  return value.results.flatMap((row: unknown): HistoricCacheObservation[] => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    const lat = item['decimalLatitude'], lng = item['decimalLongitude'];
    const observed_at = validDate(item['eventDate'] ?? (typeof item['year'] === 'number' ? `${item['year']}-01-01` : null));
    const id = item['key'];
    if (!validCoordinate(lat, lng) || !observed_at || (typeof id !== 'number' && typeof id !== 'string')) return [];
    return [{ lat, lng: lng as number, observed_at, source: 'GBIF', source_observation_id: String(id), url: `https://www.gbif.org/occurrence/${String(id)}` }];
  });
}

export function dedupeHistoricObservations<T extends HistoricObservation>(observations: T[]): T[] {
  const sorted = [...observations].sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at) || a.source.localeCompare(b.source) || a.url.localeCompare(b.url));
  const cells = new Map<string, T[]>();
  const result: T[] = [];
  const step = 0.001;
  for (const observation of sorted) {
    const day = observation.observed_at.slice(0, 10);
    const x = Math.floor(observation.lng / step), y = Math.floor(observation.lat / step);
    let duplicate = false;
    for (let dx = -1; dx <= 1 && !duplicate; dx++) for (let dy = -1; dy <= 1 && !duplicate; dy++) {
      const nearby = cells.get(`${day}:${x + dx}:${y + dy}`) ?? [];
      duplicate = nearby.some(other => turf.distance([observation.lng, observation.lat], [other.lng, other.lat]) * 1000 <= 50);
    }
    if (duplicate) continue;
    const key = `${day}:${x}:${y}`;
    cells.set(key, [...(cells.get(key) ?? []), observation]);
    result.push(observation);
  }
  return result;
}

export function historicHeatmapData(observations: HistoricObservation[]) {
  return turf.featureCollection(observations.map(observation => turf.point([observation.lng, observation.lat], {
    source: observation.source,
    observed_at: observation.observed_at,
    url: observation.url,
  })));
}
