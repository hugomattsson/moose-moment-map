import * as turf from '@turf/turf';
import type { Feature, Polygon, MultiPolygon, Position } from 'geojson';
import type { Sighting } from './reports';
export type Area = Feature<Polygon | MultiPolygon>;
export type Coordinate = [number, number]; // longitude, latitude
export type MooseEvent = { id: string; reports: Sighting[]; position: Coordinate; area: Area; baseRadius: number; radius: number; age: number; confidence: number; triangulated: number; heading: number | null; speed: number | null; latest: number; probabilityMass: number; demo: boolean };
export const headingDifference = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
export const observationWeight = (r: Sighting, now: number) => Math.max(0, Math.min(1, r.trust_score)) * Math.exp(-Math.max(0, (now - Date.parse(r.observed_at)) / 60000) / 30);
export function observationRange(r: Sighting): [number, number] {
  if(r.source==='trailcam'&&r.observer_range_m) return [0,r.bearing_deg===null?Math.max(500,r.observer_range_m):r.observer_range_m];
  if (r.bearing_deg === null) return [0, r.subject === 'place' || r.source === 'quick' ? 250 : 150];
  switch (r.distance_band) { case 'lt25': return [0, 25]; case '25_75': return [25, 75]; case '75_150': return [75, 150]; case 'gt150': return [150, 350]; default: return [10, 150]; }
}
export function observationHalfAngle(r:Sighting){return r.source==='trailcam'&&r.observer_fov_deg?Math.max(5,Math.min(80,r.observer_fov_deg/2)):20;}
export function observationArea(r: Sighting): Feature<Polygon> {
  const origin: Coordinate = [r.lng, r.lat]; const [min, max] = observationRange(r); const halfAngle=observationHalfAngle(r);
  if (r.bearing_deg === null) return turf.circle(origin, max / 1000, { steps: 48 });
  const ring: Position[] = [];
  for (let angle = -halfAngle; angle <= halfAngle; angle += 2) ring.push(turf.destination(origin, max / 1000, r.bearing_deg + angle).geometry.coordinates);
  for (let angle = halfAngle; angle >= -halfAngle; angle -= 2) ring.push(min ? turf.destination(origin, min / 1000, r.bearing_deg + angle).geometry.coordinates : origin);
  ring.push(ring[0]!); return turf.polygon([ring]);
}
export function groupObservations(reports: Sighting[], now: number): Sighting[][] {
  const groups: Sighting[][] = [];
  const active = reports.filter(r => r.status === 'active' && r.trust_score >= .2 && Number.isFinite(r.lat) && Number.isFinite(r.lng) && Date.parse(r.observed_at) <= now && now - Date.parse(r.observed_at) < 3600000).sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at) || a.id.localeCompare(b.id));
  for (const r of active) {
    // Complete-link groups prevent a chain of observations becoming a many-kilometre event.
    const group = groups.find(g => g.every(other => Math.abs(Date.parse(other.observed_at) - Date.parse(r.observed_at)) <= 1200000 && turf.distance([r.lng, r.lat], [other.lng, other.lat]) <= 1));
    if (group) group.push(r); else groups.push([r]);
  }
  return groups;
}
type Cell = { x: number; y: number; p: Coordinate; value: number; supports: Sighting[] };
function grid(reports: Sighting[], now: number) {
  const first = reports[0]!; const origin: Coordinate = [first.lng, first.lat];
  const latStep = 20 / 111195; const lngStep = latStep / Math.max(.05, Math.cos(first.lat * Math.PI / 180));
  const cells = new Map<string, Cell>();
  for (const r of reports) {
    const [min, max] = observationRange(r); const weight = observationWeight(r, now);
    if (!weight) continue;
    const x0 = Math.floor((r.lng - origin[0]) / lngStep), y0 = Math.floor((r.lat - origin[1]) / latStep); const extent = Math.ceil(max / 20) + 2;
    for (let x = x0 - extent; x <= x0 + extent; x++) for (let y = y0 - extent; y <= y0 + extent; y++) {
      const key = `${x},${y}`; const p: Coordinate = [origin[0] + x * lngStep, origin[1] + y * latStep];
      const d = turf.distance([r.lng, r.lat], p) * 1000;
      if (d < min || d > max) continue;
      const delta = r.bearing_deg === null || d < .01 ? 0 : headingDifference(turf.bearing([r.lng, r.lat], p), r.bearing_deg);
      const halfAngle=observationHalfAngle(r);if (delta > halfAngle) continue;
      const strength = r.bearing_deg === null ? .2 + .8 * (1 - d / max) : .15 + .85 * Math.pow(Math.cos(delta / halfAngle * Math.PI / 2), 2);
      const cell = cells.get(key) ?? { x, y, p, value: 0, supports: [] };
      cell.value += weight * strength; cell.supports.push(r); cells.set(key, cell);
    }
  }
  const ranked = [...cells.values()].sort((a,b) => b.value - a.value || a.x-b.x || a.y-b.y);
  return { ranked, origin, latStep, lngStep };
}
function confidenceArea(selected: Cell[], origin: Coordinate, latStep: number, lngStep: number): Area {
  // Merge horizontal runs before geometric union; this keeps 20 m precision without thousands of polygon operations.
  const rows = new Map<number, number[]>();
  for (const cell of selected) { const xs = rows.get(cell.y) ?? []; xs.push(cell.x); rows.set(cell.y, xs); }
  const rectangles: Feature<Polygon>[] = [];
  for (const [y, xs] of rows) {
    xs.sort((a,b) => a-b); let start = xs[0]!, end = start;
    const add = () => { const west = origin[0] + (start-.5)*lngStep, east = origin[0] + (end+.5)*lngStep, south = origin[1]+(y-.5)*latStep, north = south+latStep; rectangles.push(turf.polygon([[[west,south],[east,south],[east,north],[west,north],[west,south]]])); };
    for (const x of xs.slice(1)) { if (x === end+1) end=x; else { add(); start=x; end=x; } } add();
  }
  return rectangles.length === 1 ? rectangles[0]! : turf.union(turf.featureCollection(rectangles))!;
}
export function buildMooseEvents(reports: Sighting[], now: number): MooseEvent[] {
  return groupObservations(reports, now).flatMap(group => {
    const { ranked, origin, latStep, lngStep } = grid(group, now); const peak = ranked[0]; if (!peak) return [];
    const total = ranked.reduce((sum,c) => sum+c.value,0); let mass = 0; const selected: Cell[] = [];
    for (const cell of ranked) { selected.push(cell); mass += cell.value; if (mass >= total*.8) break; }
    const latest = Math.max(...group.map(r => Date.parse(r.observed_at))); const earliest = Math.min(...group.map(r => Date.parse(r.observed_at))); const age = Math.max(0,(now-latest)/60000);
    let heading: number | null = null, speed: number | null = null;
    const span = (latest-earliest)/60000;
    if (span >= 1) {
      const early = grid(group.filter(r => Date.parse(r.observed_at) <= earliest+(latest-earliest)/3),now).ranked[0];
      const late = grid(group.filter(r => Date.parse(r.observed_at) >= latest-(latest-earliest)/3),now).ranked[0];
      if (early && late) { const metres = turf.distance(early.p,late.p)*1000; if (metres >= 20) { heading = (turf.bearing(early.p,late.p)+360)%360; speed = metres/span; } }
    }
    if (heading === null) {
      const headings = group.filter(r => r.moose_heading_deg !== null); let sin=0, cos=0;
      for (const r of headings) { const h = r.moose_heading_deg! * Math.PI/180, w=observationWeight(r,now); sin+=Math.sin(h)*w; cos+=Math.cos(h)*w; }
      if (Math.hypot(sin,cos) > .001) heading=(Math.atan2(sin,cos)*180/Math.PI+360)%360;
    }
    let area = confidenceArea(selected,origin,latStep,lngStep); const baseRadius = Math.max(10,...selected.map(c => turf.distance(peak.p,c.p)*1000+14));
    const directional = peak.supports.filter(r => r.bearing_deg !== null);
    const crossed = directional.some(a => directional.some(b => a.id !== b.id && headingDifference(a.bearing_deg!,b.bearing_deg!) >= 30 && headingDifference(a.bearing_deg!,b.bearing_deg!) <= 150));
    const triangulated = crossed ? directional.length : 0;
    const trust = group.reduce((sum,r) => sum+Math.max(0,Math.min(1,r.trust_score)),0)/group.length;
    const confidence = Math.min(.98,trust*(triangulated ? 1.7 : group.length>1 ? 1.2 : .8))*Math.exp(-age/60);
    const drift = age*50;
    if (drift > 0) area = turf.buffer(area,drift/1000,{steps:16}) ?? area;
    let position = peak.p;
    if (heading !== null && drift > 0) { position = turf.destination(position,drift/1000,heading).geometry.coordinates as Coordinate; area = turf.transformTranslate(area,drift/1000,heading); }
    return [{ id: group.map(r=>r.id).sort().join(':'), reports:group, position, area, baseRadius, radius:baseRadius+drift, age, confidence, triangulated, heading, speed, latest, probabilityMass:mass/total, demo:group.every(r=>r.id.startsWith('demo-')) }];
  });
}
export const confidenceLabel = (confidence: number) => confidence >= .65 ? 'high' : confidence >= .35 ? 'medium' : 'low';
