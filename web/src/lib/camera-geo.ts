import type { CameraNode, GeoJsonPolygon } from "@/types/camera";

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function normalizeHeading(deg: number): number {
  const mod = ((deg % 360) + 360) % 360;
  return Math.round(mod * 10) / 10;
}

export function destinationPoint(
  latDeg: number,
  lngDeg: number,
  bearingDeg: number,
  distanceM: number,
): [number, number] {
  if (distanceM <= 0) return [latDeg, lngDeg];

  const phi1 = latDeg * DEG_TO_RAD;
  const lam1 = lngDeg * DEG_TO_RAD;
  const theta = normalizeHeading(bearingDeg) * DEG_TO_RAD;
  const delta = distanceM / EARTH_RADIUS_M;

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const sinDelta = Math.sin(delta);
  const cosDelta = Math.cos(delta);

  const sinPhi2 = Math.max(
    -1,
    Math.min(1, sinPhi1 * cosDelta + cosPhi1 * sinDelta * Math.cos(theta)),
  );
  const phi2 = Math.asin(sinPhi2);
  const lam2 =
    lam1 +
    Math.atan2(
      Math.sin(theta) * sinDelta * cosPhi1,
      cosDelta - sinPhi1 * sinPhi2,
    );

  const outLat = Math.round(phi2 * RAD_TO_DEG * 1e7) / 1e7;
  const rawLng = ((lam2 * RAD_TO_DEG + 540) % 360) - 180;
  const outLng = Math.round(rawLng * 1e7) / 1e7;
  return [outLat, outLng];
}

export function bearingAndDistance(
  lat1Deg: number,
  lng1Deg: number,
  lat2Deg: number,
  lng2Deg: number,
): { bearingDeg: number; distanceM: number } {
  const phi1 = lat1Deg * DEG_TO_RAD;
  const phi2 = lat2Deg * DEG_TO_RAD;
  const dPhi = (lat2Deg - lat1Deg) * DEG_TO_RAD;
  const dLam = (lng2Deg - lng1Deg) * DEG_TO_RAD;

  const a = Math.max(
    0,
    Math.min(
      1,
      Math.sin(dPhi / 2) ** 2 +
        Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLam / 2) ** 2,
    ),
  );
  const distanceM =
    2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  const y = Math.sin(dLam) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  const bearingDeg = normalizeHeading(Math.atan2(y, x) * RAD_TO_DEG);

  return {
    bearingDeg: Math.round(bearingDeg * 10) / 10,
    distanceM: Math.round(distanceM * 10) / 10,
  };
}

/** Leaflet-ordered [lat, lng][] points for drawing an FOV cone polygon. */
export function buildFovConeLatLngs(
  lat: number,
  lng: number,
  headingDeg: number,
  fovDeg: number,
  rangeM: number,
  arcSteps = 24,
): [number, number][] {
  const steps = Math.max(6, arcSteps);
  const halfFov = Math.max(2, Math.min(178, fovDeg)) / 2;
  const start = headingDeg - halfFov;
  const end = headingDeg + halfFov;

  const points: [number, number][] = [[lat, lng]];
  for (let i = 0; i <= steps; i++) {
    const b = start + (i / steps) * (end - start);
    points.push(destinationPoint(lat, lng, b, Math.max(2, rangeM)));
  }
  points.push([lat, lng]);
  return points;
}

/** GeoJSON-ordered ([lng, lat]) Polygon geometry for export & downstream pipelines. */
export function buildFovConeGeoJson(
  lat: number,
  lng: number,
  headingDeg: number,
  fovDeg: number,
  rangeM: number,
  arcSteps = 24,
): GeoJsonPolygon {
  const latLngs = buildFovConeLatLngs(lat, lng, headingDeg, fovDeg, rangeM, arcSteps);
  return {
    type: "Polygon",
    coordinates: [latLngs.map(([pLat, pLng]) => [pLng, pLat])],
  };
}

export function camerasToGeoJsonFeatureCollection(cameras: CameraNode[]) {
  const features = cameras.flatMap((cam) => {
    const props = {
      id: cam.id,
      label: cam.label,
      heading_deg: cam.heading_deg,
      fov_deg: cam.fov_deg,
      range_m: cam.range_m,
      calibration_method: cam.calibration_method,
      photo_mode: cam.photo_mode,
      reference_image: cam.reference_image ?? null,
      created_at: cam.created_at,
    };
    return [
      {
        type: "Feature" as const,
        id: `${cam.id}_pin`,
        properties: { ...props, feature_kind: "camera_pin" as const },
        geometry: {
          type: "Point" as const,
          coordinates: [cam.lng, cam.lat],
        },
      },
      {
        type: "Feature" as const,
        id: `${cam.id}_fov`,
        properties: { ...props, feature_kind: "fov_cone" as const },
        geometry:
          cam.fov_polygon ??
          buildFovConeGeoJson(
            cam.lat,
            cam.lng,
            cam.heading_deg,
            cam.fov_deg,
            cam.range_m,
          ),
      },
    ];
  });

  return {
    type: "FeatureCollection" as const,
    features,
  };
}

const COMPASS_LABELS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
] as const;

export function formatCompassCardinal(deg: number): string {
  const idx = Math.round(normalizeHeading(deg) / 22.5) % 16;
  return COMPASS_LABELS[idx] ?? "N";
}

export function estimateFovFrom35mm(focalLength35mm?: number | null): number | null {
  if (!focalLength35mm || focalLength35mm <= 0) return null;
  const fov = 2 * Math.atan(36 / (2 * focalLength35mm)) * RAD_TO_DEG;
  return Math.round(Math.max(20, Math.min(130, fov)) * 10) / 10;
}
