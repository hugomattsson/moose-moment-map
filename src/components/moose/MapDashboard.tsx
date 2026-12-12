import { useEffect, useRef, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueryClient, useSuspenseQuery } from '@tanstack/react-query';
import L from 'leaflet';
import { ArrowRight, Clock3, Compass, Crosshair, Info, Leaf, MapPin, Minus, Plus, Radio, ShieldCheck, TriangleAlert } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { isVisibleReport, reportsOptions, SIX_HOURS_MS } from '@/lib/reports';
import { MooseMark } from './Brand';

export default function MapDashboard({ center = null, reported = false }: { center?: [number, number] | null; reported?: boolean }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const position = useRef<L.CircleMarker | null>(null);
  const sightings = useRef<L.LayerGroup | null>(null);
  const [locationMessage, setLocationMessage] = useState('Use your location to see the roads around you.');
  const [located, setLocated] = useState(false);
  const [live, setLive] = useState(false);
  const [now, setNow] = useState(0);
  const queryClient = useQueryClient();
  const { data, refetch, isFetching } = useSuspenseQuery(reportsOptions());
  const reports = data.reports.filter(r => isVisibleReport(r, now || Date.now()));
  useEffect(() => {
    if (!container.current) return;
    const instance = L.map(container.current, { zoomControl: false, scrollWheelZoom: true, wheelPxPerZoomLevel: 120, wheelDebounceTime: 50 }).setView([59.37, 18.03], 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19 }).addTo(instance);
    sightings.current = L.layerGroup().addTo(instance);
    map.current = instance;
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(container.current);
    return () => { resize.disconnect(); instance.remove(); map.current = null; };
  }, []);
  useEffect(() => {
    sightings.current?.clearLayers();
    for (const report of reports) {
      const marker = L.circleMarker([report.lat, report.lng], { radius: 11, color: 'var(--warning)', fillColor: 'var(--warning)', fillOpacity: 0.85, weight: 3 });
      marker.bindTooltip(`${report.moose_count} moose reported · ${new Date(report.observed_at).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })}`);
      if (sightings.current) marker.addTo(sightings.current);
    }
  }, [data, now]);
  useEffect(() => {
    const nextExpiry = Math.min(...data.reports.map(r => Date.parse(r.created_at) + SIX_HOURS_MS).filter(t => t > Date.now()));
    if (!Number.isFinite(nextExpiry)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, nextExpiry - Date.now() + 1));
    return () => clearTimeout(timer);
  }, [data, now]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => { setNow(Date.now()); void queryClient.invalidateQueries({ queryKey: ['reports', 'active'] }); }, 300); };
    const channel = supabase.channel(`map-reports-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reports', filter: 'status=eq.active' }, refresh)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'reports' }, refresh)
      .subscribe(status => { setLive(status === 'SUBSCRIBED'); if (status === 'SUBSCRIBED') refresh(); });
    return () => { clearTimeout(timer); void supabase.removeChannel(channel); };
  }, [queryClient]);
  useEffect(() => { if (center) map.current?.setView(center, 15); }, [center?.[0], center?.[1]]);
  function locate() {
    if (!navigator.geolocation) { setLocationMessage('Location is not supported by this browser. You can still explore the map.'); return; }
    setLocationMessage('Finding your location…');
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      const point: L.LatLngTuple = [coords.latitude, coords.longitude];
      map.current?.flyTo(point, 13);
      position.current?.remove();
      if (map.current) position.current = L.circleMarker(point, { radius: 8, fillColor: 'var(--location)', color: 'var(--card)', weight: 3, fillOpacity: 1 }).addTo(map.current).bindTooltip('Your location');
      setLocated(true); setLocationMessage('Your location is shown on the map.');
    }, () => { setLocationMessage('Location unavailable. Allow location access in your browser, or explore the map manually.'); }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 });
  }
  return <main className="map-layout">
    <aside className="map-sidebar">
      <div className="sidebar-intro"><div className="eyebrow"><span className="status-dot"/> EYES ON THE ROAD</div><h1>Safer roads.<br/>Together.</h1><p>A heads-up for you.<br/>A safer journey for everyone.</p></div>
      <section className="activity-card"><div className="section-label"><span>Community sightings</span><span className={live ? 'live-pill' : 'offline-pill'}><Radio size={12}/>{live ? 'Live' : 'Connecting'}</span></div><div className="sighting-total">{data.unavailable ? '—' : reports.length}<span>active reports</span></div><div className="card-foot"><Clock3 size={14}/> Reported in the last 6 hours</div></section>
      <section className="recent-section"><div className="section-label"><h2>Recent sightings</h2><button className="text-button" onClick={() => void refetch()} aria-label="Refresh sightings">{isFetching ? 'Updating…' : 'Refresh'}</button></div>
        {data.unavailable ? <div className="empty-sightings"><Info size={28}/><h3>Sightings are unavailable</h3><p>We couldn’t connect just now. Refresh to try again.</p></div> : reports.length === 0 ? <div className="empty-sightings"><span className="empty-moose"><MooseMark/></span><h3>It’s quiet out here</h3><p>No active sightings right now.<br/>Stay alert—wildlife can appear anytime.</p><span className="empty-tag"><Leaf size={12}/> A little awareness goes a long way</span></div> : <div className="report-list">{reports.slice(0, 20).map(r => <button key={r.id} onClick={() => map.current?.flyTo([r.lat, r.lng], 14)} className="report-item"><TriangleAlert size={22}/><span><strong>{r.moose_count} moose spotted</strong><small>{new Date(r.observed_at).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit' })} · View on map</small></span><ArrowRight size={16}/></button>)}{reports.length === 500 && <p>Showing the latest 500 reports.</p>}</div>}
      </section>
      <section className="location-card"><span className="small-icon"><MapPin size={20}/></span><h3>Around your next turn</h3><p role="status">{locationMessage}</p><button onClick={locate}><Crosshair size={16}/>{located ? 'Recenter on me' : 'Enable my location'}<ArrowRight size={15}/></button></section>
      <div className="sidebar-bottom"><ShieldCheck size={16}/><span>Look out for wildlife.<br/>Look out for each other.</span><Link to="/about" aria-label="About Moose Alert"><Info size={18}/></Link></div>
    </aside>
    <section className="map-panel" aria-label="Live moose sightings map">
      <div ref={container} className="leaflet-map" data-testid="live-map"/>
      <div className="map-top-card"><span className="map-top-icon"><Leaf size={20}/></span><div><strong>A clearer road ahead</strong><span>Community-powered wildlife awareness</span></div><span className="map-region">SWEDEN</span></div>
      {reported && <div className="report-confirmation" role="status"><ShieldCheck size={20}/><span><strong>Thanks! Drivers nearby are being alerted now</strong><small>Your sighting is on the live map.</small></span></div>}
      <div className="map-controls"><button aria-label="Reset map orientation" onClick={() => map.current?.setView([59.37, 18.03], 10)}><Compass size={23}/><small>N</small></button><div className="zoom-controls"><button aria-label="Zoom in" onClick={() => map.current?.zoomIn()}><Plus size={22}/></button><button aria-label="Zoom out" onClick={() => map.current?.zoomOut()}><Minus size={22}/></button></div><button aria-label="Find my location" onClick={locate}><Crosshair size={23}/></button></div>
      <div className="map-legend"><span><i className="legend-sighting"/> Moose sighting</span><span><i className="legend-location"/> Your location</span></div>
      <div className="map-bottom"><div className="map-safety"><TriangleAlert size={17}/><span>Wildlife doesn’t follow road rules. <strong>Stay aware.</strong></span></div><Link to="/report" className="report-button"><MooseMark/><span>Report moose<small>Help someone on the road ahead</small></span><Plus size={23}/></Link><span className="report-reminder"><ShieldCheck size={13}/> Only report when safely stopped</span></div>
      <div className="mobile-location-message" role="status">{locationMessage !== 'Use your location to see the roads around you.' && locationMessage}</div>
    </section>
  </main>;
}
