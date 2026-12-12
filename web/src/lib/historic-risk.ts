import * as turf from '@turf/turf';
import * as SunCalc from 'suncalc';
import type { Feature, LineString } from 'geojson';
import type { Coordinate } from './moose-events';
import type { Road } from './risk-roads';
import type { HistoricObservation } from './historic-observations';

export type HistoricRiskRoad = {
  id: string;
  name: string;
  line: Feature<LineString>;
  observationCount: number;
  multiplier: number;
  reason: string;
};

export function historicRiskFactors(position: Coordinate, now: number) {
  const date = new Date(now);
  const times = SunCalc.getTimes(date, position[1], position[0]);
  const twoHours = 2 * 60 * 60 * 1000;
  const sunrise = times.sunrise?.getTime(), sunset = times.sunset?.getTime();
  const twilight = (sunrise !== undefined && Math.abs(now - sunrise) <= twoHours) || (sunset !== undefined && Math.abs(now - sunset) <= twoHours);
  const month = date.getUTCMonth();
  const autumn = month >= 8 && month <= 10;
  const reasons: string[] = [];
  if (twilight) reasons.push('Dusk/dawn ×1.5');
  if (autumn) reasons.push('September–November ×1.5');
  return {
    multiplier: (twilight ? 1.5 : 1) * (autumn ? 1.5 : 1),
    reason: reasons.length > 0 ? reasons.join(' · ') : 'Year-round historical pattern',
    twilight,
    autumn,
  };
}

export function buildHistoricRiskRoads(observations: HistoricObservation[], roads: Road[], now: number): HistoricRiskRoad[] {
  const risks: HistoricRiskRoad[] = [];
  for (const road of roads) {
    const box = turf.bbox(road.line);
    const nearby = observations.filter(observation => observation.lng >= box[0]! - 0.006 && observation.lng <= box[2]! + 0.006 && observation.lat >= box[1]! - 0.006 && observation.lat <= box[3]! + 0.006);
    if (nearby.length < 3) continue;
    const length = turf.length(road.line);
    let start: number | null = null, maximumCount = 0, run = 0;
    const add = (end: number) => {
      if (start === null || end <= start) return;
      const line = turf.lineSliceAlong(road.line, start, end);
      const midpoint = turf.along(line, turf.length(line) / 2).geometry.coordinates as Coordinate;
      const factors = historicRiskFactors(midpoint, now);
      risks.push({ id: `historic-${road.id}-${run++}`, name: road.name, line, observationCount: maximumCount, ...factors });
      start = null; maximumCount = 0;
    };
    for (let distance = 0; distance < length; distance += 0.05) {
      const end = Math.min(length, distance + 0.05);
      const point = turf.along(road.line, (distance + end) / 2);
      const count = nearby.filter(observation => turf.distance(point, [observation.lng, observation.lat]) <= 0.3).length;
      if (count >= 3) {
        if (start === null) start = distance;
        maximumCount = Math.max(maximumCount, count);
      } else if (start !== null) add(distance);
    }
    add(length);
  }
  return risks;
}

export function historicRiskMapData(risks: HistoricRiskRoad[]) {
  return turf.featureCollection(risks.map(risk => ({
    ...risk.line,
    properties: {
      historicId: risk.id,
      name: risk.name,
      label: 'Historical moose area',
      reason: risk.reason,
      multiplier: risk.multiplier,
      observationCount: risk.observationCount,
    },
  })));
}
