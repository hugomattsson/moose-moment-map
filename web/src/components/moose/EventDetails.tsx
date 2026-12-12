import { useEffect, useState } from 'react';
import { ConfirmEvent } from './ConfirmEvent';
import { X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { confidenceLabel } from '@/lib/moose-events';
import type { MooseEvent } from '@/lib/moose-events';
function ReportPhoto({path,roadCamera=false}:{path:string;roadCamera?:boolean}) {
  const [url,setUrl]=useState<string|null>(null);const [failed,setFailed]=useState(false);
  useEffect(()=>{let active=true;void supabase.storage.from('report-images').createSignedUrl(path,300).then(({data,error})=>{if(active){setUrl(data?.signedUrl??null);setFailed(!!error);}});return()=>{active=false;};},[path]);
  return url ? <figure className={roadCamera?'road-camera-thumbnail':undefined}><img src={url} width={320} height={200} alt={roadCamera?'Trafikverket road camera wildlife detection':'Photo attached to this moose observation'} loading="lazy" onError={()=>{setUrl(null);setFailed(true);}}/>{roadCamera&&<figcaption>Image: Trafikverket</figcaption>}</figure> : <div className="event-photo-placeholder">{failed?'Photo unavailable':'Loading photo…'}</div>;
}
export function EventDetails({event,onClose}:{event:MooseEvent;onClose:()=>void}) {
  return <section className="event-details" aria-label="Moose event details"><button className="detail-close" aria-label="Close event details" onClick={onClose}><X size={20}/></button><div className="eyebrow">{event.demo?'DEMO · NOT A LIVE SIGHTING':'ESTIMATED MOOSE EVENT'}</div><h2>{event.triangulated ? `Triangulated from ${event.triangulated} reports` : `${event.reports.length} ${event.reports.length===1?'report':'reports'} · Estimated position`}</h2><p>{Math.floor(event.age)} min ago · {confidenceLabel(event.confidence)} confidence</p><div className="event-facts"><span><strong>{Math.max(...event.reports.map(r=>r.moose_count))}{event.reports.some(r=>r.moose_count>=3)?'+':''}</strong>moose reported</span><span><strong>80%</strong>probability area</span><span><strong>~{Math.round(event.radius)} m</strong>uncertainty reach</span></div>{event.heading!==null&&<p>Travel direction {Math.round(event.heading)}°{event.speed!==null?` · Estimated ${(event.speed*.06).toFixed(1)} km/h`: ' · Reported heading'}</p>}<ConfirmEvent event={event}/><div className="event-photos">{event.reports.filter(r=>r.image_path).map(r=><ReportPhoto key={r.id} path={r.image_path!} roadCamera={!!r.road_camera_id}/>)}</div><small>Community estimate, not a verified location. The shaded area grows as observations age. “&gt;150 m” uses a 150–350 m modelling range.</small></section>;
}
