import React, { useEffect, useRef, useState } from "react";
import L from "leaflet";
import { Crosshair, Layers, LocateFixed, MapPin, Maximize2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CameraNode } from "@/types/camera";
import {
  bearingAndDistance,
  buildFovConeLatLngs,
  destinationPoint,
  formatCompassCardinal,
} from "@/lib/camera-geo";
import { E4_JONKOPING_PERIMETER } from "@/lib/e4-corridor";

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

function makeCameraPinIcon(headingDeg: number): L.DivIcon {
  return L.divIcon({
    className: "camera-pin-icon",
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    html: `
      <div style="
        width: 36px; height: 36px;
        display: flex; align-items: center; justify-content: center;
        position: relative;
        filter: drop-shadow(0 2px 6px rgba(0,0,0,0.55));
      ">
        <div style="
          width: 28px; height: 28px; border-radius: 9999px;
          background: #10b981; border: 2.5px solid #ffffff;
          display: flex; align-items: center; justify-content: center;
          transform: rotate(${headingDeg}deg);
          transition: transform 60ms linear;
        ">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
            <path d="M12 3L19 19L12 15.5L5 19L12 3Z" fill="#022c22"/>
          </svg>
        </div>
      </div>
    `,
  });
}

function makeAimHandleIcon(): L.DivIcon {
  return L.divIcon({
    className: "aim-handle-icon",
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `
      <div title="Drag to rotate heading & adjust range" style="
        width: 26px; height: 26px; border-radius: 9999px;
        background: rgba(16, 185, 129, 0.96);
        border: 2.5px solid #ffffff;
        box-shadow: 0 2px 8px rgba(0,0,0,0.5);
        display: flex; align-items: center; justify-content: center;
        cursor: grab;
      ">
        <div style="width: 6px; height: 6px; border-radius: 9999px; background: #022c22;"></div>
      </div>
    `,
  });
}

