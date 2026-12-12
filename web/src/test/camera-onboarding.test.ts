import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bearingAndDistance,
  buildFovConeGeoJson,
  camerasToGeoJsonFeatureCollection,
  destinationPoint,
  estimateFovFrom35mm,
  formatCompassCardinal,
  normalizeHeading,
} from "@/lib/camera-geo";
import {
  deleteCamera,
  listCameras,
  registerCamera,
  resolveApiBaseUrl,
  updateCamera,
} from "@/lib/camera-api";
import {
  buildRoadPerimeter,
  E4_JONKOPING_PERIMETER,
  E4_JONKOPING_STRETCH,
} from "@/lib/e4-corridor";

describe("camera-geo", () => {
  it("normalizes headings and formats cardinal directions", () => {
    expect(normalizeHeading(-45)).toBe(315);
    expect(normalizeHeading(405)).toBe(45);
    expect(formatCompassCardinal(0)).toBe("N");
    expect(formatCompassCardinal(45)).toBe("NE");
    expect(formatCompassCardinal(270)).toBe("W");
  });

  it("roundtrips geodesic destinationPoint and bearingAndDistance", () => {
    const lat0 = 55.7047;
    const lng0 = 13.191;
    const [destLat, destLng] = destinationPoint(lat0, lng0, 45, 50);
    const { bearingDeg, distanceM } = bearingAndDistance(lat0, lng0, destLat, destLng);
    expect(Math.abs(bearingDeg - 45)).toBeLessThan(0.3);
    expect(Math.abs(distanceM - 50)).toBeLessThan(0.3);
  });

  it("builds valid closed GeoJSON FOV polygon and FeatureCollection", () => {
    const poly = buildFovConeGeoJson(55.7047, 13.191, 45, 60, 50, 12);
    expect(poly.type).toBe("Polygon");
    const ring = poly.coordinates[0];
    expect(ring).toBeDefined();
    expect(ring?.length).toBe(15);
    expect(ring?.[0]).toEqual(ring?.[ring.length - 1]);

    const fc = camerasToGeoJsonFeatureCollection([
      {
        id: "cam_001",
        label: "North Garden Edge",
        lat: 55.7047,
        lng: 13.191,
        heading_deg: 45,
        fov_deg: 60,
        range_m: 50,
        calibration_method: "exif_gps_compass",
        photo_mode: "from_camera",
        lens_offset_deg: 0,
        created_at: "2026-12-12T12:00:00Z",
      },
    ]);
    expect(fc.type).toBe("FeatureCollection");
    expect(fc.features).toHaveLength(2);
    expect(fc.features[0]?.properties.feature_kind).toBe("camera_pin");
    expect(fc.features[1]?.properties.feature_kind).toBe("fov_cone");
  });

  it("estimates horizontal FOV from 35mm focal length", () => {
    const fov = estimateFovFrom35mm(28);
    expect(fov).not.toBeNull();
    expect(fov!).toBeGreaterThan(60);
    expect(fov!).toBeLessThan(70);
    expect(estimateFovFrom35mm(null)).toBeNull();
  });
});

describe("camera-api", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("strips trailing slashes from explicit apiBaseUrl", () => {
    expect(resolveApiBaseUrl("http://localhost:8000/")).toBe("http://localhost:8000");
  });

  it("gracefully falls back to localStorage CRUD when backend is offline", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const created = await registerCamera({
      label: "North Garden Edge",
      lat: 55.7047,
      lng: 13.191,
      heading_deg: 45,
      fov_deg: 60,
      range_m: 50,
      calibration_method: "exif_gps_compass",
      photo_mode: "from_camera",
      lens_offset_deg: 0,
    });
    expect(created.source).toBe("local");
    expect(created.camera.id).toBe("cam_001");

    const listed = await listCameras();
    expect(listed.source).toBe("local");
    expect(listed.cameras).toHaveLength(1);

    const updated = await updateCamera("cam_001", { heading_deg: 120, range_m: 80 });
    expect(updated.camera.heading_deg).toBe(120);
    expect(updated.camera.range_m).toBe(80);

    await deleteCamera("cam_001");
    const afterDelete = await listCameras();
    expect(afterDelete.cameras).toHaveLength(0);
  });

  it("seeds demo coverage cameras on first offline listCameras call", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));

    const seeded = await listCameras();
    expect(seeded.source).toBe("local");
    expect(seeded.cameras.length).toBe(38);
    expect(seeded.cameras[0]?.fov_polygon?.type).toBe("Polygon");

    const jonkopingE4 = seeded.cameras.filter((c) => c.label.startsWith("E4 "));
    expect(jonkopingE4.length).toBe(14);
    for (const cam of jonkopingE4) {
      expect(cam.lat).toBeGreaterThan(57.7);
      expect(cam.lat).toBeLessThan(57.74);
      expect(cam.lng).toBeGreaterThan(14.15);
      expect(cam.lng).toBeLessThan(14.17);

      // Every E4 camera and its entire FOV cone must stay set back and face away from the road
      const ring = cam.fov_polygon?.coordinates[0] ?? [];
      expect(ring.length).toBeGreaterThan(3);
      for (const coord of ring) {
        const [pLng, pLat] = coord;
        if (pLat === undefined || pLng === undefined) continue;
        const minDistToRoadM = Math.min(
          ...E4_JONKOPING_STRETCH.centerline.map(
            ([cLat, cLng]) => bearingAndDistance(pLat, pLng, cLat, cLng).distanceM,
          ),
        );
        expect(minDistToRoadM).toBeGreaterThan(130);
      }
    }
  });
});

describe("e4-corridor", () => {
  it("builds a closed road perimeter offset on both sides of the E4 Jönköping centerline", () => {
    const n = E4_JONKOPING_STRETCH.centerline.length;
    expect(n).toBeGreaterThanOrEqual(20);
    expect(E4_JONKOPING_PERIMETER.westEdge).toHaveLength(n);
    expect(E4_JONKOPING_PERIMETER.eastEdge).toHaveLength(n);
    expect(E4_JONKOPING_PERIMETER.perimeterRing).toHaveLength(2 * n + 1);
    expect(E4_JONKOPING_PERIMETER.perimeterRing[0]).toEqual(
      E4_JONKOPING_PERIMETER.perimeterRing[E4_JONKOPING_PERIMETER.perimeterRing.length - 1],
    );

    // West edge lies west of centerline, east edge lies east of centerline, ~30 m away
    const mid = Math.floor(n / 2);
    const centerPt = E4_JONKOPING_STRETCH.centerline[mid]!;
    const westPt = E4_JONKOPING_PERIMETER.westEdge[mid]!;
    const eastPt = E4_JONKOPING_PERIMETER.eastEdge[mid]!;
    expect(westPt[1]).toBeLessThan(centerPt[1]);
    expect(eastPt[1]).toBeGreaterThan(centerPt[1]);
    expect(
      Math.abs(
        bearingAndDistance(centerPt[0], centerPt[1], westPt[0], westPt[1]).distanceM -
          E4_JONKOPING_STRETCH.perimeterHalfWidthM,
      ),
    ).toBeLessThan(0.5);
    expect(buildRoadPerimeter([]).perimeterRing).toHaveLength(0);
  });
});
