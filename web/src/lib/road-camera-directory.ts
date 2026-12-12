import type { RoadCamera } from './road-cameras';

export function filterRoadCameraDirectory(cameras: RoadCamera[], query: string, status: string): RoadCamera[] {
  const term = query.trim().toLocaleLowerCase('sv-SE');
  return cameras.filter(camera =>
    (!term || camera.name.toLocaleLowerCase('sv-SE').includes(term) || camera.id.toLocaleLowerCase('sv-SE').includes(term)) &&
    (status === 'active' ? camera.active : status === 'inactive' ? !camera.active : true),
  ).sort((a, b) => a.name.localeCompare(b.name, 'sv-SE') || a.id.localeCompare(b.id));
}