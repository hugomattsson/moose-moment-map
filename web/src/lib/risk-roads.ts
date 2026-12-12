import * as turf from '@turf/turf';
import type { Feature, LineString } from 'geojson';
import type { Coordinate, MooseEvent } from './moose-events';
export type Road = { id: string; name: string; line: Feature<LineString> };
export type RiskRoad = { id: string; eventId: string; name: string; line: Feature<LineString>; metres: number; risk: 'high'|'medium'|'low'; age: number; confidence: number; demo: boolean };
export type Bounds = [number,number,number,number]; // south, west, north, east
export function roadAreaKey(bounds: Bounds) { const step=.02; return [Math.floor(bounds[0]/step)*step,Math.floor(bounds[1]/step)*step,Math.ceil(bounds[2]/step)*step,Math.ceil(bounds[3]/step)*step].map(n=>n.toFixed(2)).join(','); }
export function parseRoads(value: unknown): Road[] {
  if (!value || typeof value !== 'object' || !('elements' in value) || !Array.isArray(value.elements)) throw new Error('Invalid road data');
  return value.elements.flatMap((element: {id?: number; type?: string; geometry?: {lat:number;lon:number}[]; tags?: Record<string,string>}) => {
    if (element.type !== 'way' || !Array.isArray(element.geometry) || element.geometry.length < 2) return [];
    const coords = element.geometry.filter(p=>Number.isFinite(p.lat)&&Number.isFinite(p.lon)).map(p=>[p.lon,p.lat] as Coordinate); if (coords.length<2) return [];
    return [{id:String(element.id),name:element.tags?.['ref'] ? `Road ${element.tags['ref']}` : element.tags?.['name'] ?? 'Unnamed road',line:turf.lineString(coords)}];
  });
}
// Public Overpass instances are often overloaded: try mirrors in turn, each with its own timeout.
const OVERPASS_ENDPOINTS=['https://overpass-api.de/api/interpreter','https://overpass.private.coffee/api/interpreter','https://overpass.kumi.systems/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export async function fetchRoads(key: string, signal: AbortSignal): Promise<Road[]> {
  const query=`[out:json][timeout:15];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)$"](${key});out geom qt;`;
  let last: unknown=null;
  for (const url of OVERPASS_ENDPOINTS) {
    try {
      const response=await fetch(url,{method:'POST',body:new URLSearchParams({data:query}),signal:AbortSignal.any([signal,AbortSignal.timeout(12000)])});
      if (!response.ok) throw new Error('Road data is unavailable');
      const data: unknown=await response.json(); if (data && typeof data==='object' && 'remark' in data) throw new Error('Road data was incomplete');
      return parseRoads(data);
    } catch (error) { if (signal.aborted) throw error; last=error; }
  }
  throw last instanceof Error ? last : new Error('Road data is unavailable');
}
// Fallback that needs no network: road geometry from the vector tiles the map has already loaded
// (OpenMapTiles schema: source-layer "transportation", names in "transportation_name").
export type TileFeature = { geometry: { type: string; coordinates: unknown }; properties: Record<string, unknown> | null };
const TILE_ROAD_CLASSES=new Set(['motorway','trunk','primary','secondary','tertiary','minor']);
const CLASS_LABEL: Record<string,string>={motorway:'Motorway',trunk:'Main road',primary:'Main road',secondary:'Road',tertiary:'Road',minor:'Local road'};
function tileLines(feature: TileFeature): Coordinate[][] {
  const g=feature.geometry; const ok=(line: unknown): line is Coordinate[] => Array.isArray(line)&&line.length>=2&&line.every(p=>Array.isArray(p)&&Number.isFinite(p[0])&&Number.isFinite(p[1]));
  if (g.type==='LineString') return ok(g.coordinates)?[g.coordinates]:[];
  if (g.type==='MultiLineString'&&Array.isArray(g.coordinates)) return g.coordinates.filter(ok);
  return [];
}
export function roadsFromTileFeatures(lines: TileFeature[], names: TileFeature[], limit=4000): Road[] {
  const labels=names.flatMap(f=>{const p=f.properties??{};const ref=typeof p['ref']==='string'&&p['ref']?`Road ${p['ref']}`:null;const name=ref??(typeof p['name']==='string'&&p['name']?p['name']:null);if(!name)return [];return tileLines(f).map(c=>{const line=turf.lineString(c);return {name,line,box:turf.bbox(line)};});});
  const roads: Road[]=[];
  for (const feature of lines) {
    const cls=String(feature.properties?.['class']??''); if(!TILE_ROAD_CLASSES.has(cls)) continue;
    for (const coords of tileLines(feature)) {
      if (roads.length>=limit) return roads;
      const line=turf.lineString(coords); const mid=turf.along(line,turf.length(line)/2).geometry.coordinates; const pad=.0006;
      const label=labels.find(l=>mid[0]!>=l.box[0]!-pad&&mid[0]!<=l.box[2]!+pad&&mid[1]!>=l.box[1]!-pad&&mid[1]!<=l.box[3]!+pad&&turf.pointToLineDistance(mid,l.line)<.03);
      roads.push({id:`tile-${roads.length}`,name:label?.name??CLASS_LABEL[cls]??'Road',line});
    }
  }
  return stitchRoads(roads);
}
// Vector tiles cut roads at tile edges. Join pieces with the same name whose ends meet (within ~3 m)
// so demo drives and risk stretches follow whole roads instead of short fragments.
export function stitchRoads(roads: Road[]): Road[] {
  const near=(a: number[], b: number[]) => Math.abs(a[0]!-b[0]!)<.00005&&Math.abs(a[1]!-b[1]!)<.00003;
  const groups=new Map<string,Coordinate[][]>();
  for (const road of roads) { const list=groups.get(road.name)??[]; list.push(road.line.geometry.coordinates as Coordinate[]); groups.set(road.name,list); }
  const out: Road[]=[];
  for (const [name,pieces] of groups) {
    const pool=pieces.map(p=>[...p]);
    while (pool.length) {
      let line=pool.pop()!; let grew=true;
      while (grew) {
        grew=false;
        for (let i=0;i<pool.length;i++) {
          const p=pool[i]!; const start=line[0]!, end=line[line.length-1]!;
          if (near(end,p[0]!)) line=[...line,...p.slice(1)];
          else if (near(end,p[p.length-1]!)) line=[...line,...[...p].reverse().slice(1)];
          else if (near(start,p[p.length-1]!)) line=[...p.slice(0,-1),...line];
          else if (near(start,p[0]!)) line=[...[...p].reverse().slice(0,-1),...line];
          else continue;
          pool.splice(i,1); grew=true; break;
        }
      }
      out.push({id:`tile-${out.length}`,name,line:turf.lineString(line)});
    }
  }
  return out;
}
export function buildRiskRoads(events: MooseEvent[], roads: Road[]): RiskRoad[] {
  const risks: RiskRoad[]=[];
  for (const event of events) {
    const area=turf.buffer(event.area,.1,{steps:8}) ?? event.area; const box=turf.bbox(area);
    for (const road of roads) {
      const rb=turf.bbox(road.line); if (rb[2]!<box[0]!||rb[0]!>box[2]!||rb[3]!<box[1]!||rb[1]!>box[3]!) continue;
      const length=turf.length(road.line)*1000; const risk=event.age<15&&event.confidence>=.65?'high':event.age<30&&event.confidence>=.35?'medium':'low';
      // Clip sampled 20 m road pieces against the buffered uncertainty region.
      let start: number|null=null; let run=0;
      const add=(end:number) => { if(start===null||end<=start) return; const line=turf.lineSliceAlong(road.line,start/1000,end/1000); risks.push({id:`${event.id}/${road.id}/${run++}`,eventId:event.id,name:road.name,line,metres:end-start,risk,age:event.age,confidence:event.confidence,demo:event.demo}); start=null; };
      for (let d=0;d<length;d+=20) { const end=Math.min(length,d+20); const inside=turf.booleanPointInPolygon(turf.along(road.line,(d+end)/2000),area); if(inside&&start===null) start=d; if(!inside&&start!==null) add(d); }
      add(length);
    }
  }
  return risks.sort((a,b)=>({high:0,medium:1,low:2}[a.risk]-{high:0,medium:1,low:2}[b.risk])||a.age-b.age);
}
export function approachingWarning(position: Coordinate, heading: number|null, roads: RiskRoad[]): RiskRoad|null {
  if(heading===null) return null;
  return roads.filter(r=>r.risk!=='low').map(road=>({road,point:turf.nearestPointOnLine(road.line,position)})).filter(({point}) => {
    const d=turf.distance(position,point); if(d>1.5) return false;
    if(d<.05) return true;
    const angle=Math.abs(((turf.bearing(position,point)-heading+540)%360)-180); return angle<=60;
  }).sort((a,b)=>turf.distance(position,a.point)-turf.distance(position,b.point))[0]?.road??null;
}
export function simulationPoint(road: Road, elapsedSeconds: number) {
  const length=turf.length(road.line); const distance=Math.min(length,elapsedSeconds*60/3600); const point=turf.along(road.line,distance).geometry.coordinates as Coordinate;
  const before=turf.along(road.line,Math.max(0,distance-.01)); const after=turf.along(road.line,Math.min(length,distance+.01));
  return {position:point,heading:(turf.bearing(before,after)+360)%360,done:distance>=length};
}
