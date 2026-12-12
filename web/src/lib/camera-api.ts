import type {
  CameraCreatePayload,
  CameraNode,
  ExifExtractionResult,
  VisionOffsetEstimate,
} from "@/types/camera";
import { buildFovConeGeoJson, normalizeHeading } from "@/lib/camera-geo";
import { buildDemoCameras } from "@/lib/demo-cameras";

const LOCAL_STORAGE_KEY = "moose_wall_cameras_v3";

function isJsonResponse(resp: Response): boolean {
  const ct = resp.headers.get("content-type") ?? "";
  return ct.includes("application/json");
}

export function resolveApiBaseUrl(explicit?: string): string {
  if (explicit !== undefined) return explicit.replace(/\/$/, "");
  const env = import.meta.env as Record<string, string | undefined>;
  const mooseWallUrl = env["VITE_MOOSE_WALL_API_URL"];
  if (mooseWallUrl) return mooseWallUrl.replace(/\/$/, "");
  const legacyUrl = env["VITE_API_URL"];
  if (legacyUrl) return legacyUrl.replace(/\/$/, "");
  // Empty string uses Vite's dev proxy (/api/cameras, /api/health, /api/geo -> http://127.0.0.1:8000)
  return "";
}

function readLocalCameras(): CameraNode[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CameraNode[]) : [];
  } catch {
    return [];
  }
}

function readOrSeedLocalCameras(): CameraNode[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw === null) {
      const seeded = buildDemoCameras();
      writeLocalCameras(seeded);
      return seeded;
    }
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CameraNode[]) : [];
  } catch {
    return buildDemoCameras();
  }
}

function writeLocalCameras(cameras: CameraNode[]): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(cameras));
  } catch {
    // Ignore storage quota issues when storing large previews locally
  }
}

function nextLocalId(existing: CameraNode[]): string {
  let maxNum = 0;
  for (const cam of existing) {
    const m = /^cam_(\d+)$/.exec(cam.id);
    if (m?.[1]) maxNum = Math.max(maxNum, Number(m[1]));
  }
  return `cam_${String(maxNum + 1).padStart(3, "0")}`;
}

export async function checkBackendHealth(
  apiBaseUrl?: string,
): Promise<{ online: boolean; visionConfigured: boolean }> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  try {
    const resp = await fetch(`${base}/api/health`, {
      signal: AbortSignal.timeout(2500),
    });
    if (!resp.ok || !isJsonResponse(resp)) {
      return { online: false, visionConfigured: false };
    }
    const data = (await resp.json()) as {
      status?: string;
      vision_configured?: boolean;
    };
    return {
      online: data.status === "ok",
      visionConfigured: Boolean(data.vision_configured),
    };
  } catch {
    return { online: false, visionConfigured: false };
  }
}

export async function extractExifViaBackend(
  file: File,
  apiBaseUrl?: string,
  includePreview = false,
): Promise<ExifExtractionResult | null> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  const form = new FormData();
  form.append("file", file);
  try {
    const resp = await fetch(
      `${base}/api/cameras/extract-exif?include_preview=${includePreview ? "true" : "false"}`,
      { method: "POST", body: form },
    );
    if (!resp.ok || !isJsonResponse(resp)) return null;
    const data = (await resp.json()) as Omit<ExifExtractionResult, "source">;
    return { ...data, source: "backend_pillow" };
  } catch {
    return null;
  }
}

export async function estimateLensOffsetViaBackend(
  file: File,
  apiBaseUrl?: string,
): Promise<VisionOffsetEstimate> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  const form = new FormData();
  form.append("file", file);
  try {
    const resp = await fetch(`${base}/api/cameras/estimate-lens-offset`, {
      method: "POST",
      body: form,
    });
    if (!resp.ok || !isJsonResponse(resp)) {
      return {
        supported: false,
        offset_deg: null,
        confidence: null,
        reasoning: `Backend returned HTTP ${resp.status}`,
      };
    }
    return (await resp.json()) as VisionOffsetEstimate;
  } catch {
    return {
      supported: false,
      offset_deg: null,
      confidence: null,
      reasoning:
        "Backend API is offline. Start FastAPI (uvicorn moose_wall.api:app --port 8000) or adjust the lens angle slider manually.",
    };
  }
}

export async function listCameras(
  apiBaseUrl?: string,
): Promise<{ cameras: CameraNode[]; source: "api" | "local" }> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  try {
    const resp = await fetch(`${base}/api/cameras`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok || !isJsonResponse(resp)) throw new Error(`HTTP ${resp.status}`);
    const cameras = (await resp.json()) as CameraNode[];
    writeLocalCameras(cameras);
    return { cameras, source: "api" };
  } catch {
    return { cameras: readOrSeedLocalCameras(), source: "local" };
  }
}

