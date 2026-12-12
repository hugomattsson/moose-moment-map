import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import Map, { Marker, type MapRef } from 'react-map-gl/maplibre';
import { Source, Layer } from './MapGeoJSON';
import { mapLibrary, OPEN_MAP_STYLE, mapColors } from './maplibre-config';
import { eventMapData, headingCone } from '@/lib/map-layers';
import * as turf from '@turf/turf';
import { ArrowRight, Car, ChevronDown, ChevronUp, Clock3, Compass, Crosshair, Info, Layers, Leaf, Minus, Plus, Radio, ShieldCheck, TriangleAlert, Volume2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { reportsOptions } from '@/lib/reports';
import type { Sighting } from '@/lib/reports';
import { confidenceLabel } from '@/lib/moose-events';
import type { Coordinate, MooseEvent } from '@/lib/moose-events';
import { approachingWarning, roadAreaKey, roadsFromTileFeatures, simulationPoint } from '@/lib/risk-roads';
import type { TileFeature } from '@/lib/risk-roads';
import type { Road } from '@/lib/risk-roads';
import { MooseMark } from './Brand';
import { useSmartMap } from './useSmartMap';
import { EventDetails } from './EventDetails';
const EMPTY_DEMO: Sighting[]=[];
function makeDemo(road:Road,now:number):Sighting[] {
  const target=turf.along(road.line,turf.length(road.line)*.6).geometry.coordinates as Coordinate;
  return [0,120,240].map((angle,i)=>{const observer=turf.destination(target,.1,angle).geometry.coordinates as Coordinate;return {id:`demo-${i}`,lat:observer[1],lng:observer[0],created_at:new Date(now).toISOString(),observed_at:new Date(now).toISOString(),bearing_deg:(turf.bearing(observer,target)+360)%360,distance_band:'75_150',moose_heading_deg:null,moose_count:1,status:'active',subject:'moose',source:'photo',trust_score:.9,image_path:null};});
}
export default function MapDashboard({ center = null, reported = false }: { center?: [number, number] | null; reported?: boolean }) {
  const container=useRef<HTMLDivElement>(null), map=useRef<MapRef>(null), areaTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const [mapError,setMapError]=useState(false),[mapReady,setMapReady]=useState(false),[mapBearing,setMapBearing]=useState(0);
  const [areaKey,setAreaKey]=useState<string|null>(null),[showCones,setShowCones]=useState(true),[sheetOpen,setSheetOpen]=useState(true),[selected,setSelected]=useState<string|null>(null);
  const [locationMessage,setLocationMessage]=useState('Use your location to see the roads around you.');
  const [live,setLive]=useState(false),[drive,setDrive]=useState(false),[simulatorOpen,setSimulatorOpen]=useState(false),[chosenRoad,setChosenRoad]=useState('');
  const [simulation,setSimulation]=useState<{road:Road;started:number;reports:Sighting[]}|null>(null);
  const [driver,setDriver]=useState<{position:Coordinate;heading:number|null;speed:number|null}|null>(null);
  const [soundReady,setSoundReady]=useState(false);const audio=useRef<AudioContext|null>(null);const lastAlarm=useRef<{id:string;at:number}|null>(null);
  const queryClient=useQueryClient();const {data,refetch,isFetching}=useSuspenseQuery(reportsOptions());
  const [tileRoads,setTileRoads]=useState<Road[]>([]);const tileTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  function collectTileRoads(){
    if(tileTimer.current)clearTimeout(tileTimer.current);
    tileTimer.current=setTimeout(()=>{const instance=map.current?.getMap();if(!instance||instance.getZoom()<10)return;try{const lines=instance.querySourceFeatures('openmaptiles',{sourceLayer:'transportation'}) as unknown as TileFeature[];const names=instance.querySourceFeatures('openmaptiles',{sourceLayer:'transportation_name'}) as unknown as TileFeature[];const next=roadsFromTileFeatures(lines,names);if(next.length>0)setTileRoads(next);}catch{/* style not ready */}},400);
  }
  const smart=useSmartMap(data.reports,areaKey,simulation?.reports??EMPTY_DEMO,tileRoads);
  const visibleEvents=smart.events;
  const event=visibleEvents.find(e=>e.id===selected || (!!selected && e.reports.some(r=>selected.split(':').includes(r.id))));
  const warning=drive&&driver?approachingWarning(driver.position,driver.heading,smart.risks):null;
  const demoRoads=useMemo(()=>smart.roads.filter(r=>turf.length(r.line)>=.3).slice(0,60),[smart.roads]);
  const overlays=useMemo(()=>eventMapData(visibleEvents,smart.risks),[visibleEvents,smart.risks]);
  const userCone=useMemo(()=>headingCone(driver?.position??[0,0],driver?.heading??null),[driver]);
  function updateArea(){
    if(areaTimer.current)clearTimeout(areaTimer.current);
    areaTimer.current=setTimeout(()=>{const instance=map.current;if(!instance)return;const b=instance.getBounds();if(!b)return;const size=turf.distance([b.getWest(),b.getSouth()],[b.getEast(),b.getNorth()])*1000;setAreaKey(instance.getZoom()<12||size>35000?null:roadAreaKey([b.getSouth(),b.getWest(),b.getNorth(),b.getEast()]));},650);
  }
  useEffect(()=>{if(!container.current)return;const resize=new ResizeObserver(()=>map.current?.resize());resize.observe(container.current);return()=>{resize.disconnect();if(areaTimer.current)clearTimeout(areaTimer.current);if(tileTimer.current)clearTimeout(tileTimer.current);};},[]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const refresh=()=>{clearTimeout(timer);timer=setTimeout(()=>void queryClient.invalidateQueries({queryKey:['reports','active']}),300);};
    const channel=supabase.channel(`map-reports-${crypto.randomUUID()}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'reports',filter:'status=eq.active'},refresh).on('postgres_changes',{event:'UPDATE',schema:'public',table:'reports'},refresh).subscribe(status=>{setLive(status==='SUBSCRIBED');if(status==='SUBSCRIBED')refresh();});
    // Revalidate periodically and on focus too: DELETE notifications cannot be safely filtered.
    const interval=setInterval(refresh,60000);window.addEventListener('focus',refresh);
    return()=>{clearTimeout(timer);clearInterval(interval);window.removeEventListener('focus',refresh);void supabase.removeChannel(channel);};
  },[queryClient]);
  useEffect(()=>{if(center)map.current?.flyTo({center:[center[1],center[0]],zoom:15,duration:900});},[center?.[0],center?.[1],mapReady]);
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
  useEffect(()=>{if(driver&&drive)map.current?.easeTo({center:driver.position,zoom:15,bearing:driver.heading??map.current.getBearing(),pitch:45,duration:900});},[driver,drive,mapReady]);
  useEffect(()=>{
    if(!warning||!soundReady||!audio.current)return;
    if(lastAlarm.current?.id===warning.eventId&&Date.now()-lastAlarm.current.at<30000)return;
    lastAlarm.current={id:warning.eventId,at:Date.now()};const context=audio.current;
    for(let i=0;i<3;i++){const oscillator=context.createOscillator(),gain=context.createGain();oscillator.connect(gain);gain.connect(context.destination);oscillator.frequency.value=740;const at=context.currentTime+i*.3;gain.gain.setValueAtTime(.001,at);gain.gain.exponentialRampToValueAtTime(.12,at+.03);gain.gain.exponentialRampToValueAtTime(.001,at+.2);oscillator.start(at);oscillator.stop(at+.22);}
  },[warning?.eventId,soundReady]);
  useEffect(()=>()=>{void audio.current?.close();},[]);
  function unlockSound(){try{audio.current??=new AudioContext();void audio.current.resume().then(()=>setSoundReady(audio.current?.state==='running'));}catch{setSoundReady(false);}}
  function locate(){if(!navigator.geolocation){setLocationMessage('Location is not supported by this browser.');return;}setLocationMessage('Finding your location…');navigator.geolocation.getCurrentPosition(({coords})=>{const p:Coordinate=[coords.longitude,coords.latitude];setDriver({position:p,heading:coords.heading,speed:coords.speed});map.current?.flyTo({center:p,zoom:14,duration:900});setLocationMessage('Your location is shown on the map.');},()=>setLocationMessage('Location unavailable. Allow location access or explore manually.'),{enableHighAccuracy:true,timeout:10000,maximumAge:60000});}
  function focusEvent(e:MooseEvent){map.current?.flyTo({center:e.position,zoom:15,duration:900});setSelected(e.id);}
  function startSimulation(){const road=demoRoads.find(r=>r.id===(chosenRoad||demoRoads[0]?.id));if(!road)return;unlockSound();setSelected(null);setSimulatorOpen(false);setSimulation({road,started:Date.now(),reports:makeDemo(road,Date.now())});setDrive(true);}
  function stopDrive(){setDrive(false);setSimulation(null);setDriver(null);map.current?.easeTo({bearing:0,pitch:0,duration:500});lastAlarm.current=null;}
  return <main className={`map-layout${drive?' is-driving':''}`}>
    <aside className="map-sidebar"><div className="sidebar-intro"><div className="eyebrow"><span className="status-dot"/> EYES ON THE ROAD</div><h1>Safer roads.<br/>Together.</h1><p>Live observations.<br/>A clearer picture of what’s ahead.</p></div><section className="activity-card"><div className="section-label"><span>Community sightings</span><span className={live?'live-pill':'offline-pill'}><Radio size={12}/>{live?'Live':'Connecting'}</span></div><div className="sighting-total">{data.unavailable?'—':visibleEvents.filter(e=>!e.demo).length}<span>moose events</span></div><div className="card-foot"><Clock3 size={14}/> Estimates expire after 60 minutes</div></section><section className="recent-section"><div className="section-label"><h2>Live estimates</h2><button className="text-button" onClick={()=>void refetch()} aria-label="Refresh sightings">{isFetching?'Updating…':'Refresh'}</button></div>{data.unavailable||smart.error?<div className="empty-sightings"><Info size={28}/><h3>Sightings are unavailable</h3><p>{smart.error??'Refresh to reconnect. Road warnings may be incomplete.'}</p></div>:visibleEvents.length===0?<div className="empty-sightings"><span className="empty-moose"><MooseMark/></span><h3>It’s quiet out here</h3><p>No recent moose events.<br/>No warnings does not mean no wildlife.</p></div>:<div className="report-list">{visibleEvents.slice(0,20).map(e=><button key={e.id} onClick={()=>focusEvent(e)} className="report-item"><TriangleAlert size={22}/><span><strong>{e.demo?'DEMO · ':''}{e.triangulated?`Triangulated from ${e.triangulated} reports`:`${e.reports.length} ${e.reports.length===1?'report':'reports'}`}</strong><small>{Math.floor(e.age)} min ago · {confidenceLabel(e.confidence)} confidence</small></span><ArrowRight size={16}/></button>)}</div>}</section><section className="location-card"><h3>Around your next turn</h3><p role="status">{locationMessage}</p><button onClick={locate}><Crosshair size={16}/>{driver?'Recenter on me':'Enable my location'}<ArrowRight size={15}/></button></section><div className="sidebar-bottom"><ShieldCheck size={16}/><span>Community estimates.<br/>Always watch the road.</span><Link to="/about" aria-label="About Moose Alert"><Info size={18}/></Link></div></aside>
    <section className="map-panel" aria-label="Live moose sightings map"><div ref={container} className="vector-map" data-testid="live-map" data-map-bearing={mapBearing} data-map-ready={mapReady}><Map ref={map} mapLib={mapLibrary} mapStyle={OPEN_MAP_STYLE} initialViewState={{latitude:center?.[0]??59.37,longitude:center?.[1]??18.03,zoom:center?15:14}} maxPitch={65} interactiveLayerIds={['risk-roads']} onMove={e=>setMapBearing(e.viewState.bearing)} onMoveEnd={updateArea} onIdle={collectTileRoads} onLoad={e=>{e.target.scrollZoom.setWheelZoomRate(1/450);e.target.scrollZoom.setZoomRate(1/100);setMapReady(true);setMapError(false);updateArea();}} onError={()=>setMapError(true)} onClick={e=>{const id=e.features?.[0]?.properties?.['eventId'];if(typeof id==='string')setSelected(id);}}>
        <Source id="event-uncertainty" type="geojson" data={overlays.uncertainty}><Layer id="uncertainty-fill" type="fill" paint={{'fill-color':['case',['get','demo'],mapColors.location,mapColors.warning],'fill-opacity':['*',.13,['get','fade']]}}/><Layer id="uncertainty-outline" type="line" paint={{'line-color':mapColors.warning,'line-width':1,'line-opacity':['*',.6,['get','fade']]}}/></Source>
        <Source id="event-cones" type="geojson" data={overlays.cones}><Layer id="cones-fill" type="fill" layout={{visibility:showCones?'visible':'none'}} paint={{'fill-color':mapColors.forest,'fill-opacity':['*',.025,['get','fade']]}}/><Layer id="cones-line" type="line" layout={{visibility:showCones?'visible':'none'}} paint={{'line-color':mapColors.forest,'line-width':1,'line-opacity':['*',.45,['get','fade']],'line-dasharray':[4,5]}}/></Source>
        <Source id="event-movement" type="geojson" data={overlays.movement}><Layer id="movement-line" type="line" paint={{'line-color':mapColors.forest,'line-width':3,'line-opacity':['get','fade']}}/></Source>
        <Source id="risk-segments" type="geojson" data={overlays.traffic}><Layer id="risk-casing" type="line" layout={{'line-cap':'round','line-join':'round','line-sort-key':['get','order']}} paint={{'line-color':mapColors.paper,'line-width':10,'line-opacity':['get','fade']}}/><Layer id="risk-roads" type="line" layout={{'line-cap':'round','line-join':'round','line-sort-key':['get','order']}} paint={{'line-color':['match',['get','risk'],'high',mapColors.high,'medium',mapColors.medium,mapColors.low],'line-width':7,'line-opacity':['get','fade']}}/></Source>
        <Source id="user-heading" type="geojson" data={userCone}><Layer id="user-heading-fill" type="fill" paint={{'fill-color':mapColors.location,'fill-opacity':.2}}/></Source>
        {driver&&<Source id="user-position" type="geojson" data={turf.point(driver.position)}><Layer id="user-position-halo" type="circle" paint={{'circle-color':mapColors.location,'circle-radius':15,'circle-opacity':.18}}/><Layer id="user-position-dot" type="circle" paint={{'circle-color':mapColors.location,'circle-radius':8,'circle-stroke-width':3,'circle-stroke-color':mapColors.paper}}/></Source>}
        {visibleEvents.map(e=><Marker key={e.id} longitude={e.position[0]} latitude={e.position[1]}><button className={`moose-event-icon${e.age<15?' is-fresh':''}`} style={{opacity:Math.max(.08,1-e.age/60)}} aria-label="View moose event" title={`${e.demo?'DEMO · ':''}${e.triangulated?`Triangulated from ${e.triangulated} reports`:`${e.reports.length} reports`} · ${confidenceLabel(e.confidence)} confidence`} onClick={click=>{click.stopPropagation();setSelected(e.id);}}><MooseMark/></button></Marker>)}
        {overlays.arrows.map(arrow=><Marker key={`arrow-${arrow.id}`} longitude={arrow.position[0]} latitude={arrow.position[1]} rotation={arrow.heading} rotationAlignment="map" pitchAlignment="map"><span className="movement-arrow" aria-label="Moose movement direction">↑</span></Marker>)}
        {simulation&&driver&&<Marker longitude={driver.position[0]} latitude={driver.position[1]}><span className="demo-car" aria-label="Demo car">🚙</span></Marker>}
      </Map></div>{mapError&&<p className="map-status" role="status">Some map tiles could not load. Check your connection; road warnings may be incomplete.</p>}
      {!drive&&<><div className="map-top-card"><span className="map-top-icon"><Leaf size={20}/></span><div><strong>A clearer road ahead</strong><span>Live estimates · 80% probability areas</span></div></div><div className="smart-map-actions"><button onClick={()=>{unlockSound();setDriver(null);setDrive(true);}}><Car size={18}/>Drive mode</button><button onClick={()=>{if(simulation)stopDrive();else setSimulatorOpen(!simulatorOpen);}}><Compass size={18}/>{simulation?'End demo':'Simulate drive'}</button><button aria-pressed={showCones} onClick={()=>setShowCones(!showCones)}><Layers size={17}/>{showCones?'Hide observer cones':'Show observer cones'}</button></div></>}
      {simulatorOpen&&!drive&&<section className="simulation-picker" aria-label="Drive simulation"><h2>Choose a demo road</h2><p>A demo car travels at 60 km/h. Three labeled demo observations appear nearby; nothing is saved.</p>{demoRoads.length>0?<><label htmlFor="demo-road">Road to drive</label><select id="demo-road" value={chosenRoad||demoRoads[0]?.id} onChange={e=>setChosenRoad(e.target.value)}>{demoRoads.map(r=><option key={r.id} value={r.id}>{r.name} · {(turf.length(r.line)).toFixed(1)} km</option>)}</select><button className="primary-button" onClick={startSimulation}>Start demo drive</button></>:<p>{smart.roadsLoading?'Loading roads…':'Zoom into an area with roads to start a demo.'}</p>}<button className="text-button" onClick={()=>setSimulatorOpen(false)}>Cancel simulation</button></section>}
      {reported&&!drive&&<div className="report-confirmation" role="status"><ShieldCheck size={20}/><span><strong>Thanks! Drivers nearby are being alerted now</strong><small>Your observation is on the live map.</small></span></div>}
      {!drive&&<><div className="map-controls"><button aria-label="Reset map orientation" onClick={()=>map.current?.easeTo({bearing:0,pitch:0,duration:500})}><Compass size={23} style={{transform:`rotate(${-mapBearing}deg)`}}/><small>N</small></button><div className="zoom-controls"><button aria-label="Zoom in" onClick={()=>map.current?.zoomIn()}><Plus size={22}/></button><button aria-label="Zoom out" onClick={()=>map.current?.zoomOut()}><Minus size={22}/></button></div><button aria-label="Tilt map" onClick={()=>map.current?.easeTo({pitch:(map.current.getPitch()>0?0:45),duration:500})}><Layers size={22}/></button><button aria-label="Find my location" onClick={locate}><Crosshair size={23}/></button></div><div className="smart-legend"><span><i className="risk-high"/>High</span><span><i className="risk-medium"/>Medium</span><span><i className="risk-low"/>Low risk</span><span className="probability-key">Shaded: uncertainty</span></div></>}
      {!drive&&<div className="smart-map-bottom"><section className="warning-sheet" aria-label="Road warnings"><button className="warning-sheet-toggle" aria-expanded={sheetOpen} onClick={()=>setSheetOpen(!sheetOpen)}><TriangleAlert size={19}/><strong>Road warnings</strong><span>{smart.risks.length}</span>{sheetOpen?<ChevronDown size={18}/>:<ChevronUp size={18}/>}</button>{sheetOpen&&<div className="warning-sheet-content"><p className="road-status" role="status">{!areaKey&&!smart.roadsReady?'Zoom in to load road warnings.':smart.roadsLoading?'Checking roads in this area…':smart.roadsError?'Road data unavailable. Warnings may be incomplete.':data.unavailable||smart.error?'Live estimates unavailable. Warnings may be incomplete.':smart.risks.length===0?'No risk stretches identified. Stay alert for wildlife.':'Risk stretches in this map area'}</p>{smart.roadsError&&<button className="text-button" onClick={()=>void smart.refreshRoads()}>Retry road data</button>}{smart.risks.slice(0,30).map(r=><button key={r.id} className={`road-warning risk-${r.risk}`} onClick={()=>{const e=visibleEvents.find(e=>e.id===r.eventId);if(e)focusEvent(e);}}><i/><span>{r.demo?'DEMO · ':''}Moose near {r.name}<small>approx. {Math.round(r.metres/20)*20} m stretch · {Math.floor(r.age)} min ago · {confidenceLabel(r.confidence)} confidence</small></span><ArrowRight size={16}/></button>)}</div>}</section><Link to="/report" className="report-button"><MooseMark/><span>Report moose<small>Only when safely stopped</small></span><Plus size={23}/></Link></div>}
      {event&&!drive&&<EventDetails event={event} onClose={()=>setSelected(null)}/>}
      {drive&&<><div className="drive-toolbar"><div><Car size={24}/><strong>{simulation?'DEMO DRIVE · 60 km/h':'Drive mode'}</strong></div><div className="drive-toolbar-buttons">{simulation&&<button onClick={()=>setDrive(false)}>View demo map</button>}<button onClick={stopDrive}><X size={20}/>Exit drive mode</button></div></div><div className={`drive-banner${warning?' has-warning':''}`} role={warning?'alert':'status'}>{warning?<><TriangleAlert size={80}/><div className="eyebrow">{warning.demo?'DEMO WARNING · NOT LIVE':'WILDLIFE WARNING'}</div><h1>Moose ahead</h1><h2>Near {warning.name}</h2><p>Slow down safely. Watch both sides of the road.</p><strong>{confidenceLabel(warning.confidence)} confidence · within 1.5 km</strong></>:<><ShieldCheck size={58}/><h1>{driver?'Watching the road ahead':'Waiting for your location'}</h1><p>{smart.roadsError||!smart.roadsReady?'Road coverage unavailable. Do not rely on warnings.':data.unavailable||smart.error?'Live observations unavailable. Do not rely on warnings.':driver?.heading===null?'Direction is detected as you move.':'No nearby high or medium risk stretches ahead.'}</p><small>{locationMessage}</small></>}<div className="drive-sound"><Volume2 size={18}/>{soundReady?'Sound enabled':'Sound unavailable'} · Keep your eyes on the road</div></div><div className="drive-disclaimer">{simulation?'SIMULATION ONLY · No live reports created':'Set up while safely stopped. Community estimates can miss wildlife.'}</div></>}
    </section>
  </main>;
}
