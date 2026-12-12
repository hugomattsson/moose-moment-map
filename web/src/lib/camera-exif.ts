import exifr from "exifr";
import type { CalibrationMethod, ExifExtractionResult } from "@/types/camera";
import { estimateFovFrom35mm, normalizeHeading } from "@/lib/camera-geo";
import { extractExifViaBackend } from "@/lib/camera-api";

function isHeicFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return (
    lower.endsWith(".heic") ||
    lower.endsWith(".heif") ||
    file.type === "image/heic" ||
    file.type === "image/heif"
  );
}

/** Downscale a browser-renderable image file into a compact JPEG data URL for persistence/preview. */
export async function createCompactPreviewDataUrl(
  file: File,
  maxDimension = 960,
): Promise<string | null> {
  if (isHeicFile(file)) return null;
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch {
        URL.revokeObjectURL(objectUrl);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

/**
 * Extract GPS, compass heading, and focal-length FOV from a user-uploaded photo.
 * Runs instantaneously in-browser via `exifr`, and transparently falls back to the
 * FastAPI Pillow/pillow-heif endpoint for HEIC or images where client parsing fails.
 */
export async function extractPhotoExif(
  file: File,
  apiBaseUrl?: string,
): Promise<ExifExtractionResult> {
  const heic = isHeicFile(file);

  if (heic) {
    const backend = await extractExifViaBackend(file, apiBaseUrl, true);
    if (backend) return backend;
  }

  try {
    const raw = (await exifr.parse(file, {
      gps: true,
      tiff: true,
      exif: true,
      pick: [
        "latitude",
        "longitude",
        "GPSLatitude",
        "GPSLongitude",
        "GPSImgDirection",
        "GPSImgDirectionRef",
        "GPSAltitude",
        "FocalLengthIn35mmFormat",
        "FocalLengthIn35mmFilm",
        "Make",
        "Model",
        "DateTimeOriginal",
      ],
    })) as Record<string, unknown> | null;

    const rawLat = raw?.["latitude"];
    const lat =
      typeof rawLat === "number" && Number.isFinite(rawLat)
        ? Math.round(rawLat * 1e7) / 1e7
        : null;

    const rawLng = raw?.["longitude"];
    const lng =
      typeof rawLng === "number" && Number.isFinite(rawLng)
        ? Math.round(rawLng * 1e7) / 1e7
        : null;

    const rawGpsDir = raw?.["GPSImgDirection"];
    const rawDir =
      typeof rawGpsDir === "number" && Number.isFinite(rawGpsDir)
        ? normalizeHeading(rawGpsDir)
        : null;

    const rawHeadingRef = raw?.["GPSImgDirectionRef"];
    const headingRef =
      typeof rawHeadingRef === "string" ? rawHeadingRef.trim() : null;

    const rawAlt = raw?.["GPSAltitude"];
    const altitudeM =
      typeof rawAlt === "number" && Number.isFinite(rawAlt)
        ? Math.round(rawAlt * 10) / 10
        : null;

    const focalRaw = raw?.["FocalLengthIn35mmFormat"] ?? raw?.["FocalLengthIn35mmFilm"];
    const focal35mm =
      typeof focalRaw === "number" && Number.isFinite(focalRaw) && focalRaw > 0
        ? Math.round(focalRaw * 10) / 10
        : null;

    const rawMake = raw?.["Make"];
    const rawModel = raw?.["Model"];
    const make = typeof rawMake === "string" ? rawMake.trim() : "";
    const model = typeof rawModel === "string" ? rawModel.trim() : "";
    let deviceModel: string | null = null;
    if (make && model) {
      deviceModel = model.toLowerCase().startsWith(make.toLowerCase())
        ? model
        : `${make} ${model}`;
    } else if (model || make) {
      deviceModel = model || make;
    }

    const dt = raw?.["DateTimeOriginal"];
    const capturedAt =
      dt instanceof Date
        ? dt.toISOString()
        : typeof dt === "string"
          ? dt
          : null;

    const hasGps = lat !== null && lng !== null;
    const hasHeading = rawDir !== null;

    let calibrationMethod: CalibrationMethod = "manual_pin";
    if (hasGps && hasHeading) calibrationMethod = "exif_gps_compass";
    else if (hasGps) calibrationMethod = "exif_gps_manual_heading";

    const previewDataUrl = await createCompactPreviewDataUrl(file);

    return {
      has_gps: hasGps,
      has_heading: hasHeading,
      lat,
      lng,
      heading_deg: rawDir,
      heading_ref: headingRef,
      altitude_m: altitudeM,
      focal_length_35mm: focal35mm,
      estimated_fov_deg: estimateFovFrom35mm(focal35mm),
      device_model: deviceModel,
      captured_at: capturedAt,
      calibration_method: calibrationMethod,
      preview_data_url: previewDataUrl,
      source: "client_exifr",
    };
  } catch {
    const backend = await extractExifViaBackend(file, apiBaseUrl, true);
    if (backend) return backend;

    const previewDataUrl = await createCompactPreviewDataUrl(file);
    return {
      has_gps: false,
      has_heading: false,
      lat: null,
      lng: null,
      heading_deg: null,
      heading_ref: null,
      altitude_m: null,
      focal_length_35mm: null,
      estimated_fov_deg: null,
      device_model: null,
      captured_at: null,
      calibration_method: "manual_pin",
      preview_data_url: previewDataUrl,
      source: "client_exifr",
    };
  }
}
