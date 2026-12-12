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
});
