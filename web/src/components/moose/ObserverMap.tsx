import { useEffect, useRef } from 'react';
import Map, { Marker, NavigationControl, type MapRef } from 'react-map-gl/maplibre';
import { Source, Layer } from './MapGeoJSON';
import { headingCone } from '@/lib/map-layers';
import { mapLibrary, OPEN_MAP_STYLE, mapColors } from './maplibre-config';
import type { Observer } from '@/lib/report-capture';
export default function ObserverMap({ observer, bearing, onChange, fov = 50, range = 100 }: { fov?: number; range?: number; observer: Observer | null; bearing: number | null; onChange: (p: Observer) => void }) {
  const map = useRef<MapRef>(null);
  useEffect(() => { if (observer) map.current?.easeTo({ center: [observer.lng, observer.lat], duration: 350 }); }, [observer?.lat, observer?.lng]);
  const cone = observer ? headingCone([observer.lng, observer.lat], bearing, range, fov) : headingCone([0, 0], null);
  return <div className="observer-map" data-testid="observer-map" aria-label="Observer position map"><Map ref={map} mapLib={mapLibrary} mapStyle={OPEN_MAP_STYLE} initialViewState={{ longitude: observer?.lng ?? 18.03, latitude: observer?.lat ?? 59.37, zoom: observer ? 16 : 9 }} onLoad={e=>{e.target.scrollZoom.setWheelZoomRate(1/450);e.target.scrollZoom.setZoomRate(1/100);}} onClick={e=>onChange({lat:e.lngLat.lat,lng:e.lngLat.lng,accuracy:null})}>
    <NavigationControl position="top-left" visualizePitch/>
    <Source id="observer-cone" type="geojson" data={cone}><Layer id="observer-cone-fill" type="fill" paint={{'fill-color':mapColors.forest,'fill-opacity':.2}}/><Layer id="observer-cone-line" type="line" paint={{'line-color':mapColors.forest,'line-width':1}}/></Source>
    {observer&&<Marker longitude={observer.lng} latitude={observer.lat} draggable onDragEnd={e=>onChange({lat:e.lngLat.lat,lng:e.lngLat.lng,accuracy:null})}><div className="observer-marker" title="Observer position — drag to adjust"><span/></div></Marker>}
  </Map></div>;
}
