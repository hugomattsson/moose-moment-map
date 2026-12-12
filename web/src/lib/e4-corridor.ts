import { bearingAndDistance, destinationPoint, normalizeHeading } from "@/lib/camera-geo";

export interface RoadCorridorSpec {
  id: string;
  name: string;
  highway: string;
  center: [number, number];
  defaultZoom: number;
  lengthKm: number;
  perimeterHalfWidthM: number;
  /** Exact OSM E4 centerline coordinates [lat, lng] from north to south. */
  centerline: readonly [number, number][];
}

export interface RoadPerimeterGeometry {
  westEdge: [number, number][];
  eastEdge: [number, number][];
  /** Closed [lat, lng] loop framing both road edges and end caps. */
  perimeterRing: [number, number][];
}

/**
 * 2.8 km forested stretch of E4 just south of Jönköping (Ljungarum South — Barnarp).
 * Centerline derived from the midpoint of the northbound and southbound OSM E4 carriageways.
 */
export const E4_JONKOPING_STRETCH: RoadCorridorSpec = {
  id: "e4-jonkoping-barnarp",
  name: "E4 Jönköping — Barnarp",
  highway: "E4",
  center: [57.7224, 14.1594],
  defaultZoom: 14,
  lengthKm: 2.8,
  perimeterHalfWidthM: 30,
  centerline: [
    [57.734939, 14.158109],
    [57.731533, 14.157756],
    [57.730685, 14.157695],
    [57.729825, 14.157713],
    [57.728956, 14.157803],
    [57.728202, 14.157951],
    [57.727627, 14.158107],
    [57.727082, 14.158281],
    [57.726307, 14.158587],
    [57.725418, 14.159023],
    [57.723894, 14.15985],
    [57.722996, 14.160271],
    [57.722188, 14.160577],
    [57.72098, 14.160894],
    [57.720208, 14.161018],
    [57.719372, 14.161082],
    [57.718559, 14.161075],
    [57.717379, 14.160939],
    [57.716655, 14.160784],
    [57.715922, 14.160576],
    [57.715079, 14.160261],
    [57.713513, 14.159649],
    [57.711781, 14.15898],
    [57.709874, 14.158251],
  ],
};

function meanBearing(aDeg: number, bDeg: number): number {
  const aRad = (aDeg * Math.PI) / 180;
  const bRad = (bDeg * Math.PI) / 180;
  const x = Math.cos(aRad) + Math.cos(bRad);
  const y = Math.sin(aRad) + Math.sin(bRad);
  return normalizeHeading((Math.atan2(y, x) * 180) / Math.PI);
}

/**
 * Builds parallel left/right perimeter lines and a closed perimeter ring
 * offset by `halfWidthM` on both sides of a road centerline.
 */
export function buildRoadPerimeter(
  centerline: readonly [number, number][],
  halfWidthM = 30,
): RoadPerimeterGeometry {
  if (centerline.length < 2) {
    return { westEdge: [], eastEdge: [], perimeterRing: [] };
  }

  const westEdge: [number, number][] = [];
  const eastEdge: [number, number][] = [];

  for (let i = 0; i < centerline.length; i++) {
    const curr = centerline[i]!;
    const prev = centerline[i - 1];
    const next = centerline[i + 1];

    let tangentDeg: number;
    if (prev && next) {
      const bIn = bearingAndDistance(prev[0], prev[1], curr[0], curr[1]).bearingDeg;
      const bOut = bearingAndDistance(curr[0], curr[1], next[0], next[1]).bearingDeg;
      tangentDeg = meanBearing(bIn, bOut);
    } else if (next) {
      tangentDeg = bearingAndDistance(curr[0], curr[1], next[0], next[1]).bearingDeg;
    } else if (prev) {
      tangentDeg = bearingAndDistance(prev[0], prev[1], curr[0], curr[1]).bearingDeg;
    } else {
      tangentDeg = 180;
    }

    // Centerline runs north -> south (~180°): +90° is west, -90° is east.
    const westBearing = normalizeHeading(tangentDeg + 90);
    const eastBearing = normalizeHeading(tangentDeg - 90);

    westEdge.push(destinationPoint(curr[0], curr[1], westBearing, halfWidthM));
    eastEdge.push(destinationPoint(curr[0], curr[1], eastBearing, halfWidthM));
  }

  const perimeterRing: [number, number][] = [
    ...westEdge,
    ...[...eastEdge].reverse(),
    westEdge[0]!,
  ];

  return { westEdge, eastEdge, perimeterRing };
}

export const E4_JONKOPING_PERIMETER = buildRoadPerimeter(
  E4_JONKOPING_STRETCH.centerline,
  E4_JONKOPING_STRETCH.perimeterHalfWidthM,
);

/** GeoJSON Polygon feature ([lng, lat] order) for MapLibre GL layers. */
export const E4_JONKOPING_PERIMETER_GEOJSON = {
  type: "Feature" as const,
  properties: {
    id: E4_JONKOPING_STRETCH.id,
    name: E4_JONKOPING_STRETCH.name,
    lengthKm: E4_JONKOPING_STRETCH.lengthKm,
    perimeterHalfWidthM: E4_JONKOPING_STRETCH.perimeterHalfWidthM,
  },
  geometry: {
    type: "Polygon" as const,
    coordinates: [
      E4_JONKOPING_PERIMETER.perimeterRing.map(([lat, lng]) => [lng, lat]),
    ],
  },
};
