import type { Feature, FeatureCollection, Polygon } from 'geojson';
import type { Coordinate } from './moose-events';

// Low-poly 3D models drawn with MapLibre fill-extrusion: each model is a set of boxes
// in local metres (x forward, y left, z up), rotated to a heading and scaled up so it
// stays visible at street zoom levels. No 3D library or model files are needed.
type Box = [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: string];
export type ModelProps = { color: string; base: number; top: number; model: 'car' | 'moose'; id: string };

const CAR: Box[] = [
  [-2.25, 2.25, -0.95, 0.95, 0.35, 1.05, '#eeb45f'],   // body
  [-1.25, 0.85, -0.85, 0.85, 1.05, 1.6, '#1d2a31'],    // cabin + windows
  [-1.15, 0.75, -0.8, 0.8, 1.6, 1.68, '#eeb45f'],      // roof
  [1.45, 2.05, -1.0, -0.7, 0, 0.7, '#111417'],         // wheels
  [1.45, 2.05, 0.7, 1.0, 0, 0.7, '#111417'],
  [-1.95, -1.35, -1.0, -0.7, 0, 0.7, '#111417'],
  [-1.95, -1.35, 0.7, 1.0, 0, 0.7, '#111417'],
  [2.2, 2.32, -0.85, -0.5, 0.6, 0.85, '#fff4c2'],      // headlights
  [2.2, 2.32, 0.5, 0.85, 0.6, 0.85, '#fff4c2'],
  [-2.32, -2.2, -0.85, -0.5, 0.6, 0.85, '#d83d35'],    // tail lights
  [-2.32, -2.2, 0.5, 0.85, 0.6, 0.85, '#d83d35'],
];
const MOOSE: Box[] = [
  [0.65, 0.95, -0.42, -0.14, 0, 1.15, '#3a2a1f'],      // legs
  [0.65, 0.95, 0.14, 0.42, 0, 1.15, '#3a2a1f'],
  [-1.05, -0.75, -0.42, -0.14, 0, 1.15, '#3a2a1f'],
  [-1.05, -0.75, 0.14, 0.42, 0, 1.15, '#3a2a1f'],
  [-1.2, 1.05, -0.48, 0.48, 1.05, 1.95, '#5b3f2c'],    // body
  [0.35, 1.05, -0.42, 0.42, 1.95, 2.2, '#4d3524'],     // shoulder hump
  [0.95, 1.4, -0.26, 0.26, 1.55, 2.15, '#4d3524'],     // neck
  [1.3, 2.1, -0.22, 0.22, 1.75, 2.15, '#3f2b1e'],      // head
  [1.75, 2.15, -0.18, 0.18, 1.55, 1.78, '#3f2b1e'],    // muzzle
  [1.25, 1.6, 0.22, 1.0, 2.15, 2.28, '#d8c39a'],       // antlers
  [1.25, 1.6, -1.0, -0.22, 2.15, 2.28, '#d8c39a'],
];

function boxes(model: 'car' | 'moose', id: string, parts: Box[], at: Coordinate, heading: number, scale: number): Feature<Polygon, ModelProps>[] {
  const h = (heading * Math.PI) / 180, sin = Math.sin(h), cos = Math.cos(h);
  const mPerLat = 111320, mPerLng = 111320 * Math.cos((at[1] * Math.PI) / 180);
  // Heading is a compass bearing: x (forward) points along it, y (left) is 90° anticlockwise.
  const toLngLat = (x: number, y: number): Coordinate => {
    const east = (x * sin - y * cos) * scale, north = (x * cos + y * sin) * scale;
    return [at[0] + east / mPerLng, at[1] + north / mPerLat];
  };
  return parts.map(([x0, x1, y0, y1, z0, z1, color], i) => ({
    type: 'Feature', id: `${id}-${i}`,
    properties: { color, base: z0 * scale, top: z1 * scale, model, id },
    geometry: { type: 'Polygon', coordinates: [[toLngLat(x0, y0), toLngLat(x1, y0), toLngLat(x1, y1), toLngLat(x0, y1), toLngLat(x0, y0)]] },
  }));
}
export const CAR_SCALE = 7, MOOSE_SCALE = 9;
export function carModel(at: Coordinate, heading: number, scale = CAR_SCALE) { return boxes('car', 'car', CAR, at, heading, scale); }
export function mooseModel(id: string, at: Coordinate, heading: number, scale = MOOSE_SCALE) { return boxes('moose', id, MOOSE, at, heading, scale); }
export function collection(features: Feature<Polygon, ModelProps>[]): FeatureCollection<Polygon, ModelProps> { return { type: 'FeatureCollection', features }; }
