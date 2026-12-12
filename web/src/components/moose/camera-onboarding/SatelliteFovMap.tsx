import React, { useEffect, useRef, useState } from "react";
import Map, { Marker, NavigationControl, type MapRef } from "react-map-gl/maplibre";
import * as turf from "@turf/turf";
import { Source, Layer } from "../MapGeoJSON";
import { mapLibrary, OPEN_MAP_STYLE, mapColors } from "../maplibre-config";
import { Crosshair, Layers, LocateFixed, MapPin, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CameraNode } from "@/types/camera";
import {
  bearingAndDistance,
  buildFovConeLatLngs,
  destinationPoint,
  formatCompassCardinal,
} from "@/lib/camera-geo";
import { E4_JONKOPING_PERIMETER_GEOJSON } from "@/lib/e4-corridor";

interface SatelliteFovMapProps {
  lat: number;
  lng: number;
  headingDeg: number;
  fovDeg: number;
  rangeM: number;
  cameraLabel: string;
  registeredCameras: CameraNode[];
  editingCameraId?: string | null | undefined;
  pinDropMode: boolean;
  flyToToken: number;
  onPositionChange: (lat: number, lng: number) => void;
  onHeadingRangeChange: (headingDeg: number, rangeM: number) => void;
  onSelectRegisteredCamera?: ((camera: CameraNode) => void) | undefined;
  onTogglePinDropMode: () => void;
}

