import * as turf from '@turf/turf';
import type { Feature, LineString } from 'geojson';
import type { Coordinate } from './moose-events';
import type { RiskRoad } from './risk-roads';
import type { HistoricRiskRoad } from './historic-risk';

export type Destination = { id: string; name: string; detail: string; position: Coordinate };
export type RoutePlan = {
  id: string;
  line: Feature<LineString>;
  start: Coordinate;
  destination: Coordinate;
  destinationName: string;
  distanceMetres: number;
  durationSeconds: number;
};
export type RouteHazard = {
  id: string;
  kind: 'live' | 'historical';
  name: string;
  line: Feature<LineString>;
  alongKm: number;
  eventId?: string;
  risk?: string;
  age?: number;
  confidence?: number;
  demo?: boolean;
  multiplier?: number;
  reason?: string;
};

export async function searchDestinations(query: string, bias: Coordinate | null, signal: AbortSignal): Promise<Destination[]> {
  const parameters = new URLSearchParams({ q: query, limit: '5' });
  if (bias) { parameters.set('lon', String(bias[0])); parameters.set('lat', String(bias[1])); }
  const response = await fetch(`https://photon.komoot.io/api/?${parameters}`, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Routing unavailable');
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || !('features' in value) || !Array.isArray(value.features)) throw new Error('Routing unavailable');
  return value.features.flatMap((feature: unknown, index: number): Destination[] => {
    if (!feature || typeof feature !== 'object') return [];
    const item = feature as Record<string, unknown>;
    const geometry = item['geometry'] as { coordinates?: unknown } | undefined;
    const properties = (item['properties'] ?? {}) as Record<string, unknown>;
    const coordinates = geometry?.coordinates;
    if (!Array.isArray(coordinates) || typeof coordinates[0] !== 'number' || typeof coordinates[1] !== 'number') return [];
    const name = typeof properties['name'] === 'string' ? properties['name'] : typeof properties['street'] === 'string' ? properties['street'] : 'Destination';
    const detail = [properties['city'], properties['state'], properties['country']].filter((part): part is string => typeof part === 'string' && part.length > 0).join(', ');
    const osmId = properties['osm_id'];
    return [{ id: typeof osmId === 'number' || typeof osmId === 'string' ? String(osmId) : `${index}-${coordinates[0]}-${coordinates[1]}`, name, detail, position: [coordinates[0], coordinates[1]] }];
  });
}

export async function fetchDrivingRoute(start: Coordinate, destination: Destination, signal: AbortSignal): Promise<RoutePlan> {
  const response = await fetch(`https://router.project-osrm.org/route/v1/driving/${start[0]},${start[1]};${destination.position[0]},${destination.position[1]}?overview=full&geometries=geojson`, { signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('Routing unavailable');
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || !('routes' in value) || !Array.isArray(value.routes)) throw new Error('Routing unavailable');
  const candidate = value.routes[0] as { geometry?: { type?: string; coordinates?: unknown }; distance?: unknown; duration?: unknown } | undefined;
  const coordinates = candidate?.geometry?.coordinates;
  if (candidate?.geometry?.type !== 'LineString' || !Array.isArray(coordinates) || coordinates.length < 2 || typeof candidate.distance !== 'number' || typeof candidate.duration !== 'number') throw new Error('Routing unavailable');
  const line = turf.lineString(coordinates as Coordinate[]);
  return {
    id: `${start.join(',')}-${destination.position.join(',')}`,
    line, start, destination: destination.position, destinationName: destination.name,
    distanceMetres: candidate.distance, durationSeconds: candidate.duration,
  };
}

function routeApproach(route: Feature<LineString>, hazard: Feature<LineString>) {
  const length = turf.length(hazard);
  let best: { distance: number; alongKm: number } | null = null;
  const samples = Math.max(1, Math.ceil(length / 0.02));
  for (let index = 0; index <= samples; index++) {
    const point = turf.along(hazard, length * index / samples);
    const nearest = turf.nearestPointOnLine(route, point);
    const distance = turf.distance(point, nearest);
    if (!best || distance < best.distance) best = { distance, alongKm: Number(nearest.properties.location ?? 0) };
  }
  return best && best.distance <= 0.15 ? best : null;
}

export function alongRouteHazards(route: Feature<LineString>, live: RiskRoad[], historical: HistoricRiskRoad[]): RouteHazard[] {
  const hazards: RouteHazard[] = [];
  for (const risk of live) {
    const approach = routeApproach(route, risk.line);
    if (approach) hazards.push({ id: risk.id, kind: 'live', name: risk.name, line: risk.line, alongKm: approach.alongKm, eventId: risk.eventId, risk: risk.risk, age: risk.age, confidence: risk.confidence, demo: risk.demo });
  }
  for (const risk of historical) {
    const approach = routeApproach(route, risk.line);
    if (approach) hazards.push({ id: risk.id, kind: 'historical', name: risk.name, line: risk.line, alongKm: approach.alongKm, multiplier: risk.multiplier, reason: risk.reason });
  }
  return hazards.sort((a, b) => a.alongKm - b.alongKm || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
}

export function routeHeading(route: Feature<LineString>, position: Coordinate): number | null {
  const nearest = turf.nearestPointOnLine(route, position);
  if (turf.distance(position, nearest) > 0.2) return null;
  const location = Number(nearest.properties.location ?? 0);
  const length = turf.length(route);
  const before = turf.along(route, Math.max(0, location - 0.02));
  const after = turf.along(route, Math.min(length, location + 0.02));
  if (turf.distance(before, after) < 0.001) return null;
  return (turf.bearing(before, after) + 360) % 360;
}

export function formatRouteDistance(kilometres: number): string {
  return kilometres < 1 ? `in ${Math.max(0, Math.round(kilometres * 1000))} m` : `in ${kilometres.toFixed(1)} km`;
}
