import { describe, expect, it } from 'vitest';
import * as turf from '@turf/turf';
import { parseTrafikverketCameras, roadCameraFeedFresh, roadCameraImagePath, selectRoadCamerasForCheck, shouldCheckRoadCameraImage, shouldCreateRoadCameraReport, type RoadCameraCacheRow } from '@/lib/road-cameras';
import type { HistoricObservation } from '@/lib/historic-observations';

const now = Date.parse('2026-12-12T12:00:00Z');
function camera(overrides: Partial<RoadCameraCacheRow> = {}): RoadCameraCacheRow {
  return { id: 'camera-1', name: 'Road 70 north', lat: 59.37, lng: 18.03, bearing_deg: 0, photo_url: 'https://api.trafikinfo.trafikverket.se/v2/Images/TrafficFlowCamera_1.Jpeg', photo_time: '2026-12-12T11:55:00.000Z', active: true, fetched_at: '2026-12-12T12:00:00.000Z', image_path: null, image_photo_time: null, ai_attempt_photo_time: null, last_job_seen_at: null, last_ai_checked_at: null, last_ai_confidence: null, last_ai_wildlife_present: null, last_ai_species: null, last_ai_status: null, ...overrides };
}
function historic(id: number): HistoricObservation {
  return { lat: 59.3702 + id * .00001, lng: 18.03, observed_at: `2025-09-0${id}T12:00:00.000Z`, source: 'GBIF', url: `https://www.gbif.org/occurrence/${id}` };
}

describe('Trafikverket camera feed', () => {
  it('parses id, name, WGS84 location, direction, photo and active status', () => {
    const result = parseTrafikverketCameras({ RESPONSE: { RESULT: [{ Camera: [{ Id: 'SE_STA_CAMERA_1', Name: 'Road 70 north', Active: true, Direction: 270, Geometry: { WGS84: 'POINT (18.03 59.37)' }, PhotoUrl: 'https://api.trafikinfo.trafikverket.se/v2/Images/TrafficFlowCamera_1.Jpeg', PhotoTime: '2026-12-12T13:55:00+02:00' }] }] } }, '2026-12-12T12:00:00.000Z');
    expect(result[0]).toMatchObject({ id: 'SE_STA_CAMERA_1', name: 'Road 70 north', lat: 59.37, lng: 18.03, bearing_deg: 270, active: true, photo_time: '2026-12-12T11:55:00.000Z' });
  });
  it('refreshes the camera feed only after one hour', () => {
    expect(roadCameraFeedFresh(new Date(now - 3599999).toISOString(), now)).toBe(true);
    expect(roadCameraFeedFresh(new Date(now - 3600000).toISOString(), now)).toBe(false);
  });
  it('accepts only Trafikverket HTTPS image URLs', () => {
    expect(parseTrafikverketCameras({ RESPONSE: { RESULT: [{ Camera: [{ Id: 'x', Name: 'x', Active: true, Geometry: { WGS84: 'POINT (18 59)' }, PhotoUrl: 'https://example.com/image.jpg' }] }] } }, new Date(now).toISOString())[0]!.photo_url).toBeNull();
  });
});

describe('Road camera AI job rules', () => {
  it('skips an image already attempted, including a failed inference', () => {
    expect(shouldCheckRoadCameraImage(camera())).toBe(true);
    expect(shouldCheckRoadCameraImage(camera({ ai_attempt_photo_time: '2026-12-12T11:55:00.000Z', last_ai_status: 'failed' }))).toBe(false);
    expect(shouldCheckRoadCameraImage(camera({ ai_attempt_photo_time: '2026-12-12T11:50:00.000Z' }))).toBe(true);
  });
  it('requires three unique historical observations within 300 metres', () => {
    expect(selectRoadCamerasForCheck([camera()], [historic(1), historic(2)], [], now)).toHaveLength(0);
    expect(selectRoadCamerasForCheck([camera()], [historic(1), historic(2), historic(3)], [], now)).toHaveLength(1);
    expect(selectRoadCamerasForCheck([camera()], [historic(1), historic(1), historic(1)], [], now)).toHaveLength(0);
  });
  it('includes cameras within two kilometres of a recent trusted live report', () => {
    const report = { lat: 59.37, lng: 18.03, created_at: new Date(now - 60000).toISOString(), status: 'active', trust_score: .5 };
    expect(selectRoadCamerasForCheck([camera()], [], [report], now)).toHaveLength(1);
    const far = turf.destination([18.03, 59.37], 2.1, 90).geometry.coordinates;
    expect(selectRoadCamerasForCheck([camera({ lng: far[0]!, lat: far[1]! })], [], [report], now)).toHaveLength(0);
    expect(selectRoadCamerasForCheck([camera()], [], [{ ...report, trust_score: .1 }], now)).toHaveLength(0);
  });
  it('checks at most 30 cameras per run', () => {
    const cameras = Array.from({ length: 35 }, (_, index) => camera({ id: `camera-${index}` }));
    const report = { lat: 59.37, lng: 18.03, created_at: new Date(now).toISOString(), status: 'active', trust_score: .5 };
    expect(selectRoadCamerasForCheck(cameras, [], [report], now)).toHaveLength(30);
  });
  it('creates reports only for detected wildlife at confidence 0.7 or above', () => {
    expect(shouldCreateRoadCameraReport({ wildlife_present: true, confidence: .7 })).toBe(true);
    expect(shouldCreateRoadCameraReport({ wildlife_present: true, confidence: .699 })).toBe(false);
    expect(shouldCreateRoadCameraReport({ wildlife_present: false, confidence: 1 })).toBe(false);
  });
  it('uses private deterministic image paths without unsafe id characters', () => {
    expect(roadCameraImagePath('SE_STA/CAMERA 1', '2026-12-12T11:55:00.000Z')).toBe('road-cameras/SE_STA_CAMERA_1/1797076500000.jpg');
  });
});
