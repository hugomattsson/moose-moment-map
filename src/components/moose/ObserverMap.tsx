import L from 'leaflet';
import { useEffect, useRef } from 'react';
import type { Observer } from '@/lib/report-capture';
export default function ObserverMap({ observer, bearing, onChange, fov = 50, range = 100 }: { fov?: number; range?: number; observer: Observer | null; bearing: number | null; onChange: (p: Observer) => void }) {
  const el = useRef<HTMLDivElement>(null); const map = useRef<L.Map | null>(null); const marker = useRef<L.Marker | null>(null); const cone = useRef<L.Polygon | null>(null); const update = useRef(onChange); update.current = onChange;
  useEffect(() => {
    if (!el.current) return;
    const instance = L.map(el.current, { scrollWheelZoom: true, wheelPxPerZoomLevel: 120 }).setView(observer ? [observer.lat, observer.lng] : [59.37, 18.03], observer ? 16 : 9);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', maxZoom: 19 }).addTo(instance);
    const dot = L.marker(observer ? [observer.lat, observer.lng] : instance.getCenter(), { draggable: true, opacity: observer ? 1 : 0, icon: L.divIcon({ className: 'observer-marker', html: '<span></span>', iconSize: [24,24], iconAnchor: [12,12] }), title: 'Observer position — drag to adjust' }).addTo(instance);
    dot.on('dragend', () => { const p = dot.getLatLng(); update.current({ lat: p.lat, lng: p.lng, accuracy: null }); });
    instance.on('click', e => update.current({ lat: e.latlng.lat, lng: e.latlng.lng, accuracy: null }));
    marker.current = dot; map.current = instance;
    const resize = new ResizeObserver(() => instance.invalidateSize()); resize.observe(el.current);
    return () => { resize.disconnect(); instance.remove(); };
  }, []);
  useEffect(() => {
    if (!map.current || !marker.current || !observer) return;
    const point: L.LatLngTuple = [observer.lat,observer.lng]; marker.current.setLatLng(point).setOpacity(1); map.current.panTo(point);
    cone.current?.remove();
    if (bearing === null) return;
    const points: L.LatLngTuple[] = [point];
    for (let angle = bearing - fov/2; angle <= bearing + fov/2; angle += 5) { const rad = angle * Math.PI / 180; points.push([observer.lat + Math.cos(rad) * range / 111320, observer.lng + Math.sin(rad) * range / (111320 * Math.cos(observer.lat * Math.PI / 180))]); }
    cone.current = L.polygon(points, { color: 'var(--primary)', fillColor: 'var(--primary)', fillOpacity: 0.2, weight: 1 }).addTo(map.current);
  }, [observer,bearing,fov,range]);
  return <div ref={el} className="observer-map" data-testid="observer-map" aria-label="Observer position map"/>;
}
