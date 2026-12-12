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
export async function fetchRoads(key: string, signal: AbortSignal): Promise<Road[]> {
  const query=`[out:json][timeout:20];way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential)$"](${key});out geom;`;
  const response=await fetch('https://overpass-api.de/api/interpreter',{method:'POST',body:new URLSearchParams({data:query}),signal:AbortSignal.any([signal,AbortSignal.timeout(22000)])});
  if (!response.ok) throw new Error('Road data is unavailable');
  const data: unknown=await response.json(); if (data && typeof data==='object' && 'remark' in data) throw new Error('Road data was incomplete');
  return parseRoads(data);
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
