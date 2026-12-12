import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import Map, { Marker, type MapRef } from 'react-map-gl/maplibre';
import { Source, Layer } from './MapGeoJSON';
import { mapLibrary, OPEN_MAP_STYLE, mapColors } from './maplibre-config';
import { eventMapData, headingCone } from '@/lib/map-layers';
import { mapStartView } from '@/lib/map-start';
import * as turf from '@turf/turf';
import { ArrowRight, Camera, Car, Rotate3d, ChevronDown, ChevronUp, Clock3, Compass, Crosshair, History, Info, Layers, Minus, Plus, Radio, Route, ShieldCheck, TriangleAlert, Volume2, X } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { listCameras } from '@/lib/camera-api';
import { buildFovConeGeoJson, formatCompassCardinal } from '@/lib/camera-geo';
import { E4_JONKOPING_PERIMETER_GEOJSON } from '@/lib/e4-corridor';
import { reportsOptions } from '@/lib/reports';
import type { Sighting } from '@/lib/reports';
import { confidenceLabel } from '@/lib/moose-events';
import type { Coordinate, MooseEvent } from '@/lib/moose-events';
import { carModel, collection, mooseModel } from '@/lib/model-3d';
import { approachingWarning, roadAreaKey, roadsFromTileFeatures, simulationPoint } from '@/lib/risk-roads';
import type { Road, TileFeature } from '@/lib/risk-roads';
import { dedupeHistoricObservations, historicAreaKey, historicHeatmapData } from '@/lib/historic-observations';
import { buildHistoricRiskRoads, historicRiskMapData } from '@/lib/historic-risk';
import { alongRouteHazards, fetchDrivingRoute, formatRouteDistance, routeHeading } from '@/lib/routing';
import type { Destination, RoutePlan } from '@/lib/routing';
import { MooseMark } from './Brand';
import { useSmartMap } from './useSmartMap';
import { useHistoricObservations } from './useHistoricObservations';
import { EventDetails } from './EventDetails';
import { RoutePlanner } from './RoutePlanner';
import { useRoadCameras } from './useRoadCameras';
import { RoadCameraDetails } from './RoadCameraDetails';

const EMPTY_DEMO: Sighting[] = [];
function makeDemo(road: Road, now: number): Sighting[] {
  // Put the demo moose at most 1 km ahead so the warning arrives within about a minute at 60 km/h.
  const target = turf.along(road.line, Math.min(turf.length(road.line) * .6, 1)).geometry.coordinates as Coordinate;
  return [0, 120, 240].map((angle, index) => {
    const observer = turf.destination(target, .1, angle).geometry.coordinates as Coordinate;
    return { id: `demo-${index}`, lat: observer[1], lng: observer[0], created_at: new Date(now).toISOString(), observed_at: new Date(now).toISOString(), bearing_deg: (turf.bearing(observer, target) + 360) % 360, distance_band: '75_150', moose_heading_deg: null, moose_count: 1, status: 'active', subject: 'moose', source: 'photo', trust_score: .9, image_path: null };
  });
}

