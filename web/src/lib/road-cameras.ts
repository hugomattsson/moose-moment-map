import * as turf from '@turf/turf';
import { z } from 'zod';
import { dedupeHistoricObservations, type HistoricObservation } from './historic-observations';
import type { Sighting } from './reports';

export type RoadCamera = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  bearing_deg: number | null;
  photo_time: string | null;
  active: boolean;
  image_path: string | null;
  image_photo_time: string | null;
  ai_attempt_photo_time: string | null;
  last_job_seen_at: string | null;
  last_ai_checked_at: string | null;
  last_ai_confidence: number | null;
  last_ai_wildlife_present: boolean | null;
  last_ai_species: string | null;
  last_ai_status: string | null;
};
export type RoadCameraCacheRow = RoadCamera & { photo_url: string | null; fetched_at: string };

export const roadCameraSchema = z.object({
  id: z.string(), name: z.string(), lat: z.number(), lng: z.number(), bearing_deg: z.number().nullable(),
  photo_time: z.string().nullable(), active: z.boolean(), image_path: z.string().nullable(), image_photo_time: z.string().nullable(),
  ai_attempt_photo_time: z.string().nullable(), last_job_seen_at: z.string().nullable(), last_ai_checked_at: z.string().nullable(),
  last_ai_confidence: z.number().nullable(), last_ai_wildlife_present: z.boolean().nullable(), last_ai_species: z.string().nullable(), last_ai_status: z.string().nullable(),
});

export const roadCameraVisionSchema = z.object({
  wildlife_present: z.boolean(),
  confidence: z.number().min(0).max(1),
  species: z.enum(['moose', 'deer', 'wild_boar', 'mixed', 'none']),
  people_visible: z.boolean(),
  plates_visible: z.boolean(),
});

function wgs84(value: unknown): [number, number] | null {
  if (typeof value !== 'string') return null;
  const match = /^POINT\s*\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/i.exec(value);
  if (!match) return null;
  const lng = Number(match[1]), lat = Number(match[2]);
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 ? [lng, lat] : null;
}

function photoUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try { const url = new URL(value); return url.protocol === 'https:' && url.hostname === 'api.trafikinfo.trafikverket.se' ? url.toString() : null; } catch { return null; }
}

export function parseTrafikverketCameras(value: unknown, fetchedAt: string): RoadCameraCacheRow[] {
  if (!value || typeof value !== 'object' || !('RESPONSE' in value)) throw new Error('Invalid Trafikverket response');
  const response = value['RESPONSE'] as { RESULT?: unknown };
  const results = Array.isArray(response.RESULT) ? response.RESULT : [];
  const cameras = results.flatMap(result => result && typeof result === 'object' && 'Camera' in result && Array.isArray(result.Camera) ? result.Camera : []);
  return cameras.flatMap((row: unknown): RoadCameraCacheRow[] => {
    if (!row || typeof row !== 'object') return [];
    const item = row as Record<string, unknown>;
    const geometry = item['Geometry'] as { WGS84?: unknown } | undefined;
    const point = wgs84(geometry?.WGS84);
    const photoTime = typeof item['PhotoTime'] === 'string' && Number.isFinite(Date.parse(item['PhotoTime'])) ? new Date(item['PhotoTime']).toISOString() : null;
    if (typeof item['Id'] !== 'string' || typeof item['Name'] !== 'string' || !point) return [];
    return [{
      id: item['Id'], name: item['Name'], lng: point[0], lat: point[1],
      bearing_deg: typeof item['Direction'] === 'number' && Number.isFinite(item['Direction']) ? (item['Direction'] + 360) % 360 : null,
      photo_url: photoUrl(item['PhotoUrl']), photo_time: photoTime, active: item['Active'] === true,
      fetched_at: fetchedAt, image_path: null, image_photo_time: null, ai_attempt_photo_time: null,
      last_job_seen_at: null, last_ai_checked_at: null, last_ai_confidence: null, last_ai_wildlife_present: null,
      last_ai_species: null, last_ai_status: null,
    }];
  });
}

export function roadCameraFeedFresh(fetchedAt: string, now: number): boolean {
  const fetched = Date.parse(fetchedAt);
  return Number.isFinite(fetched) && now - fetched < 60 * 60 * 1000;
}

export function shouldCheckRoadCameraImage(camera: Pick<RoadCameraCacheRow, 'photo_time' | 'ai_attempt_photo_time' | 'photo_url'>): boolean {
  return !!camera.photo_url && !!camera.photo_time && camera.ai_attempt_photo_time !== camera.photo_time;
}

export function roadCameraImagePath(id: string, photoTime: string): string {
  const safeId = id.replace(/[^A-Za-z0-9_-]/g, '_');
  return `road-cameras/${safeId}/${Date.parse(photoTime)}.jpg`;
}

export function shouldCreateRoadCameraReport(result: { wildlife_present: boolean; confidence: number }): boolean {
  return result.wildlife_present && result.confidence >= .7;
}

export function selectRoadCamerasForCheck(
  cameras: RoadCameraCacheRow[],
  historic: HistoricObservation[],
  reports: Pick<Sighting, 'lat' | 'lng' | 'created_at' | 'status' | 'trust_score'>[],
  now: number,
): RoadCameraCacheRow[] {
  const recent = reports.filter(report => report.status === 'active' && report.trust_score >= .2 && Date.parse(report.created_at) <= now && now - Date.parse(report.created_at) <= 6 * 60 * 60 * 1000);
  const uniqueHistoric = dedupeHistoricObservations(historic);
  return cameras.filter(camera => {
    if (!camera.active || !shouldCheckRoadCameraImage(camera)) return false;
    const position = [camera.lng, camera.lat] as [number, number];
    const historicCount = uniqueHistoric.filter(observation => turf.distance(position, [observation.lng, observation.lat]) <= .3).length;
    return historicCount >= 3 || recent.some(report => turf.distance(position, [report.lng, report.lat]) <= 2);
  }).sort((a, b) => (Date.parse(a.last_job_seen_at ?? '') || 0) - (Date.parse(b.last_job_seen_at ?? '') || 0) || a.id.localeCompare(b.id)).slice(0, 30);
}
