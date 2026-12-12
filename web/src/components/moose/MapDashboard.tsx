import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import L from 'leaflet';
import * as turf from '@turf/turf';
import { ArrowRight, Camera, Car, ChevronDown, ChevronUp, Clock3, Compass, Crosshair, Info, Layers, Leaf, Minus, Plus, Radio, Route, ShieldCheck, TriangleAlert, Volume2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { listCameras } from '@/lib/camera-api';
import { buildFovConeLatLngs, formatCompassCardinal } from '@/lib/camera-geo';
import { E4_JONKOPING_PERIMETER, E4_JONKOPING_STRETCH } from '@/lib/e4-corridor';
import { reportsOptions } from '@/lib/reports';
import type { Sighting } from '@/lib/reports';
import { observationArea, confidenceLabel } from '@/lib/moose-events';
import type { Coordinate, MooseEvent } from '@/lib/moose-events';
import { approachingWarning, roadAreaKey, simulationPoint } from '@/lib/risk-roads';
import type { Road } from '@/lib/risk-roads';
import { MooseMark } from './Brand';
import { useSmartMap } from './useSmartMap';
import { EventDetails } from './EventDetails';
const EMPTY_DEMO: Sighting[]=[];
function tooltip(text:string) {const node=document.createElement('span');node.textContent=text;return node;}
function makeDemo(road:Road,now:number):Sighting[] {
  const target=turf.along(road.line,turf.length(road.line)*.6).geometry.coordinates as Coordinate;
  return [0,120,240].map((angle,i)=>{const observer=turf.destination(target,.1,angle).geometry.coordinates as Coordinate;return {id:`demo-${i}`,lat:observer[1],lng:observer[0],created_at:new Date(now).toISOString(),observed_at:new Date(now).toISOString(),bearing_deg:(turf.bearing(observer,target)+360)%360,distance_band:'75_150',moose_heading_deg:null,moose_count:1,status:'active',subject:'moose',source:'photo',trust_score:.9,image_path:null};});
}
export default function MapDashboard({ center = null, reported = false }: { center?: [number, number] | null; reported?: boolean }) {
  const container=useRef<HTMLDivElement>(null), map=useRef<L.Map|null>(null), perimeterLayer=useRef<L.LayerGroup|null>(null), camerasLayer=useRef<L.LayerGroup|null>(null), sightings=useRef<L.LayerGroup|null>(null), position=useRef<L.Marker|null>(null);
  const [areaKey,setAreaKey]=useState<string|null>(null),[showCones,setShowCones]=useState(true),[showCameras,setShowCameras]=useState(true),[showPerimeter,setShowPerimeter]=useState(true),[sheetOpen,setSheetOpen]=useState(true),[selected,setSelected]=useState<string|null>(null);
  const [locationMessage,setLocationMessage]=useState('Use your location to see the roads around you.');
  const [live,setLive]=useState(false),[drive,setDrive]=useState(false),[simulatorOpen,setSimulatorOpen]=useState(false),[chosenRoad,setChosenRoad]=useState('');
  const [simulation,setSimulation]=useState<{road:Road;started:number;reports:Sighting[]}|null>(null);
  const [driver,setDriver]=useState<{position:Coordinate;heading:number|null;speed:number|null}|null>(null);
  const [soundReady,setSoundReady]=useState(false);const audio=useRef<AudioContext|null>(null);const lastAlarm=useRef<{id:string;at:number}|null>(null);
  const queryClient=useQueryClient();const {data,refetch,isFetching}=useSuspenseQuery(reportsOptions());
  const camerasQuery=useQuery({queryKey:['registered-cameras'],queryFn:()=>listCameras(),staleTime:30_000});
  const registeredCameras=camerasQuery.data?.cameras??[];
  const smart=useSmartMap(data.reports,areaKey,simulation?.reports??EMPTY_DEMO);
  const visibleEvents=smart.events;
  const event=visibleEvents.find(e=>e.id===selected || (!!selected && e.reports.some(r=>selected.split(':').includes(r.id))));
  const warning=drive&&driver?approachingWarning(driver.position,driver.heading,smart.risks):null;
  const demoRoads=useMemo(()=>smart.roads.filter(r=>turf.length(r.line)>=.3).slice(0,60),[smart.roads]);
  useEffect(()=>{
    if(!container.current)return;
    const instance=L.map(container.current,{zoomControl:false,scrollWheelZoom:true,wheelPxPerZoomLevel:120,wheelDebounceTime:50}).setView(center??E4_JONKOPING_STRETCH.center,center?15:E4_JONKOPING_STRETCH.defaultZoom);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Roads: Overpass',maxZoom:19}).addTo(instance);
    perimeterLayer.current=L.layerGroup().addTo(instance);
    camerasLayer.current=L.layerGroup().addTo(instance);
    sightings.current=L.layerGroup().addTo(instance);map.current=instance;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const updateArea=()=>{clearTimeout(timer);timer=setTimeout(()=>{const b=instance.getBounds();const size=instance.distance(b.getSouthWest(),b.getNorthEast());setAreaKey(instance.getZoom()<12||size>35000?null:roadAreaKey([b.getSouth(),b.getWest(),b.getNorth(),b.getEast()]));},650);};
    instance.on('moveend',updateArea);updateArea();
    const resize=new ResizeObserver(()=>instance.invalidateSize());resize.observe(container.current);
    return()=>{clearTimeout(timer);resize.disconnect();instance.off('moveend',updateArea);instance.remove();map.current=null;};
  },[]);
  useEffect(()=>{
    const layers=perimeterLayer.current;if(!layers)return;layers.clearLayers();
    if(!showPerimeter)return;
    const {perimeterRing}=E4_JONKOPING_PERIMETER;
    if(perimeterRing.length<3)return;
    L.polygon(perimeterRing,{color:'transparent',fillColor:'#10b981',fillOpacity:.08,interactive:false}).addTo(layers);
    L.polyline(perimeterRing,{color:'#ffffff',weight:5,opacity:.75,interactive:false}).addTo(layers);
    L.polyline(perimeterRing,{color:'#059669',weight:2.5,dashArray:'10 5',opacity:.95}).bindTooltip(tooltip(`${E4_JONKOPING_STRETCH.name} road perimeter · ${E4_JONKOPING_STRETCH.lengthKm} km corridor (±${E4_JONKOPING_STRETCH.perimeterHalfWidthM} m verge)`),{sticky:true}).addTo(layers);
  },[showPerimeter]);
  useEffect(()=>{
    const layers=camerasLayer.current;if(!layers)return;layers.clearLayers();
    if(!showCameras)return;
    for(const cam of registeredCameras){
      const cone=L.polygon(buildFovConeLatLngs(cam.lat,cam.lng,cam.heading_deg,cam.fov_deg,cam.range_m),{color:'#0284c7',weight:1.5,fillColor:'#0ea5e9',fillOpacity:.16,opacity:.7,dashArray:'4 3'});
      cone.bindTooltip(tooltip(`${cam.label} · ${Math.round(cam.heading_deg)}° ${formatCompassCardinal(cam.heading_deg)} · ${cam.fov_deg}° FOV · ${cam.range_m} m`),{sticky:true}).addTo(layers);
      const pinIcon=L.divIcon({className:'registered-pin-icon',iconSize:[18,18],iconAnchor:[9,9],html:'<div style="width:16px;height:16px;border-radius:9999px;background:#0ea5e9;border:2px solid #ffffff;box-shadow:0 1px 4px rgba(0,0,0,0.4);display:flex;align-items:center;justify-content:center;"><div style="width:5px;height:5px;border-radius:9999px;background:#082f49;"></div></div>'});
      L.marker([cam.lat,cam.lng],{icon:pinIcon,alt:`Registered camera: ${cam.label}`,title:cam.label}).bindTooltip(tooltip(`${cam.label} (${cam.id}) · ${cam.range_m} m coverage`)).addTo(layers);
    }
  },[registeredCameras,showCameras]);
  useEffect(()=>{
    const layers=sightings.current;if(!layers)return;layers.clearLayers();
    for(const e of visibleEvents){
      const fade=Math.max(.08,1-e.age/60);const color=e.demo?'var(--location)':'var(--warning)';
      L.geoJSON(e.area,{style:{color,weight:1,fillColor:color,fillOpacity:.13*fade,opacity:.6*fade},interactive:false}).addTo(layers);
      if(showCones)for(const r of e.reports)L.geoJSON(observationArea(r),{style:{color:'var(--primary)',weight:1,fillOpacity:0,opacity:.45*fade,dashArray:'4 5'},interactive:false}).addTo(layers);
      const icon=L.divIcon({className:'moose-event-icon',html:'<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><path d="M18 24 12 19 8 19 7 13M12 19 12 9M12 16 17 12M30 24 36 19 40 19 41 13M36 19 36 9M36 16 31 12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="m17 23 7-3 7 3-2 13-5 5-5-5-2-13Z" fill="currentColor"/></svg>',iconSize:[42,42],iconAnchor:[21,21]});
      L.marker([e.position[1],e.position[0]],{icon,opacity:fade,alt:e.triangulated?`Triangulated from ${e.triangulated} reports`:'Estimated moose position',title:'View moose event'}).addTo(layers).bindTooltip(tooltip(`${e.demo?'DEMO · ':''}${e.triangulated?`Triangulated from ${e.triangulated} reports`:`${e.reports.length} reports`} · ${confidenceLabel(e.confidence)} confidence`)).on('click',()=>setSelected(e.id));
      if(e.heading!==null){const end=turf.destination(e.position,Math.min(.25,Math.max(.08,e.radius/1000)),e.heading).geometry.coordinates as Coordinate;L.polyline([[e.position[1],e.position[0]],[end[1],end[0]]],{color:'var(--primary)',weight:3,interactive:false}).addTo(layers);L.marker([end[1],end[0]],{interactive:false,icon:L.divIcon({className:'movement-arrow',html:`<span style="transform:rotate(${e.heading}deg)">↑</span>`,iconSize:[24,24],iconAnchor:[12,12]})}).addTo(layers);}
    }
    for(const road of [...smart.risks].reverse())L.geoJSON(road.line,{style:{color:`var(--risk-${road.risk})`,weight:7,opacity:Math.max(.15,1-road.age/60)}}).addTo(layers).bindTooltip(tooltip(`${road.demo?'DEMO · ':''}Moose near ${road.name} · ${road.risk} risk`)).on('click',()=>setSelected(road.eventId));
  },[visibleEvents,smart.risks,showCones]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>void queryClient.invalidateQueries({queryKey:['reports','active']}),300);};
    const channel=supabase.channel(`map-reports-${crypto.randomUUID()}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'reports',filter:'status=eq.active'},refresh).on('postgres_changes',{event:'UPDATE',schema:'public',table:'reports'},refresh).subscribe(status=>{setLive(status==='SUBSCRIBED');if(status==='SUBSCRIBED')refresh();});
    // Revalidate periodically and on focus too: DELETE notifications cannot be safely filtered.
    const interval=setInterval(refresh,60000);window.addEventListener('focus',refresh);
    return()=>{clearTimeout(timer);clearInterval(interval);window.removeEventListener('focus',refresh);void supabase.removeChannel(channel);};
  },[queryClient]);
  useEffect(()=>{if(center)map.current?.setView(center,15);},[center?.[0],center?.[1]]);
  useEffect(()=>{
    if(!drive||simulation)return;
    if(!navigator.geolocation){setLocationMessage('Drive mode needs location access.');return;}
    setLocationMessage('Finding your location for drive mode…');
    let previous:{p:Coordinate;time:number}|null=null;
    const id=navigator.geolocation.watchPosition(({coords,timestamp})=>{
      const p:Coordinate=[coords.longitude,coords.latitude];let heading=coords.heading;
      if(heading===null&&previous&&turf.distance(previous.p,p)>.015)heading=(turf.bearing(previous.p,p)+360)%360;
      setDriver({position:p,heading,speed:coords.speed});previous={p,time:timestamp};setLocationMessage(heading===null?'Following your location. Direction will be detected when you move.':'Following your position and direction of travel.');
    },()=>setLocationMessage('Location unavailable. Drive warnings need location access; do not rely on this view.'),{enableHighAccuracy:true,timeout:10000,maximumAge:3000});
    return()=>navigator.geolocation.clearWatch(id);
  },[drive,simulation]);
  useEffect(()=>{
    if(!simulation)return;
    const update=()=>{const point=simulationPoint(simulation.road,(Date.now()-simulation.started)/1000);setDriver({position:point.position,heading:point.heading,speed:60/3.6});if(point.done){setSimulation(null);setDrive(false);setLocationMessage('Demo drive finished. No live reports were created.');}};
    update();const timer=setInterval(update,1000);return()=>clearInterval(timer);
  },[simulation]);
  useEffect(()=>{
    if(!driver||!map.current)return;
    position.current?.remove();position.current=L.marker([driver.position[1],driver.position[0]],{icon:L.divIcon({className:simulation?'driver-dot demo-car':'driver-dot',html:simulation?'🚙':'',iconSize:[24,24],iconAnchor:[12,12]}),alt:simulation?'Demo car':'Your location'}).addTo(map.current);
    if(drive)map.current.setView([driver.position[1],driver.position[0]],15,{animate:false});
  },[driver,drive,simulation]);
  useEffect(()=>{
    if(!warning||!soundReady||!audio.current)return;
    if(lastAlarm.current?.id===warning.eventId&&Date.now()-lastAlarm.current.at<30000)return;
    lastAlarm.current={id:warning.eventId,at:Date.now()};const context=audio.current;
    for(let i=0;i<3;i++){const oscillator=context.createOscillator(),gain=context.createGain();oscillator.connect(gain);gain.connect(context.destination);oscillator.frequency.value=740;const at=context.currentTime+i*.3;gain.gain.setValueAtTime(.001,at);gain.gain.exponentialRampToValueAtTime(.12,at+.03);gain.gain.exponentialRampToValueAtTime(.001,at+.2);oscillator.start(at);oscillator.stop(at+.22);}
  },[warning?.eventId,soundReady]);
  useEffect(()=>()=>{void audio.current?.close();},[]);
  function unlockSound(){try{audio.current??=new AudioContext();void audio.current.resume().then(()=>setSoundReady(audio.current?.state==='running'));}catch{setSoundReady(false);}}
  function locate(){if(!navigator.geolocation){setLocationMessage('Location is not supported by this browser.');return;}setLocationMessage('Finding your location…');navigator.geolocation.getCurrentPosition(({coords})=>{const p:Coordinate=[coords.longitude,coords.latitude];setDriver({position:p,heading:coords.heading,speed:coords.speed});map.current?.flyTo([p[1],p[0]],14);setLocationMessage('Your location is shown on the map.');},()=>setLocationMessage('Location unavailable. Allow location access or explore manually.'),{enableHighAccuracy:true,timeout:10000,maximumAge:60000});}
  function focusEvent(e:MooseEvent){map.current?.flyTo([e.position[1],e.position[0]],15);setSelected(e.id);}
  function startSimulation(){const road=demoRoads.find(r=>r.id===(chosenRoad||demoRoads[0]?.id));if(!road)return;unlockSound();setSelected(null);setSimulatorOpen(false);setSimulation({road,started:Date.now(),reports:makeDemo(road,Date.now())});setDrive(true);}
  function stopDrive(){setDrive(false);setSimulation(null);setDriver(null);position.current?.remove();lastAlarm.current=null;}
  return <main className={`map-layout${drive?' is-driving':''}`}>
    <aside className="map-sidebar"><div className="sidebar-intro"><div className="eyebrow"><span className="status-dot"/> EYES ON THE ROAD</div><h1>Safer roads.<br/>Together.</h1><p>Live observations.<br/>A clearer picture of what’s ahead.</p></div><section className="activity-card"><div className="section-label"><span>Community sightings</span><span className={live?'live-pill':'offline-pill'}><Radio size={12}/>{live?'Live':'Connecting'}</span></div><div className="sighting-total">{data.unavailable?'—':visibleEvents.filter(e=>!e.demo).length}<span>moose events</span></div><div className="card-foot"><Clock3 size={14}/> Estimates expire after 60 minutes</div></section><section className="recent-section"><div className="section-label"><h2>Live estimates</h2><button className="text-button" onClick={()=>void refetch()} aria-label="Refresh sightings">{isFetching?'Updating…':'Refresh'}</button></div>{data.unavailable||smart.error?<div className="empty-sightings"><Info size={28}/><h3>Sightings are unavailable</h3><p>{smart.error??'Refresh to reconnect. Road warnings may be incomplete.'}</p></div>:visibleEvents.length===0?<div className="empty-sightings"><span className="empty-moose"><MooseMark/></span><h3>It’s quiet out here</h3><p>No recent moose events.<br/>No warnings does not mean no wildlife.</p></div>:<div className="report-list">{visibleEvents.slice(0,20).map(e=><button key={e.id} onClick={()=>focusEvent(e)} className="report-item"><TriangleAlert size={22}/><span><strong>{e.demo?'DEMO · ':''}{e.triangulated?`Triangulated from ${e.triangulated} reports`:`${e.reports.length} ${e.reports.length===1?'report':'reports'}`}</strong><small>{Math.floor(e.age)} min ago · {confidenceLabel(e.confidence)} confidence</small></span><ArrowRight size={16}/></button>)}</div>}</section><section className="location-card"><h3>Around your next turn</h3><p role="status">{locationMessage}</p><button onClick={locate}><Crosshair size={16}/>{driver?'Recenter on me':'Enable my location'}<ArrowRight size={15}/></button></section><div className="sidebar-bottom"><ShieldCheck size={16}/><span>Community estimates.<br/>Always watch the road.</span><Link to="/about" aria-label="About Moose Alert"><Info size={18}/></Link></div></aside>
    <section className="map-panel" aria-label="Live moose sightings map"><div ref={container} className="leaflet-map" data-testid="live-map"/>
      {!drive&&<><div className="map-top-card"><span className="map-top-icon"><Leaf size={20}/></span><div><strong>A clearer road ahead</strong><span>Live estimates · 80% probability areas</span></div></div><div className="smart-map-actions"><button onClick={()=>{unlockSound();setDriver(null);setDrive(true);}}><Car size={18}/>Drive mode</button><button onClick={()=>{if(simulation)stopDrive();else setSimulatorOpen(!simulatorOpen);}}><Compass size={18}/>{simulation?'End demo':'Simulate drive'}</button><button aria-pressed={showCones} onClick={()=>setShowCones(!showCones)}><Layers size={17}/>{showCones?'Hide observer cones':'Show observer cones'}</button><button aria-pressed={showCameras} onClick={()=>setShowCameras(!showCameras)}><Camera size={17}/>{showCameras?`Hide cameras (${registeredCameras.length})`:`Show cameras (${registeredCameras.length})`}</button><button aria-pressed={showPerimeter} onClick={()=>setShowPerimeter(!showPerimeter)}><Route size={17}/>{showPerimeter?'Hide road perimeter':'Show road perimeter'}</button></div></>}
      {simulatorOpen&&!drive&&<section className="simulation-picker" aria-label="Drive simulation"><h2>Choose a demo road</h2><p>A demo car travels at 60 km/h. Three labeled demo observations appear nearby; nothing is saved.</p>{demoRoads.length>0?<><label htmlFor="demo-road">Road to drive</label><select id="demo-road" value={chosenRoad||demoRoads[0]?.id} onChange={e=>setChosenRoad(e.target.value)}>{demoRoads.map(r=><option key={r.id} value={r.id}>{r.name} · {(turf.length(r.line)).toFixed(1)} km</option>)}</select><button className="primary-button" onClick={startSimulation}>Start demo drive</button></>:<p>{smart.roadsLoading?'Loading roads…':'Zoom into an area with roads to start a demo.'}</p>}<button className="text-button" onClick={()=>setSimulatorOpen(false)}>Cancel simulation</button></section>}
      {reported&&!drive&&<div className="report-confirmation" role="status"><ShieldCheck size={20}/><span><strong>Thanks! Drivers nearby are being alerted now</strong><small>Your observation is on the live map.</small></span></div>}
      {!drive&&<><div className="map-controls"><button aria-label="Reset map orientation" onClick={()=>map.current?.setView(E4_JONKOPING_STRETCH.center,E4_JONKOPING_STRETCH.defaultZoom)}><Compass size={23}/><small>N</small></button><div className="zoom-controls"><button aria-label="Zoom in" onClick={()=>map.current?.zoomIn()}><Plus size={22}/></button><button aria-label="Zoom out" onClick={()=>map.current?.zoomOut()}><Minus size={22}/></button></div><button aria-label="Find my location" onClick={locate}><Crosshair size={23}/></button></div><div className="smart-legend"><span><i className="risk-high"/>High</span><span><i className="risk-medium"/>Medium</span><span><i className="risk-low"/>Low risk</span><span><i className="camera-coverage-key"/>Camera coverage</span><span><i className="road-perimeter-key"/>Road perimeter</span><span className="probability-key">Shaded: uncertainty</span></div></>}
      {!drive&&<div className="smart-map-bottom"><section className="warning-sheet" aria-label="Road warnings"><button className="warning-sheet-toggle" aria-expanded={sheetOpen} onClick={()=>setSheetOpen(!sheetOpen)}><TriangleAlert size={19}/><strong>Road warnings</strong><span>{smart.risks.length}</span>{sheetOpen?<ChevronDown size={18}/>:<ChevronUp size={18}/>}</button>{sheetOpen&&<div className="warning-sheet-content"><p className="road-status" role="status">{!areaKey?'Zoom in to load road warnings.':smart.roadsLoading?'Checking roads in this area…':smart.roadsError?'Road data unavailable. Warnings may be incomplete.':data.unavailable||smart.error?'Live estimates unavailable. Warnings may be incomplete.':smart.risks.length===0?'No risk stretches identified. Stay alert for wildlife.':'Risk stretches in this map area'}</p>{smart.roadsError&&<button className="text-button" onClick={()=>void smart.refreshRoads()}>Retry road data</button>}{smart.risks.slice(0,30).map(r=><button key={r.id} className={`road-warning risk-${r.risk}`} onClick={()=>{const e=visibleEvents.find(e=>e.id===r.eventId);if(e)focusEvent(e);}}><i/><span>{r.demo?'DEMO · ':''}Moose near {r.name}<small>approx. {Math.round(r.metres/20)*20} m stretch · {Math.floor(r.age)} min ago · {confidenceLabel(r.confidence)} confidence</small></span><ArrowRight size={16}/></button>)}</div>}</section><Link to="/report" className="report-button"><MooseMark/><span>Report moose<small>Only when safely stopped</small></span><Plus size={23}/></Link></div>}
      {event&&!drive&&<EventDetails event={event} onClose={()=>setSelected(null)}/>}
      {drive&&<><div className="drive-toolbar"><div><Car size={24}/><strong>{simulation?'DEMO DRIVE · 60 km/h':'Drive mode'}</strong></div><div className="drive-toolbar-buttons">{simulation&&<button onClick={()=>setDrive(false)}>View demo map</button>}<button onClick={stopDrive}><X size={20}/>Exit drive mode</button></div></div><div className={`drive-banner${warning?' has-warning':''}`} role={warning?'alert':'status'}>{warning?<><TriangleAlert size={80}/><div className="eyebrow">{warning.demo?'DEMO WARNING · NOT LIVE':'WILDLIFE WARNING'}</div><h1>Moose ahead</h1><h2>Near {warning.name}</h2><p>Slow down safely. Watch both sides of the road.</p><strong>{confidenceLabel(warning.confidence)} confidence · within 1.5 km</strong></>:<><ShieldCheck size={58}/><h1>{driver?'Watching the road ahead':'Waiting for your location'}</h1><p>{smart.roadsError||!areaKey?'Road coverage unavailable. Do not rely on warnings.':data.unavailable||smart.error?'Live observations unavailable. Do not rely on warnings.':driver?.heading===null?'Direction is detected as you move.':'No nearby high or medium risk stretches ahead.'}</p><small>{locationMessage}</small></>}<div className="drive-sound"><Volume2 size={18}/>{soundReady?'Sound enabled':'Sound unavailable'} · Keep your eyes on the road</div></div><div className="drive-disclaimer">{simulation?'SIMULATION ONLY · No live reports created':'Set up while safely stopped. Community estimates can miss wildlife.'}</div></>}
    </section>
  </main>;
}