export const SatelliteFovMap: React.FC<SatelliteFovMapProps> = ({
  lat,
  lng,
  headingDeg,
  fovDeg,
  rangeM,
  cameraLabel,
  registeredCameras,
  editingCameraId,
  pinDropMode,
  flyToToken,
  onPositionChange,
  onHeadingRangeChange,
  onSelectRegisteredCamera,
  onTogglePinDropMode,
}) => {
  const mapRef = useRef<MapRef>(null);
  const [showRoadsOverlay, setShowRoadsOverlay] = useState(true);
  const [ready, setReady] = useState(false);
  const baseLayers = useRef<string[]>([]);
  const [firstBaseLayer, setFirstBaseLayer] = useState<string | null>(null);
  const aimTip = destinationPoint(lat, lng, headingDeg, rangeM);
  const polygon = (pLat: number, pLng: number, heading: number, fov: number, range: number) => {
    const ring = buildFovConeLatLngs(pLat, pLng, heading, fov, range).map((p) => [p[1], p[0]]);
    if (ring.length && JSON.stringify(ring[0]) !== JSON.stringify(ring[ring.length - 1])) {
      ring.push(ring[0]!);
    }
    return turf.polygon([ring]);
  };
  const draft = polygon(lat, lng, headingDeg, fovDeg, rangeM);
  const ray = turf.lineString([[lng, lat], [aimTip[1], aimTip[0]]]);
  const registered = turf.featureCollection(
    registeredCameras
      .filter((c) => c.id !== editingCameraId)
      .map((c) => ({
        ...polygon(c.lat, c.lng, c.heading_deg, c.fov_deg, c.range_m),
        properties: { id: c.id },
      })),
  );

  useEffect(() => {
    if (flyToToken > 0) {
      mapRef.current?.flyTo({
        center: [lng, lat],
        zoom: Math.max(mapRef.current.getZoom(), 17),
        duration: 700,
      });
    }
  }, [flyToToken, ready]);

  useEffect(() => {
    for (const id of baseLayers.current) {
      mapRef.current?.getMap().setLayoutProperty(id, "visibility", showRoadsOverlay ? "visible" : "none");
    }
  }, [showRoadsOverlay, ready]);

  const handleRecenter = () => mapRef.current?.flyTo({ center: [lng, lat], zoom: 17, duration: 500 });

  const handleFitCoverage = () => {
    const map = mapRef.current;
    if (!map || registeredCameras.length === 0) return;
    const nearby = registeredCameras.filter((c) => Math.hypot(c.lat - lat, c.lng - lng) < 0.25);
    const targets = nearby.length > 0 ? nearby : registeredCameras;
    const lats = [...targets.map((c) => c.lat), lat];
    const lngs = [...targets.map((c) => c.lng), lng];
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: 56, maxZoom: 16, duration: 700 },
    );
  };

  const changeAim = (pLat: number, pLng: number) => {
    const { bearingDeg, distanceM } = bearingAndDistance(lat, lng, pLat, pLng);
    onHeadingRangeChange(Math.round(bearingDeg), Math.max(10, Math.min(150, Math.round(distanceM))));
  };

  return (
    <div className="satellite-fov-map isolate relative h-full min-h-[460px] w-full overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div className="h-full min-h-[460px] w-full">
        <Map
          ref={mapRef}
          mapLib={mapLibrary}
          mapStyle={OPEN_MAP_STYLE}
          initialViewState={{ longitude: lng, latitude: lat, zoom: 15 }}
          style={{ minHeight: 460 }}
          cursor={pinDropMode ? "crosshair" : "grab"}
          interactiveLayerIds={["registered-cones-fill"]}
          onLoad={(e) => {
            const layers = e.target
              .getStyle()
              .layers.filter(
                (l) =>
                  l.type !== "background" &&
                  !l.id.startsWith("draft-") &&
                  !l.id.startsWith("registered-") &&
                  !l.id.startsWith("satellite-") &&
                  !l.id.startsWith("e4-"),
              );
            baseLayers.current = layers.map((l) => l.id);
            setFirstBaseLayer(layers[0]?.id ?? null);
            e.target.scrollZoom.setWheelZoomRate(1 / 450);
            e.target.scrollZoom.setZoomRate(1 / 100);
            setReady(true);
          }}
          onClick={(e) => {
            const id = e.features?.[0]?.properties?.["id"];
            const camera = registeredCameras.find((c) => c.id === id);
            if (camera) onSelectRegisteredCamera?.(camera);
            else if (pinDropMode) {
              onPositionChange(
                Math.round(e.lngLat.lat * 1e7) / 1e7,
                Math.round(e.lngLat.lng * 1e7) / 1e7,
              );
            }
          }}
        >
          <NavigationControl position="top-left" visualizePitch />
          {firstBaseLayer && (
            <Source
              id="satellite-imagery"
              type="raster"
              tiles={[
                "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
              ]}
              tileSize={256}
              attribution="Imagery © Esri, Maxar, Earthstar Geographics"
            >
              <Layer id="satellite-imagery-layer" type="raster" beforeId={firstBaseLayer} />
            </Source>
          )}
          <Source id="e4-road-perimeter" type="geojson" data={E4_JONKOPING_PERIMETER_GEOJSON}>
            <Layer id="e4-perimeter-fill" type="fill" paint={{ "fill-color": "#10b981", "fill-opacity": 0.08 }} />
            <Layer
              id="e4-perimeter-casing"
              type="line"
              layout={{ "line-cap": "round", "line-join": "round" }}
              paint={{ "line-color": "#022c22", "line-width": 5, "line-opacity": 0.65 }}
            />
            <Layer
              id="e4-perimeter-line"
              type="line"
              layout={{ "line-cap": "round", "line-join": "round" }}
              paint={{ "line-color": "#34d399", "line-width": 2.5, "line-dasharray": [4, 2], "line-opacity": 0.95 }}
            />
          </Source>
          <Source id="registered-camera-fovs" type="geojson" data={registered}>
            <Layer id="registered-cones-fill" type="fill" paint={{ "fill-color": mapColors.location, "fill-opacity": 0.22 }} />
            <Layer
              id="registered-cones-line"
              type="line"
              paint={{ "line-color": mapColors.location, "line-width": 1.5, "line-dasharray": [4, 3] }}
            />
          </Source>
          <Source id="draft-camera-fov" type="geojson" data={draft}>
            <Layer id="draft-camera-fill" type="fill" paint={{ "fill-color": mapColors.forest, "fill-opacity": 0.3 }} />
            <Layer id="draft-camera-line" type="line" paint={{ "line-color": mapColors.forest, "line-width": 2 }} />
          </Source>
          <Source id="draft-camera-ray" type="geojson" data={ray}>
            <Layer
              id="draft-camera-ray-line"
              type="line"
              paint={{ "line-color": mapColors.paper, "line-width": 1.75, "line-dasharray": [5, 5] }}
            />
          </Source>
          <Marker
            longitude={lng}
            latitude={lat}
            draggable
            rotation={headingDeg}
            rotationAlignment="map"
            onDragEnd={(e) =>
              onPositionChange(
                Math.round(e.lngLat.lat * 1e7) / 1e7,
                Math.round(e.lngLat.lng * 1e7) / 1e7,
              )
            }
          >
            <span
              className="driver-dot camera-pin-icon"
              title="Drag to reposition camera"
              style={{
                display: "grid",
                placeItems: "center",
                background: mapColors.forest,
                color: mapColors.paper,
              }}
            >
              ↑
            </span>
          </Marker>
          <Marker
            longitude={aimTip[1]}
            latitude={aimTip[0]}
            draggable
            onDrag={(e) => changeAim(e.lngLat.lat, e.lngLat.lng)}
          >
            <span
              className="driver-dot aim-handle-icon"
              title="Drag to rotate direction & range"
              style={{ display: "block", cursor: "grab" }}
            >
              •
            </span>
          </Marker>
          {registeredCameras
            .filter((c) => c.id !== editingCameraId)
            .map((c) => (
              <Marker key={c.id} longitude={c.lng} latitude={c.lat}>
                <button
                  className="driver-dot registered-pin-icon"
                  aria-label={`Edit camera ${c.label}`}
                  title={`${c.label} (${c.id}) — click to edit`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectRegisteredCamera?.(c);
                  }}
                />
              </Marker>
            ))}
        </Map>
      </div>

      {/* Top-right Map Toolbar */}
      <div className="pointer-events-auto absolute right-3 top-3 z-[1000] flex flex-col gap-2">
        <Button
          type="button"
          size="sm"
          variant={pinDropMode ? "default" : "outline"}
          onClick={onTogglePinDropMode}
          className={
            pinDropMode
              ? "bg-warning text-warning-foreground shadow-md hover:bg-warning/90"
              : "bg-card/95 text-foreground shadow-md backdrop-blur hover:bg-secondary"
          }
        >
          <MapPin className="h-3.5 w-3.5" />
          {pinDropMode ? "Click map to place" : "Drop Pin"}
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setShowRoadsOverlay((v) => !v)}
          className={
            showRoadsOverlay
              ? "border-primary/40 bg-card/95 text-primary shadow-md backdrop-blur hover:bg-secondary"
              : "bg-card/95 text-muted-foreground shadow-md backdrop-blur hover:bg-secondary"
          }
        >
          <Layers className="h-3.5 w-3.5" />
          Roads Overlay
        </Button>

        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={handleRecenter}
          className="bg-card/95 text-foreground shadow-md backdrop-blur hover:bg-secondary"
        >
          <LocateFixed className="h-3.5 w-3.5" />
          Recenter
        </Button>

        {registeredCameras.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleFitCoverage}
            className="bg-card/95 text-foreground shadow-md backdrop-blur hover:bg-secondary"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Show Coverage ({registeredCameras.length})
          </Button>
        )}
      </div>

      {/* Bottom-left Live Calibration HUD */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-[1000] flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card/95 px-3 py-2 text-xs text-foreground shadow-md backdrop-blur">
        <span className="flex items-center gap-1.5 font-semibold text-primary">
          <Crosshair className="h-3.5 w-3.5" />
          {cameraLabel || "New Camera"}
        </span>
        <span className="text-border">|</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          {lat.toFixed(5)}, {lng.toFixed(5)}
        </span>
        <span className="text-border">|</span>
        <span className="text-foreground">
          {Math.round(headingDeg)}° {formatCompassCardinal(headingDeg)} · {fovDeg}° FOV ·{" "}
          {rangeM}m
        </span>
      </div>

      {/* Interactive Hint Pill */}
      {pinDropMode && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-[1000] -translate-x-1/2 rounded-full bg-warning px-3.5 py-1 text-xs font-semibold text-warning-foreground shadow-md">
          Click anywhere on the satellite map to move the camera pin
        </div>
      )}
    </div>
  );
};