function makeRegisteredPinIcon(label: string): L.DivIcon {
  const safe = label.replace(/[<>&"]/g, "");
  return L.divIcon({
    className: "registered-pin-icon",
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `
      <div title="${safe}" style="
        width: 20px; height: 20px; border-radius: 9999px;
        background: #0ea5e9; border: 2px solid #ffffff;
        box-shadow: 0 2px 6px rgba(0,0,0,0.5);
        display: flex; align-items: center; justify-content: center;
      ">
        <div style="width: 6px; height: 6px; border-radius: 9999px; background: #082f49;"></div>
      </div>
    `,
  });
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const labelsLayerRef = useRef<L.LayerGroup | null>(null);
  const registeredLayerRef = useRef<L.LayerGroup | null>(null);
  const draftMarkerRef = useRef<L.Marker | null>(null);
  const aimMarkerRef = useRef<L.Marker | null>(null);
  const draftConeRef = useRef<L.Polygon | null>(null);
  const draftRayRef = useRef<L.Polyline | null>(null);

  const [showRoadsOverlay, setShowRoadsOverlay] = useState(true);

  const stateRef = useRef({
    lat,
    lng,
    headingDeg,
    fovDeg,
    rangeM,
    pinDropMode,
    onPositionChange,
    onHeadingRangeChange,
    onSelectRegisteredCamera,
  });
  stateRef.current = {
    lat,
    lng,
    headingDeg,
    fovDeg,
    rangeM,
    pinDropMode,
    onPositionChange,
    onHeadingRangeChange,
    onSelectRegisteredCamera,
  };

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [lat, lng],
      zoom: 15,
      maxZoom: 19,
      zoomControl: true,
    });

    // Zero-API-key Esri World Imagery satellite tiles
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      {
        maxZoom: 19,
        maxNativeZoom: 18,
        attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
      },
    ).addTo(map);

    // Optional roads + place labels overlay so homeowners clearly see nearby roads
    const roadsOverlay = L.layerGroup([
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, maxNativeZoom: 18, opacity: 0.72 },
      ),
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 19, maxNativeZoom: 18, opacity: 0.75 },
      ),
    ]).addTo(map);
    labelsLayerRef.current = roadsOverlay;

    // E4 Jönköping road corridor perimeter line (framing both carriageways & verges)
    if (E4_JONKOPING_PERIMETER.perimeterRing.length >= 3) {
      L.polygon(E4_JONKOPING_PERIMETER.perimeterRing, {
        color: "transparent",
        fillColor: "#10b981",
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(map);
      L.polyline(E4_JONKOPING_PERIMETER.perimeterRing, {
        color: "#022c22",
        weight: 5,
        opacity: 0.65,
        interactive: false,
      }).addTo(map);
      L.polyline(E4_JONKOPING_PERIMETER.perimeterRing, {
        color: "#34d399",
        weight: 2.5,
        dashArray: "10 5",
        opacity: 0.95,
        interactive: false,
      }).addTo(map);
    }

    const regLayer = L.layerGroup().addTo(map);
    registeredLayerRef.current = regLayer;

    // Draft FOV cone polygon
    const cone = L.polygon(
      buildFovConeLatLngs(lat, lng, headingDeg, fovDeg, rangeM),
      {
        color: "#34d399",
        weight: 2,
        fillColor: "#10b981",
        fillOpacity: 0.3,
        interactive: false,
      },
    ).addTo(map);
    draftConeRef.current = cone;

    // Centerline ray from pin to aim handle
    const aimTip = destinationPoint(lat, lng, headingDeg, rangeM);
    const ray = L.polyline([[lat, lng], aimTip], {
      color: "#a7f3d0",
      weight: 1.75,
      dashArray: "5 5",
      opacity: 0.95,
      interactive: false,
    }).addTo(map);
    draftRayRef.current = ray;

    // Draggable camera pin
    const camMarker = L.marker([lat, lng], {
      draggable: true,
      icon: makeCameraPinIcon(headingDeg),
      zIndexOffset: 500,
    }).addTo(map);
    camMarker.bindTooltip("Drag to reposition camera", {
      direction: "top",
      offset: [0, -16],
    });
    camMarker.on("drag", () => {
      const pos = camMarker.getLatLng();
      const s = stateRef.current;
      cone.setLatLngs(
        buildFovConeLatLngs(pos.lat, pos.lng, s.headingDeg, s.fovDeg, s.rangeM),
      );
      const newTip = destinationPoint(pos.lat, pos.lng, s.headingDeg, s.rangeM);
      ray.setLatLngs([[pos.lat, pos.lng], newTip]);
      aimMarker.setLatLng(newTip);
    });
    camMarker.on("dragend", () => {
      const pos = camMarker.getLatLng();
      stateRef.current.onPositionChange(
        Math.round(pos.lat * 1e7) / 1e7,
        Math.round(pos.lng * 1e7) / 1e7,
      );
    });
    draftMarkerRef.current = camMarker;

    // Draggable aim handle at the tip of the FOV cone (rotates heading + scales range)
    const aimMarker = L.marker(aimTip, {
      draggable: true,
      icon: makeAimHandleIcon(),
      zIndexOffset: 600,
    }).addTo(map);
    aimMarker.bindTooltip("Drag to rotate direction & range", {
      direction: "top",
      offset: [0, -14],
    });
    aimMarker.on("drag", () => {
      const handlePos = aimMarker.getLatLng();
      const s = stateRef.current;
      const { bearingDeg, distanceM } = bearingAndDistance(
        s.lat,
        s.lng,
        handlePos.lat,
        handlePos.lng,
      );
      const clampedRange = Math.max(10, Math.min(150, Math.round(distanceM)));
      cone.setLatLngs(
        buildFovConeLatLngs(s.lat, s.lng, bearingDeg, s.fovDeg, clampedRange),
      );
      const snappedTip = destinationPoint(s.lat, s.lng, bearingDeg, clampedRange);
      ray.setLatLngs([[s.lat, s.lng], snappedTip]);
      camMarker.setIcon(makeCameraPinIcon(bearingDeg));
      stateRef.current.onHeadingRangeChange(Math.round(bearingDeg), clampedRange);
    });
    aimMarkerRef.current = aimMarker;

    // Map click places pin when pin-drop mode is enabled
    map.on("click", (e: L.LeafletMouseEvent) => {
      if (!stateRef.current.pinDropMode) return;
      stateRef.current.onPositionChange(
        Math.round(e.latlng.lat * 1e7) / 1e7,
        Math.round(e.latlng.lng * 1e7) / 1e7,
      );
    });

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObserver.observe(el);

    mapRef.current = map;

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Toggle roads overlay layer
  useEffect(() => {
    const map = mapRef.current;
    const layer = labelsLayerRef.current;
    if (!map || !layer) return;
    if (showRoadsOverlay) {
      if (!map.hasLayer(layer)) layer.addTo(map);
    } else {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    }
  }, [showRoadsOverlay]);

  // Update cursor when in pin-drop mode
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    el.style.cursor = pinDropMode ? "crosshair" : "";
  }, [pinDropMode]);

  // Sync draft pin, cone, ray, and aim handle whenever props change
  useEffect(() => {
    const marker = draftMarkerRef.current;
    const aim = aimMarkerRef.current;
    const cone = draftConeRef.current;
    const ray = draftRayRef.current;
    if (!marker || !aim || !cone || !ray) return;

    marker.setLatLng([lat, lng]);
    marker.setIcon(makeCameraPinIcon(headingDeg));

    const conePts = buildFovConeLatLngs(lat, lng, headingDeg, fovDeg, rangeM);
    cone.setLatLngs(conePts);

    const tip = destinationPoint(lat, lng, headingDeg, rangeM);
    ray.setLatLngs([[lat, lng], tip]);
    aim.setLatLng(tip);
  }, [lat, lng, headingDeg, fovDeg, rangeM]);

  // Fly map smoothly when EXIF GPS, Geolocation, or Recenter triggers flyToToken
  useEffect(() => {
    const map = mapRef.current;
    if (!map || flyToToken === 0) return;
    map.flyTo([lat, lng], Math.max(map.getZoom(), 17), { duration: 0.7 });
  }, [flyToToken]);

  // Render already-registered cameras on the same satellite view
  useEffect(() => {
    const layer = registeredLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    for (const cam of registeredCameras) {
      if (editingCameraId && cam.id === editingCameraId) continue;

      const cone = L.polygon(
        buildFovConeLatLngs(cam.lat, cam.lng, cam.heading_deg, cam.fov_deg, cam.range_m),
        {
          color: "#38bdf8",
          weight: 1.5,
          fillColor: "#0ea5e9",
          fillOpacity: 0.22,
          dashArray: "4 3",
        },
      );
      cone.bindTooltip(
        `<strong>${cam.label}</strong> (${cam.id})<br/>${Math.round(cam.heading_deg)}° · ${cam.fov_deg}° FOV · ${cam.range_m}m`,
        { sticky: true },
      );
      cone.on("click", () => stateRef.current.onSelectRegisteredCamera?.(cam));
      cone.addTo(layer);

      const pin = L.marker([cam.lat, cam.lng], {
        icon: makeRegisteredPinIcon(cam.label),
      });
      pin.bindTooltip(`${cam.label} (${cam.id}) — click to edit`, {
        direction: "top",
        offset: [0, -10],
      });
      pin.on("click", () => stateRef.current.onSelectRegisteredCamera?.(cam));
      pin.addTo(layer);
    }
  }, [registeredCameras, editingCameraId]);

  const handleRecenter = () => {
    mapRef.current?.flyTo([lat, lng], 17, { duration: 0.5 });
  };

  const handleFitCoverage = () => {
    const map = mapRef.current;
    if (!map || registeredCameras.length === 0) return;
    // Prefer cameras within ~25 km of the current pin so a distant cluster doesn't zoom out to the whole country
    const nearby = registeredCameras.filter(
      (c) => Math.hypot(c.lat - lat, c.lng - lng) < 0.25,
    );
    const targets = nearby.length > 0 ? nearby : registeredCameras;
    const bounds = L.latLngBounds(targets.map((c) => [c.lat, c.lng] as [number, number]));
    bounds.extend([lat, lng]);
    map.fitBounds(bounds.pad(0.2), { maxZoom: 16, animate: true });
  };

  return (
    <div className="satellite-fov-map isolate relative h-full min-h-[460px] w-full overflow-hidden rounded-xl border border-border bg-card shadow-sm">
      <div ref={containerRef} className="h-full min-h-[460px] w-full" />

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
