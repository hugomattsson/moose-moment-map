import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchRoads } from '@/lib/risk-roads';
import type { Road, RiskRoad } from '@/lib/risk-roads';
import type { MooseEvent } from '@/lib/moose-events';
import type { Sighting } from '@/lib/reports';
export function useSmartMap(reports: Sighting[], areaKey: string|null, demo: Sighting[], tileRoads: Road[] = []) {
  const [now,setNow]=useState(()=>Date.now());
  const [result,setResult]=useState<{events:MooseEvent[];risks:RiskRoad[];error:string|null}>({events:[],risks:[],error:null});
  const worker=useRef<Worker|null>(null); const sequence=useRef(0);
  const roads=useQuery({queryKey:['overpass-roads',areaKey],enabled:!!areaKey,queryFn:({signal})=>fetchRoads(areaKey!,signal),staleTime:1800000,gcTime:3600000,retry:false});
  useEffect(()=>{ const timer=setInterval(()=>setNow(Date.now()),10000); return()=>clearInterval(timer); },[]);
  useEffect(()=>{
    const instance=new Worker(new URL('../../lib/smart-map.worker.ts',import.meta.url),{type:'module'}); worker.current=instance;
    instance.onmessage=(message:MessageEvent<typeof result & {sequence:number}>)=>{if(message.data.sequence===sequence.current) setResult(message.data);};
    instance.onerror=()=>setResult({events:[],risks:[],error:'Estimates are unavailable. Please refresh the map.'});
    return()=>{instance.terminate();worker.current=null;};
  },[]);
  // Prefer detailed Overpass roads; fall back to roads from the loaded map tiles.
  const activeRoads=roads.data&&roads.data.length>0?roads.data:tileRoads;
  useEffect(()=>{worker.current?.postMessage({sequence:++sequence.current,reports:[...reports,...demo],roads:activeRoads,now});},[reports,demo,activeRoads,now]);
  // Exact expiry, independent of the regular age refresh.
  useEffect(()=>{const next=Math.min(...[...reports,...demo].map(r=>Date.parse(r.observed_at)+3600000).filter(t=>t>Date.now()));if(!Number.isFinite(next))return;const timer=setTimeout(()=>setNow(Date.now()),next-Date.now()+1);return()=>clearTimeout(timer);},[reports,demo,now]);
  return {...result,roads:activeRoads,roadsLoading:roads.isFetching&&activeRoads.length===0,roadsError:roads.isError&&activeRoads.length===0,roadsReady:activeRoads.length>0,now,refreshRoads:roads.refetch};
}
