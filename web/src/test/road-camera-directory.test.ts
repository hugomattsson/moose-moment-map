import { describe, expect, it } from 'vitest';
import { filterRoadCameraDirectory } from '@/lib/road-camera-directory';
import type { RoadCamera } from '@/lib/road-cameras';

function camera(id: string, name: string, active: boolean): RoadCamera {
  return { id, name, active, lat: 59, lng: 18, bearing_deg: null, photo_time: null, image_path: null, image_photo_time: null, ai_attempt_photo_time: null, last_job_seen_at: null, last_ai_checked_at: null, last_ai_confidence: null, last_ai_wildlife_present: null, last_ai_species: null, last_ai_status: null };
}
const cameras = [camera('north', 'E4 Uppsala', true), camera('south', 'E20 Stockholm', false)];
describe('Road camera directory', () => {
  it('searches names and IDs without case or surrounding whitespace', () => {
    expect(filterRoadCameraDirectory(cameras, ' UPPSALA ', 'all').map(c => c.id)).toEqual(['north']);
    expect(filterRoadCameraDirectory(cameras, 'SOUTH', 'all').map(c => c.id)).toEqual(['south']);
    expect(filterRoadCameraDirectory(cameras, 'missing', 'all')).toEqual([]);
  });
  it('separates active and inactive cameras without hiding either by default', () => {
    expect(filterRoadCameraDirectory(cameras, '', 'all')).toHaveLength(2);
    expect(filterRoadCameraDirectory(cameras, '', 'active').map(c => c.id)).toEqual(['north']);
    expect(filterRoadCameraDirectory(cameras, '', 'inactive').map(c => c.id)).toEqual(['south']);
  });
});