export default function MapDashboard({ center = null, reported = false }: { center?: [number, number] | null; reported?: boolean }) {
  const container = useRef<HTMLDivElement>(null), map = useRef<MapRef>(null), areaTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mapError, setMapError] = useState(false), [mapReady, setMapReady] = useState(false), [mapBearing, setMapBearing] = useState(0);
  const [mapView, setMapView] = useState(() => mapStartView(center));
  const [areaKey, setAreaKey] = useState<string | null>(null), [historyAreaKey, setHistoryAreaKey] = useState<string | null>(null);
  const [showCones, setShowCones] = useState(false), [driveMenuOpen, setDriveMenuOpen] = useState(false), [layersOpen, setLayersOpen] = useState(false), [showCameras, setShowCameras] = useState(true), [showPerimeter, setShowPerimeter] = useState(true), [showHistory, setShowHistory] = useState(false), [showRoadCameras, setShowRoadCameras] = useState(false), [sheetOpen, setSheetOpen] = useState(true), [selected, setSelected] = useState<string | null>(null);
  const [selectedRoadCamera, setSelectedRoadCamera] = useState<string | null>(null);
  const [mapBounds, setMapBounds] = useState<[number, number, number, number] | null>(null);
  const [locationMessage, setLocationMessage] = useState(center ? 'Explore around this location or recenter on yourself.' : 'Finding your location…');
  const [live, setLive] = useState(false), [drive, setDrive] = useState(false), [simulatorOpen, setSimulatorOpen] = useState(false), [chosenRoad, setChosenRoad] = useState('');
  const [simulation, setSimulation] = useState<{ road: Road; started: number; reports: Sighting[]; followsRoute: boolean } | null>(null);
  const [driver, setDriver] = useState<{ position: Coordinate; heading: number | null; speed: number | null } | null>(null);
  const [soundReady, setSoundReady] = useState(false);
  const audio = useRef<AudioContext | null>(null), lastAlarm = useRef<{ id: string; at: number } | null>(null);
  const queryClient = useQueryClient();
  const { data, refetch, isFetching } = useSuspenseQuery(reportsOptions());
  const camerasQuery = useQuery({ queryKey: ['registered-cameras'], queryFn: () => listCameras(), staleTime: 30_000 });
  const registeredCameras = camerasQuery.data?.cameras ?? [];
  const [tileRoads, setTileRoads] = useState<Road[]>([]);
  const tileTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [destination, setDestination] = useState<Destination | null>(null), [routeStart, setRouteStart] = useState<Coordinate | null>(null), [routePlan, setRoutePlan] = useState<RoutePlan | null>(null);
  const [routeLoading, setRouteLoading] = useState(false), [routeError, setRouteError] = useState<string | null>(null), [choosingStart, setChoosingStart] = useState(false);
  const [historyTooltip, setHistoryTooltip] = useState<{ x: number; y: number; name: string; reason: string; multiplier: number } | null>(null);

  function collectTileRoads() {
    if (tileTimer.current) clearTimeout(tileTimer.current);
    tileTimer.current = setTimeout(() => {
      const instance = map.current?.getMap();
      if (!instance || instance.getZoom() < 10) return;
      try {
        const lines = instance.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation' }) as unknown as TileFeature[];
        const names = instance.querySourceFeatures('openmaptiles', { sourceLayer: 'transportation_name' }) as unknown as TileFeature[];
        const next = roadsFromTileFeatures(lines, names);
        if (next.length > 0) setTileRoads(next);
      } catch { /* style not ready */ }
    }, 400);
  }

  const smart = useSmartMap(data.reports, areaKey, simulation?.reports ?? EMPTY_DEMO, tileRoads);
  const roadCamerasQuery = useRoadCameras(showRoadCameras);
  const visibleEvents = smart.events;
  const event = visibleEvents.find(item => item.id === selected || (!!selected && item.reports.some(report => selected.split(':').includes(report.id))));
  // turf.bbox returns west,south,east,north; the observation API uses south,west,north,east.
  const routeHistoryBoundsKey = useMemo(() => {
    if (!routePlan) return null;
    const [west, south, east, north] = turf.bbox(routePlan.line);
    return historicAreaKey([south, west, north, east], 9);
  }, [routePlan]);
  const visibleHistory = useHistoricObservations(historyAreaKey, showHistory);
  const routeHistory = useHistoricObservations(routeHistoryBoundsKey, !!routePlan);
  const historicalObservations = useMemo(() => dedupeHistoricObservations([...visibleHistory.observations, ...routeHistory.observations]), [visibleHistory.observations, routeHistory.observations]);
  const historyCalculationTime = Math.floor(smart.now / 60000) * 60000;
  const historicRisks = useMemo(() => buildHistoricRiskRoads(historicalObservations, smart.roads, historyCalculationTime), [historicalObservations, smart.roads, historyCalculationTime]);
  const historyHeatmap = useMemo(() => historicHeatmapData(historicalObservations), [historicalObservations]);
  const historyLines = useMemo(() => historicRiskMapData(historicRisks), [historicRisks]);
  const routeGuidanceHeading = routePlan && driver ? routeHeading(routePlan.line, driver.position) : null;
  const [mapPitch, setMapPitch] = useState(0); const simPoint = useRef<{ position: Coordinate; heading: number } | null>(null);
  const mooseModels = useMemo(() => collection(visibleEvents.flatMap(item => mooseModel(item.id, item.position, item.heading ?? 0))), [visibleEvents]);
  const warning = drive && driver ? approachingWarning(driver.position, routeGuidanceHeading ?? driver.heading, smart.risks) : null;
  const demoRoads = useMemo(() => smart.roads.map(road => ({ road, km: turf.length(road.line) })).filter(item => item.km >= .3).sort((a, b) => b.km - a.km).slice(0, 60).map(item => item.road), [smart.roads]);
  const overlays = useMemo(() => eventMapData(visibleEvents, smart.risks), [visibleEvents, smart.risks]);
  const userCone = useMemo(() => headingCone(driver?.position ?? [0, 0], driver?.heading ?? null), [driver]);
  const routeHazards = useMemo(() => routePlan ? alongRouteHazards(routePlan.line, smart.risks, historicRisks) : [], [routePlan, smart.risks, historicRisks]);
  const cameraConesGeoJson = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: registeredCameras.map(cam => ({
      type: 'Feature' as const,
      id: cam.id,
      properties: { id: cam.id, label: cam.label },
      geometry: cam.fov_polygon ?? buildFovConeGeoJson(cam.lat, cam.lng, cam.heading_deg, cam.fov_deg, cam.range_m),
    })),
  }), [registeredCameras]);
  const historyLoading = visibleHistory.isFetching || routeHistory.isFetching;
  const historyError = (showHistory && visibleHistory.isError) || (!!routePlan && routeHistory.isError);
  const visibleRoadCameras = useMemo(() => {
    if (!showRoadCameras || !mapBounds) return [];
    const [south, west, north, east] = mapBounds;
    return roadCamerasQuery.cameras.filter(camera => camera.lat >= south && camera.lat <= north && camera.lng >= west && camera.lng <= east).slice(0, 250);
  }, [showRoadCameras, mapBounds, roadCamerasQuery.cameras]);
  const roadCamera = visibleRoadCameras.find(camera => camera.id === selectedRoadCamera) ?? roadCamerasQuery.cameras.find(camera => camera.id === selectedRoadCamera) ?? null;

  function updateArea() {
    if (areaTimer.current) clearTimeout(areaTimer.current);
    areaTimer.current = setTimeout(() => {
      const instance = map.current;
      if (!instance) return;
      const bounds = instance.getBounds();
      if (!bounds) return;
      const southWestNorthEast: [number, number, number, number] = [bounds.getSouth(), bounds.getWest(), bounds.getNorth(), bounds.getEast()];
      setMapBounds(southWestNorthEast);
      const size = turf.distance([bounds.getWest(), bounds.getSouth()], [bounds.getEast(), bounds.getNorth()]) * 1000;
      setAreaKey(instance.getZoom() < 12 || size > 35000 ? null : roadAreaKey(southWestNorthEast));
      setHistoryAreaKey(historicAreaKey(southWestNorthEast, instance.getZoom()));
    }, 650);
  }

  useEffect(() => {
    if (!container.current) return;
    const resize = new ResizeObserver(() => map.current?.resize());
    resize.observe(container.current);
    return () => { resize.disconnect(); if (areaTimer.current) clearTimeout(areaTimer.current); if (tileTimer.current) clearTimeout(tileTimer.current); };
  }, []);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['reports', 'active'] }), 300); };
    const channel = supabase.channel(`map-reports-${crypto.randomUUID()}`).on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reports', filter: 'status=eq.active' }, refresh).on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reports' }, refresh).subscribe(status => { setLive(status === 'SUBSCRIBED'); if (status === 'SUBSCRIBED') refresh(); });
    const interval = setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    return () => { clearTimeout(timer); clearInterval(interval); window.removeEventListener('focus', refresh); void supabase.removeChannel(channel); };
  }, [queryClient]);
  useEffect(() => { if (center) map.current?.flyTo({ center: [center[1], center[0]], zoom: 15, duration: 900 }); }, [center?.[0], center?.[1], mapReady]);
  useEffect(() => {
    if (!mapReady || center) return;
    if (!navigator.geolocation) { setLocationMessage('Location is not supported by this browser. Explore the map manually.'); return; }
    let active = true;
    setLocationMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (!active) return;
      const position: Coordinate = [coords.longitude, coords.latitude];
      const view = mapStartView(null, position);
      setDriver({ position, heading: coords.heading, speed: coords.speed });
      map.current?.flyTo({ center: [view.longitude, view.latitude], zoom: view.zoom, duration: 900 });
      setLocationMessage('Your location is shown on the map.');
    }, () => {
      if (active) setLocationMessage('Location unavailable. Allow location access or explore manually.');
    }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
    return () => { active = false; };
  }, [mapReady, center?.[0], center?.[1]]);
  useEffect(() => {
    if (!destination || !routeStart) { setRouteLoading(false); return; }
    const controller = new AbortController();
    setRouteLoading(true); setRouteError(null);
    fetchDrivingRoute(routeStart, destination, controller.signal)
      .then(plan => { setRoutePlan(plan); setRouteLoading(false); setSheetOpen(false); })
      .catch((reason: unknown) => {
        if (reason instanceof DOMException && reason.name === 'AbortError') return;
        setRoutePlan(null); setRouteLoading(false); setRouteError('Routing unavailable');
      });
    return () => controller.abort();
  }, [destination, routeStart]);
  useEffect(() => {
    if (!routePlan || !mapReady) return;
    const [west, south, east, north] = turf.bbox(routePlan.line);
    map.current?.fitBounds([[west, south], [east, north]], { padding: { top: 150, bottom: 270, left: 70, right: 70 }, maxZoom: 14, duration: 900 });
  }, [routePlan?.id, mapReady]);
  useEffect(() => {
    if (!drive || simulation) return;
    if (!navigator.geolocation) { setLocationMessage('Drive mode needs location access.'); return; }
    setLocationMessage('Finding your location for drive mode…');
    let previous: { p: Coordinate; time: number } | null = null;
    const id = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
      const position: Coordinate = [coords.longitude, coords.latitude];
      let heading = coords.heading;
      if (heading === null && previous && turf.distance(previous.p, position) > .015) heading = (turf.bearing(previous.p, position) + 360) % 360;
      setDriver({ position, heading, speed: coords.speed }); previous = { p: position, time: timestamp };
      setLocationMessage(routePlan ? `Following your route to ${routePlan.destinationName}.` : heading === null ? 'Following your location. Direction will be detected when you move.' : 'Following your position and direction of travel.');
    }, () => setLocationMessage('Location unavailable. Drive warnings need location access; do not rely on this view.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 3000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [drive, simulation, routePlan]);
  useEffect(() => {
    if (!simulation) return;
    // Smooth demo drive: move the camera and the 3D car every animation frame (no React render),
    // and update React state (warnings, panels) only a few times per second.
    let frame = 0, lastState = -1000, smooth: number | null = null;
    const tick = (time: number) => {
      const point = simulationPoint(simulation.road, (Date.now() - simulation.started) / 1000);
      smooth = smooth === null ? point.heading : (smooth + ((((point.heading - smooth) + 540) % 360) - 180) * .12 + 360) % 360;
      simPoint.current = { position: point.position, heading: smooth };
      const instance = map.current?.getMap();
      if (instance) {
        // Keep the car in the lower part of the screen so more road ahead is visible.
        instance.jumpTo({ center: point.position, bearing: smooth, pitch: 60, zoom: 16.3, padding: { top: Math.round(instance.getContainer().clientHeight * .35), bottom: 0, left: 0, right: 0 } });
        const source = instance.getSource('car-3d') as { setData?: (data: unknown) => void } | undefined;
        source?.setData?.(collection(carModel(point.position, smooth)));
      }
      if (time - lastState > 250 || point.done) { lastState = time; setDriver({ position: point.position, heading: point.heading, speed: 60 / 3.6 }); }
      if (point.done) { simPoint.current = null; setSimulation(null); setDrive(false); setLocationMessage('Demo drive finished. No live reports were created.'); return; }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); simPoint.current = null; map.current?.getMap().setPadding({ top: 0, bottom: 0, left: 0, right: 0 }); };
  }, [simulation]);
  useEffect(() => {
    if (driver && drive && !simulation) map.current?.easeTo({ center: driver.position, zoom: 16, bearing: routeGuidanceHeading ?? driver.heading ?? map.current.getBearing(), pitch: 60, duration: 900 });
  }, [driver, drive, mapReady, routeGuidanceHeading, simulation]);
  useEffect(() => {
    if (!warning || !soundReady || !audio.current) return;
    if (lastAlarm.current?.id === warning.eventId && Date.now() - lastAlarm.current.at < 30000) return;
    lastAlarm.current = { id: warning.eventId, at: Date.now() };
    const context = audio.current;
    for (let index = 0; index < 3; index++) {
      const oscillator = context.createOscillator(), gain = context.createGain();
      oscillator.connect(gain); gain.connect(context.destination); oscillator.frequency.value = 740;
      const at = context.currentTime + index * .3;
      gain.gain.setValueAtTime(.001, at); gain.gain.exponentialRampToValueAtTime(.12, at + .03); gain.gain.exponentialRampToValueAtTime(.001, at + .2);
      oscillator.start(at); oscillator.stop(at + .22);
    }
  }, [warning?.eventId, soundReady]);
  useEffect(() => () => { void audio.current?.close(); }, []);

  function unlockSound() {
    try { audio.current ??= new AudioContext(); void audio.current.resume().then(() => setSoundReady(audio.current?.state === 'running')); } catch { setSoundReady(false); }
  }
  function locate() {
    if (!navigator.geolocation) { setLocationMessage('Location is not supported by this browser.'); return; }
    setLocationMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const position: Coordinate = [coords.longitude, coords.latitude];
      setDriver({ position, heading: coords.heading, speed: coords.speed });
      if (destination && !routeStart) setRouteStart(position);
      map.current?.flyTo({ center: position, zoom: 14, duration: 900 });
      setLocationMessage('Your location is shown on the map.');
    }, () => setLocationMessage('Location unavailable. Allow location access or explore manually.'), { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  function focusEvent(item: MooseEvent) { map.current?.flyTo({ center: item.position, zoom: 15, duration: 900 }); setSelected(item.id); setSelectedRoadCamera(null); }
  function selectDestination(next: Destination) {
    setDestination(next); setRoutePlan(null); setRouteError(null);
    if (!routeStart && driver) setRouteStart(driver.position);
  }
  function startSimulation() {
    const routeRoad: Road | null = routePlan ? { id: 'chosen-route', name: `Route to ${routePlan.destinationName}`, line: routePlan.line } : null;
    const road = routeRoad ?? demoRoads.find(item => item.id === (chosenRoad || demoRoads[0]?.id));
    if (!road) return;
    unlockSound(); setSelected(null); setSimulatorOpen(false);
    setSimulation({ road, started: Date.now(), reports: makeDemo(road, Date.now()), followsRoute: !!routeRoad }); setDrive(true);
  }
  function stopDrive() { setDrive(false); setSimulation(null); setDriver(null); map.current?.easeTo({ bearing: 0, pitch: 0, duration: 500 }); lastAlarm.current = null; }
  function clearRoute() { setDestination(null); setRouteStart(null); setRoutePlan(null); setRouteError(null); setRouteLoading(false); setChoosingStart(false); }

  const carPose = simPoint.current ?? (drive && driver ? { position: driver.position, heading: routeGuidanceHeading ?? driver.heading ?? 0 } : null);
  const carData = drive && carPose ? collection(carModel(carPose.position, carPose.heading)) : null;
  return <main className={`map-layout${drive ? ' is-driving' : ''}`}>
    <aside className="map-sidebar"><div className="sidebar-intro"><div className="eyebrow"><span className="status-dot" /> EYES ON THE ROAD</div><h1>Safer roads.<br />Together.</h1><p>Live observations.<br />A clearer picture of what’s ahead.</p></div><section className="activity-card"><div className="section-label"><span>Community sightings</span><span className={live ? 'live-pill' : 'offline-pill'}><Radio size={12} />{live ? 'Live' : 'Connecting'}</span></div><div className="sighting-total">{data.unavailable ? '—' : visibleEvents.filter(item => !item.demo).length}<span>moose events</span></div><div className="card-foot"><Clock3 size={14} /> Estimates expire after 60 minutes</div></section><section className="recent-section"><div className="section-label"><h2>Live estimates</h2><button className="text-button" onClick={() => void refetch()} aria-label="Refresh sightings">{isFetching ? 'Updating…' : 'Refresh'}</button></div>{data.unavailable || smart.error ? <div className="empty-sightings"><Info size={28} /><h3>Sightings are unavailable</h3><p>{smart.error ?? 'Refresh to reconnect. Road warnings may be incomplete.'}</p></div> : visibleEvents.length === 0 ? <div className="empty-sightings"><span className="empty-moose"><MooseMark /></span><h3>It’s quiet out here</h3><p>No recent moose events.<br />No warnings does not mean no wildlife.</p></div> : <div className="report-list">{visibleEvents.slice(0, 20).map(item => <button key={item.id} onClick={() => focusEvent(item)} className="report-item"><TriangleAlert size={22} /><span><strong>{item.demo ? 'DEMO · ' : ''}{item.triangulated ? `Triangulated from ${item.triangulated} reports` : `${item.reports.length} ${item.reports.length === 1 ? 'report' : 'reports'}`}</strong><small>{Math.floor(item.age)} min ago · {confidenceLabel(item.confidence)} confidence</small></span><ArrowRight size={16} /></button>)}</div>}</section><section className="location-card"><h3>Around your next turn</h3><p role="status">{locationMessage}</p><button onClick={locate}><Crosshair size={16} />{driver ? 'Recenter on me' : 'Enable my location'}<ArrowRight size={15} /></button></section><div className="sidebar-bottom"><ShieldCheck size={16} /><span>Community estimates.<br />Always watch the road.</span><Link to="/about" aria-label="About MooseWall"><Info size={18} /></Link></div></aside>
    <section className={`map-panel${routePlan ? ' has-route' : ''}`} aria-label="Live moose sightings map">
      <div ref={container} className="vector-map" data-testid="live-map" data-map-bearing={mapBearing} data-map-ready={mapReady} data-map-latitude={mapView.latitude} data-map-longitude={mapView.longitude} data-map-zoom={mapView.zoom} data-history-enabled={showHistory} data-historic-risk-count={historicRisks.length} data-route-active={!!routePlan} data-road-camera-count={visibleRoadCameras.length}>
        <Map ref={map} mapLib={mapLibrary} mapStyle={OPEN_MAP_STYLE} initialViewState={mapStartView(center)} maxPitch={65} interactiveLayerIds={showHistory ? ['risk-roads', 'historic-risk-lines'] : ['risk-roads']} onMove={event => { setMapBearing(event.viewState.bearing); setMapPitch(event.viewState.pitch); setMapView({ latitude: event.viewState.latitude, longitude: event.viewState.longitude, zoom: event.viewState.zoom }); }} onMoveEnd={updateArea} onIdle={collectTileRoads} onLoad={event => { event.target.scrollZoom.setWheelZoomRate(1 / 450); event.target.scrollZoom.setZoomRate(1 / 100); setMapReady(true); setMapError(false); updateArea(); }} onError={() => setMapError(true)} onMouseMove={event => { const feature = event.features?.find(item => item.layer.id === 'historic-risk-lines'); if (!feature) { setHistoryTooltip(null); return; } setHistoryTooltip({ x: event.point.x, y: event.point.y, name: String(feature.properties?.['name'] ?? 'road'), reason: String(feature.properties?.['reason'] ?? ''), multiplier: Number(feature.properties?.['multiplier'] ?? 1) }); }} onMouseLeave={() => setHistoryTooltip(null)} onClick={event => {
          if (choosingStart) { setRouteStart([event.lngLat.lng, event.lngLat.lat]); setChoosingStart(false); setRoutePlan(null); setRouteError(null); return; }
          const historic = event.features?.find(item => item.layer.id === 'historic-risk-lines');
          if (historic) { setHistoryTooltip({ x: event.point.x, y: event.point.y, name: String(historic.properties?.['name'] ?? 'road'), reason: String(historic.properties?.['reason'] ?? ''), multiplier: Number(historic.properties?.['multiplier'] ?? 1) }); return; }
          const id = event.features?.[0]?.properties?.['eventId']; if (typeof id === 'string') setSelected(id);
        }}>
          {showPerimeter && <Source id="e4-road-perimeter" type="geojson" data={E4_JONKOPING_PERIMETER_GEOJSON}><Layer id="e4-perimeter-fill" type="fill" paint={{ 'fill-color': '#10b981', 'fill-opacity': .08 }} /><Layer id="e4-perimeter-casing" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': mapColors.paper, 'line-width': 5, 'line-opacity': .65 }} /><Layer id="e4-perimeter-line" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': '#10b981', 'line-width': 2.5, 'line-dasharray': [4, 2], 'line-opacity': .95 }} /></Source>}
          {showCameras && <Source id="registered-cameras-fov" type="geojson" data={cameraConesGeoJson}><Layer id="registered-cameras-fill" type="fill" paint={{ 'fill-color': '#0ea5e9', 'fill-opacity': .18 }} /><Layer id="registered-cameras-line" type="line" paint={{ 'line-color': '#0284c7', 'line-width': 1.5, 'line-dasharray': [3, 2], 'line-opacity': .75 }} /></Source>}
          {showHistory && <Source id="historic-observations" type="geojson" data={historyHeatmap}><Layer id="historic-heatmap" type="heatmap" paint={{ 'heatmap-weight': 1, 'heatmap-intensity': .8, 'heatmap-radius': 28, 'heatmap-opacity': .68, 'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,0,0,0)', .2, mapColors.historyBlue, .45, mapColors.historyIndigo, .7, mapColors.historyPurple, 1, mapColors.historyBright] }} /></Source>}
          {routePlan && <Source id="driving-route" type="geojson" data={routePlan.line}><Layer id="driving-route-casing" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': mapColors.paper, 'line-width': 11, 'line-opacity': .75 }} /><Layer id="driving-route-line" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': mapColors.location, 'line-width': 7, 'line-opacity': .95 }} /></Source>}
          {showHistory && <Source id="historic-risk-roads" type="geojson" data={historyLines}><Layer id="historic-risk-lines" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round' }} paint={{ 'line-color': mapColors.historyBright, 'line-width': 8, 'line-dasharray': [2, 2], 'line-opacity': .9 }} /><Layer id="historic-risk-labels" type="symbol" layout={{ 'symbol-placement': 'line', 'text-field': 'Historical moose area', 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'symbol-spacing': 300 }} paint={{ 'text-color': mapColors.historyLabel, 'text-halo-color': mapColors.paper, 'text-halo-width': 1.5 }} /></Source>}
          <Source id="event-uncertainty" type="geojson" data={overlays.uncertainty}><Layer id="uncertainty-fill" type="fill" paint={{ 'fill-color': ['case', ['get', 'demo'], mapColors.location, mapColors.warning], 'fill-opacity': ['*', .13, ['get', 'fade']] }} /><Layer id="uncertainty-outline" type="line" paint={{ 'line-color': mapColors.warning, 'line-width': 1, 'line-opacity': ['*', .6, ['get', 'fade']] }} /></Source>
          <Source id="event-cones" type="geojson" data={overlays.cones}><Layer id="cones-fill" type="fill" filter={showCones ? ['has', 'eventId'] : ['==', ['get', 'eventId'], event?.id ?? '']} paint={{ 'fill-color': mapColors.forest, 'fill-opacity': ['*', .025, ['get', 'fade']] }} /><Layer id="cones-line" type="line" filter={showCones ? ['has', 'eventId'] : ['==', ['get', 'eventId'], event?.id ?? '']} paint={{ 'line-color': mapColors.forest, 'line-width': 1, 'line-opacity': ['*', .45, ['get', 'fade']], 'line-dasharray': [4, 5] }} /></Source>
          <Source id="event-movement" type="geojson" data={overlays.movement}><Layer id="movement-line" type="line" paint={{ 'line-color': mapColors.forest, 'line-width': 3, 'line-opacity': ['get', 'fade'] }} /></Source>
          <Source id="risk-segments" type="geojson" data={overlays.traffic}><Layer id="risk-casing" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'order'] }} paint={{ 'line-color': mapColors.paper, 'line-width': 10, 'line-opacity': ['get', 'fade'] }} /><Layer id="risk-roads" type="line" layout={{ 'line-cap': 'round', 'line-join': 'round', 'line-sort-key': ['get', 'order'] }} paint={{ 'line-color': ['match', ['get', 'risk'], 'high', mapColors.high, 'medium', mapColors.medium, mapColors.low], 'line-width': 7, 'line-opacity': ['get', 'fade'] }} /></Source>
          <Source id="moose-3d" type="geojson" data={mooseModels}><Layer id="moose-3d" type="fill-extrusion" paint={{ 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 1 }} /></Source>
          {carData && <Source id="car-3d" type="geojson" data={carData}><Layer id="car-3d" type="fill-extrusion" paint={{ 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-opacity': 1 }} /></Source>}
          <Source id="user-heading" type="geojson" data={userCone}><Layer id="user-heading-fill" type="fill" paint={{ 'fill-color': mapColors.location, 'fill-opacity': .2 }} /></Source>
          {driver && !drive && <Source id="user-position" type="geojson" data={turf.point(driver.position)}><Layer id="user-position-halo" type="circle" paint={{ 'circle-color': mapColors.location, 'circle-radius': 15, 'circle-opacity': .18 }} /><Layer id="user-position-dot" type="circle" paint={{ 'circle-color': mapColors.location, 'circle-radius': 8, 'circle-stroke-width': 3, 'circle-stroke-color': mapColors.paper }} /></Source>}
          {showCameras && registeredCameras.map(cam => <Marker key={`cam-${cam.id}`} longitude={cam.lng} latitude={cam.lat}><span className="registered-camera-dot" title={`${cam.label} (${cam.id}) · ${Math.round(cam.heading_deg)}° ${formatCompassCardinal(cam.heading_deg)} · ${cam.fov_deg}° FOV · ${cam.range_m} m`} style={{ width: 14, height: 14, borderRadius: 9999, background: '#0ea5e9', border: '2px solid #ffffff', boxShadow: '0 1px 4px rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ width: 4, height: 4, borderRadius: 9999, background: '#082f49' }} /></span></Marker>)}
          {visibleRoadCameras.map(camera => <Marker key={camera.id} longitude={camera.lng} latitude={camera.lat}><button className={`road-camera-marker${camera.active ? '' : ' is-inactive'}`} aria-label={`Road camera ${camera.name}`} onClick={click => { click.stopPropagation(); setSelectedRoadCamera(camera.id); setSelected(null); }}><Camera size={16} /></button></Marker>)}
          {visibleEvents.map(item => <Marker key={item.id} longitude={item.position[0]} latitude={item.position[1]}><button className={`moose-event-icon${item.age < 15 ? ' is-fresh' : ''}${mapPitch > 20 ? ' is-3d' : ''}`} style={{ opacity: Math.max(.08, 1 - item.age / 60) }} aria-label="View moose event" title={`${item.demo ? 'DEMO · ' : ''}${item.triangulated ? `Triangulated from ${item.triangulated} reports` : `${item.reports.length} reports`} · ${confidenceLabel(item.confidence)} confidence`} onClick={click => { click.stopPropagation(); setSelected(item.id); setSelectedRoadCamera(null); }}><MooseMark /></button></Marker>)}
          {overlays.arrows.map(arrow => <Marker key={`arrow-${arrow.id}`} longitude={arrow.position[0]} latitude={arrow.position[1]} rotation={arrow.heading} rotationAlignment="map" pitchAlignment="map"><span className="movement-arrow" aria-label="Moose movement direction">↑</span></Marker>)}
        </Map>
      </div>
      {mapError && <p className="map-status" role="status">Some map tiles could not load. Check your connection; road warnings may be incomplete.</p>}
      {!drive && <>
        <RoutePlanner position={driver?.position ?? null} route={routePlan} routeStart={routeStart} destinationName={destination?.name ?? ''} loading={routeLoading} error={routeError} choosingStart={choosingStart} onDestination={selectDestination} onChooseStart={() => setChoosingStart(!choosingStart)} onUseLocation={locate} onClear={clearRoute} />
        <div className="smart-map-actions"><button aria-expanded={driveMenuOpen} onClick={() => { if (simulation) { stopDrive(); return; } setDriveMenuOpen(!driveMenuOpen); setSimulatorOpen(false); setLayersOpen(false); }}><Car size={18} />{simulation ? 'End demo' : 'Drive mode'}</button><button aria-pressed={showCameras || showRoadCameras} onClick={() => { const next = !(showCameras || showRoadCameras); setShowCameras(next); setShowRoadCameras(next); setSelectedRoadCamera(null); }}><Camera size={17} />Cameras</button><button aria-pressed={showHistory} onClick={() => { setShowHistory(!showHistory); setHistoryTooltip(null); }}><History size={17} />Risk history</button></div>
        {driveMenuOpen && !drive && <section className="map-menu drive-menu" aria-label="Drive mode"><button onClick={() => { setDriveMenuOpen(false); unlockSound(); setDriver(null); setDrive(true); }}><Car size={18} /><span><strong>Drive</strong><small>Warnings from your live location</small></span></button><button onClick={() => { setDriveMenuOpen(false); setSimulatorOpen(true); }}><Compass size={18} /><span><strong>Demo drive</strong><small>A simulated car at 60 km/h</small></span></button></section>}
        {layersOpen && <section className="map-menu layers-menu" aria-label="Map layers"><h2>Map layers</h2><label><input type="checkbox" checked={showCones} onChange={e => setShowCones(e.target.checked)} />Observer cones for all sightings</label><label><input type="checkbox" checked={showPerimeter} onChange={e => setShowPerimeter(e.target.checked)} />Road perimeter</label><label><input type="checkbox" checked={showCameras || showRoadCameras} onChange={e => { setShowCameras(e.target.checked); setShowRoadCameras(e.target.checked); setSelectedRoadCamera(null); }} />Cameras and coverage</label><label><input type="checkbox" checked={showHistory} onChange={e => { setShowHistory(e.target.checked); setHistoryTooltip(null); }} />Risk history</label></section>}
      </>}
      {simulatorOpen && !drive && <section className="simulation-picker" aria-label="Drive simulation"><h2>{routePlan ? 'Drive your route' : 'Choose a demo road'}</h2><p>A demo car travels at 60 km/h. Three labeled demo observations appear nearby; nothing is saved.</p>{routePlan ? <><p className="simulation-route">Route to {routePlan.destinationName} · {(routePlan.distanceMetres / 1000).toFixed(1)} km</p><button className="primary-button" onClick={startSimulation}>Start route demo</button></> : demoRoads.length > 0 ? <><label htmlFor="demo-road">Road to drive</label><select id="demo-road" value={chosenRoad || demoRoads[0]?.id} onChange={event => setChosenRoad(event.target.value)}>{demoRoads.map(road => <option key={road.id} value={road.id}>{road.name} · {(turf.length(road.line)).toFixed(1)} km</option>)}</select><button className="primary-button" onClick={startSimulation}>Start demo drive</button></> : <p>{smart.roadsLoading ? 'Loading roads…' : 'Zoom into an area with roads to start a demo.'}</p>}<button className="text-button" onClick={() => setSimulatorOpen(false)}>Cancel simulation</button></section>}
      {reported && !drive && <div className="report-confirmation" role="status"><ShieldCheck size={20} /><span><strong>Thanks! Drivers nearby are being alerted now</strong><small>Your observation is on the live map.</small></span></div>}
      {!drive && <><div className="map-controls"><button aria-label="Reset map orientation" onClick={() => map.current?.easeTo({ bearing: 0, pitch: 0, duration: 500 })}><Compass size={23} style={{ transform: `rotate(${-mapBearing}deg)` }} /><small>N</small></button><div className="zoom-controls"><button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}><Plus size={22} /></button><button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}><Minus size={22} /></button></div><button aria-label="Tilt map" onClick={() => map.current?.easeTo({ pitch: (map.current.getPitch() > 0 ? 0 : 45), duration: 500 })}><Rotate3d size={22} /></button><button aria-label="Map layers" aria-expanded={layersOpen} onClick={() => { setLayersOpen(!layersOpen); setDriveMenuOpen(false); }}><Layers size={22} /></button><button aria-label="Find my location" onClick={locate}><Crosshair size={23} /></button></div><div className="smart-legend"><span><i className="risk-high" />High</span><span><i className="risk-medium" />Medium</span><span><i className="risk-low" />Low risk</span>{(showCameras || showRoadCameras) && <span><i className="camera-coverage-key" />Camera coverage</span>}{showPerimeter && <span><i className="road-perimeter-key" />Road perimeter</span>}<span className="probability-key">Shaded: uncertainty</span>{showHistory && <><span><i className="history-key" />History</span><span className="history-attribution">Historical data: iNaturalist, GBIF</span></>}{showRoadCameras && <span className="road-camera-legend"><Camera size={12} />{roadCamerasQuery.aiJob?.status === 'paused' ? 'AI checks paused' : roadCamerasQuery.aiJob?.status === 'rate_limited' ? 'AI checks waiting for rate limit' : roadCamerasQuery.isFetching ? 'Cameras loading…' : roadCamerasQuery.isError ? 'Cameras unavailable' : `${visibleRoadCameras.length} road cameras`}</span>}</div></>}
      {showHistory && !drive && <div className="history-status" role="status">{!historyAreaKey && !routePlan ? 'Zoom to level 9 or closer for risk history.' : historyLoading ? 'Loading historical observations…' : historyError ? 'Historical data unavailable. Live warnings are unaffected.' : `${historicalObservations.length} historical observations · not live sightings`}</div>}
      {historyTooltip && showHistory && !drive && <div className="history-tooltip" role="tooltip" style={{ left: historyTooltip.x, top: historyTooltip.y }}><strong>Historical moose area</strong><span>{historyTooltip.name} · risk ×{historyTooltip.multiplier.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}</span><small>{historyTooltip.reason}</small></div>}
      {!drive && <div className="smart-map-bottom">
        {routePlan && <section className="route-hazards" aria-label="Along your route"><div className="route-hazards-heading"><strong>Along your route</strong><span>{routeHazards.length}</span></div>{routeHazards.length === 0 ? <p>No identified live or historical risks within 150 m. Stay alert for wildlife.</p> : <div className="route-hazards-list">{routeHazards.map(hazard => <button key={`${hazard.kind}-${hazard.id}`} className={`route-hazard is-${hazard.kind}`} title={hazard.kind === 'historical' ? `Historical moose area · ${hazard.reason}` : undefined} onClick={() => { const midpoint = turf.along(hazard.line, turf.length(hazard.line) / 2).geometry.coordinates as Coordinate; map.current?.flyTo({ center: midpoint, zoom: 14, duration: 700 }); if (hazard.eventId) { const item = visibleEvents.find(candidate => candidate.id === hazard.eventId); if (item) setSelected(item.id); } }}><i /><span><strong><em>{hazard.kind === 'live' ? hazard.demo ? 'DEMO' : 'LIVE' : 'HISTORICAL'}</em>{hazard.kind === 'historical' ? 'Historical moose area' : `Moose near ${hazard.name}`}</strong><small>{hazard.kind === 'historical' ? `${hazard.name} · risk ×${hazard.multiplier} · ${hazard.reason}` : `${Math.floor(hazard.age ?? 0)} min ago · ${confidenceLabel(hazard.confidence ?? 0)} confidence`}</small></span><b>{formatRouteDistance(hazard.alongKm)}</b></button>)}</div>}</section>}
        <section className="warning-sheet" aria-label="Road warnings"><button className="warning-sheet-toggle" aria-expanded={sheetOpen} onClick={() => setSheetOpen(!sheetOpen)}><TriangleAlert size={19} /><strong>Road warnings</strong><span>{smart.risks.length}</span>{sheetOpen ? <ChevronDown size={18} /> : <ChevronUp size={18} />}</button>{sheetOpen && <div className="warning-sheet-content"><p className="road-status" role="status">{!areaKey && !smart.roadsReady ? 'Zoom in to load road warnings.' : smart.roadsLoading ? 'Checking roads in this area…' : smart.roadsError ? 'Road data unavailable. Warnings may be incomplete.' : data.unavailable || smart.error ? 'Live estimates unavailable. Warnings may be incomplete.' : smart.risks.length === 0 ? 'No risk stretches identified. Stay alert for wildlife.' : 'Risk stretches in this map area'}</p>{smart.roadsError && <button className="text-button" onClick={() => void smart.refreshRoads()}>Retry road data</button>}{smart.risks.slice(0, 30).map(risk => <button key={risk.id} className={`road-warning risk-${risk.risk}`} onClick={() => { const item = visibleEvents.find(candidate => candidate.id === risk.eventId); if (item) focusEvent(item); }}><i /><span>{risk.demo ? 'DEMO · ' : ''}Moose near {risk.name}<small>approx. {Math.round(risk.metres / 20) * 20} m stretch · {Math.floor(risk.age)} min ago · {confidenceLabel(risk.confidence)} confidence</small></span><ArrowRight size={16} /></button>)}</div>}</section>
        <Link to="/report" className="report-button"><MooseMark /><span>Report moose<small>Only when safely stopped</small></span><Plus size={23} /></Link>
      </div>}
      {event && !drive && <EventDetails event={event} onClose={() => setSelected(null)} />}
      {roadCamera && !drive && <RoadCameraDetails camera={roadCamera} now={smart.now} onClose={() => setSelectedRoadCamera(null)} />}
      {drive && <><div className="drive-toolbar"><div><Car size={24} /><strong>{simulation ? simulation.followsRoute ? 'DEMO ROUTE · 60 km/h' : 'DEMO DRIVE · 60 km/h' : routePlan ? `Drive mode · to ${routePlan.destinationName}` : 'Drive mode'}</strong></div><div className="drive-toolbar-buttons"><button onClick={stopDrive}><X size={20} />Exit drive mode</button></div></div><div className={`drive-banner${warning ? ' has-warning' : ''}`} role={warning ? 'alert' : 'status'}>{warning ? <><TriangleAlert size={44} /><div className="drive-banner-text"><div className="eyebrow">{warning.demo ? 'DEMO WARNING · NOT LIVE' : 'WILDLIFE WARNING'}</div><h1>Moose ahead</h1><h2>Near {warning.name}</h2><p>Slow down safely. Watch both sides of the road.</p><strong>{confidenceLabel(warning.confidence)} confidence · within 1.5 km</strong></div></> : <><ShieldCheck size={34} /><div className="drive-banner-text"><h1>{driver ? routePlan ? 'Following your route' : 'Watching the road ahead' : 'Waiting for your location'}</h1><p>{smart.roadsError || !smart.roadsReady ? 'Road coverage unavailable. Do not rely on warnings.' : data.unavailable || smart.error ? 'Live observations unavailable. Do not rely on warnings.' : driver?.heading === null && routeGuidanceHeading === null ? 'Direction is detected as you move.' : 'No nearby high or medium risk stretches ahead.'}</p><small>{simulation ? 'Demo car driving at 60 km/h.' : locationMessage}</small><div className="drive-sound"><Volume2 size={14} />{soundReady ? 'Sound on' : 'Sound unavailable'} · Keep your eyes on the road</div></div></>}</div><div className="drive-disclaimer">{simulation ? 'SIMULATION ONLY · No live reports created' : 'Set up while safely stopped. Community estimates can miss wildlife.'}</div></>}
    </section>
  </main>;
}
