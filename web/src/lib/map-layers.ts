import * as turf from '@turf/turf';
import type { Feature, Geometry } from 'geojson';
import { observationArea, type MooseEvent, type Coordinate } from './moose-events';
import type { RiskRoad } from './risk-roads';

export function eventMapData(events: MooseEvent[], risks: RiskRoad[]) {
  const uncertainty: Feature<Geometry>[] = [], cones: Feature<Geometry>[] = [], movement: Feature<Geometry>[] = [];
  const arrows: { id: string; position: Coordinate; heading: number }[] = [];
  for (const event of events) {
    const properties = { eventId: event.id, fade: Math.max(.08, 1 - event.age / 60), demo: event.demo };
    uncertainty.push({ ...event.area, properties });
    for (const report of event.reports) cones.push({ ...observationArea(report), properties });
    if (event.heading !== null) {
      const end = turf.destination(event.position, Math.min(.25, Math.max(.08, event.radius / 1000)), event.heading).geometry.coordinates as Coordinate;
      movement.push(turf.lineString([event.position, end], properties));
      arrows.push({ id: event.id, position: end, heading: event.heading });
    }
  }
  const traffic = risks.map(road => ({ ...road.line, properties: { eventId: road.eventId, risk: road.risk, order: road.risk === 'high' ? 3 : road.risk === 'medium' ? 2 : 1, fade: Math.max(.15, 1 - road.age / 60) } }));
  return { uncertainty: turf.featureCollection(uncertainty), cones: turf.featureCollection(cones), movement: turf.featureCollection(movement), traffic: turf.featureCollection(traffic), arrows };
}

export function headingCone(position: Coordinate, heading: number | null, range = 70, fov = 50) {
  return turf.featureCollection(heading === null ? [] : [turf.sector(position, range / 1000, heading - fov / 2, heading + fov / 2, { steps: 48 })]);
}