export async function registerCamera(
  payload: CameraCreatePayload,
  apiBaseUrl?: string,
): Promise<{ camera: CameraNode; source: "api" | "local" }> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  try {
    const resp = await fetch(`${base}/api/cameras`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!resp.ok || !isJsonResponse(resp)) {
      const detail = await resp.text();
      throw new Error(detail || `HTTP ${resp.status}`);
    }
    const camera = (await resp.json()) as CameraNode;
    const local = readLocalCameras().filter((c) => c.id !== camera.id);
    writeLocalCameras([...local, camera]);
    return { camera, source: "api" };
  } catch {
    const existing = readLocalCameras();
    const camera: CameraNode = {
      id: nextLocalId(existing),
      label: payload.label,
      lat: Math.round(payload.lat * 1e7) / 1e7,
      lng: Math.round(payload.lng * 1e7) / 1e7,
      heading_deg: normalizeHeading(payload.heading_deg),
      fov_deg: payload.fov_deg,
      range_m: payload.range_m,
      calibration_method: payload.calibration_method,
      photo_mode: payload.photo_mode,
      lens_offset_deg: payload.lens_offset_deg,
      reference_image: payload.reference_image_data_url ?? null,
      exif_meta: payload.exif_meta ?? null,
      created_at: new Date().toISOString(),
      fov_polygon: buildFovConeGeoJson(
        payload.lat,
        payload.lng,
        payload.heading_deg,
        payload.fov_deg,
        payload.range_m,
      ),
    };
    writeLocalCameras([...existing, camera]);
    return { camera, source: "local" };
  }
}

export async function uploadCameraImage(
  cameraId: string,
  file: File,
  apiBaseUrl?: string,
): Promise<CameraNode | null> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  const form = new FormData();
  form.append("file", file);
  try {
    const resp = await fetch(
      `${base}/api/cameras/${encodeURIComponent(cameraId)}/image`,
      { method: "POST", body: form },
    );
    if (!resp.ok || !isJsonResponse(resp)) return null;
    const updated = (await resp.json()) as CameraNode;
    const existing = readLocalCameras();
    writeLocalCameras(existing.map((c) => (c.id === cameraId ? updated : c)));
    return updated;
  } catch {
    return null;
  }
}

export async function updateCamera(
  cameraId: string,
  patch: Partial<CameraCreatePayload>,
  apiBaseUrl?: string,
  replacementFile?: File | null,
): Promise<{ camera: CameraNode; source: "api" | "local" }> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  try {
    const resp = await fetch(
      `${base}/api/cameras/${encodeURIComponent(cameraId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      },
    );
    if (!resp.ok || !isJsonResponse(resp)) throw new Error(`HTTP ${resp.status}`);
    let camera = (await resp.json()) as CameraNode;
    if (replacementFile) {
      const withImg = await uploadCameraImage(cameraId, replacementFile, apiBaseUrl);
      if (withImg) camera = withImg;
    }
    const existing = readLocalCameras();
    writeLocalCameras(existing.map((c) => (c.id === cameraId ? camera : c)));
    return { camera, source: "api" };
  } catch {
    const existing = readLocalCameras();
    const current = existing.find((c) => c.id === cameraId);
    if (!current) throw new Error(`Camera ${cameraId} not found`);
    const merged: CameraNode = {
      ...current,
      ...patch,
      heading_deg:
        patch.heading_deg !== undefined
          ? normalizeHeading(patch.heading_deg)
          : current.heading_deg,
      reference_image:
        patch.reference_image_data_url !== undefined
          ? patch.reference_image_data_url
          : current.reference_image,
    };
    merged.fov_polygon = buildFovConeGeoJson(
      merged.lat,
      merged.lng,
      merged.heading_deg,
      merged.fov_deg,
      merged.range_m,
    );
    writeLocalCameras(existing.map((c) => (c.id === cameraId ? merged : c)));
    return { camera: merged, source: "local" };
  }
}

export async function deleteCamera(
  cameraId: string,
  apiBaseUrl?: string,
): Promise<{ source: "api" | "local" }> {
  const base = resolveApiBaseUrl(apiBaseUrl);
  try {
    const resp = await fetch(
      `${base}/api/cameras/${encodeURIComponent(cameraId)}`,
      { method: "DELETE" },
    );
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    writeLocalCameras(readLocalCameras().filter((c) => c.id !== cameraId));
    return { source: "api" };
  } catch {
    writeLocalCameras(readLocalCameras().filter((c) => c.id !== cameraId));
    return { source: "local" };
  }
}

export function resolveImageUrl(
  referenceImage: string | null | undefined,
  apiBaseUrl?: string,
): string | null {
  if (!referenceImage) return null;
  if (
    referenceImage.startsWith("data:") ||
    referenceImage.startsWith("http://") ||
    referenceImage.startsWith("https://")
  ) {
    return referenceImage;
  }
  const base = resolveApiBaseUrl(apiBaseUrl);
  return `${base}${referenceImage}`;
}
