export type CalibrationMethod =
  | "exif_gps_compass"
  | "exif_gps_manual_heading"
  | "geolocation_manual"
  | "manual_pin"
  | "vision_assisted";

export type PhotoMode = "from_camera" | "of_camera";

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface ExifMetadata {
  has_gps: boolean;
  has_heading: boolean;
  heading_ref?: string | null | undefined;
  altitude_m?: number | null | undefined;
  focal_length_35mm?: number | null | undefined;
  estimated_fov_deg?: number | null | undefined;
  device_model?: string | null | undefined;
  captured_at?: string | null | undefined;
}

export interface ExifExtractionResult extends ExifMetadata {
  lat: number | null;
  lng: number | null;
  heading_deg: number | null;
  calibration_method: CalibrationMethod;
  preview_data_url?: string | null | undefined;
  source: "client_exifr" | "backend_pillow";
}

export interface VisionOffsetEstimate {
  supported: boolean;
  provider?: string | undefined;
  offset_deg: number | null;
  confidence: string | null;
  reasoning: string;
}

export interface CameraNode {
  id: string;
  label: string;
  lat: number;
  lng: number;
  heading_deg: number;
  fov_deg: number;
  range_m: number;
  calibration_method: CalibrationMethod;
  photo_mode: PhotoMode;
  lens_offset_deg: number;
  reference_image?: string | null | undefined;
  exif_meta?: ExifMetadata | null | undefined;
  created_at: string;
  fov_polygon?: GeoJsonPolygon | undefined;
}

export interface CameraCreatePayload {
  label: string;
  lat: number;
  lng: number;
  heading_deg: number;
  fov_deg: number;
  range_m: number;
  calibration_method: CalibrationMethod;
  photo_mode: PhotoMode;
  lens_offset_deg: number;
  reference_image_data_url?: string | null | undefined;
  exif_meta?: ExifMetadata | null | undefined;
}

export interface CameraDraft {
  label: string;
  lat: number;
  lng: number;
  /** Raw phone/base compass heading before applying lens_offset_deg */
  baseHeadingDeg: number;
  /** Effective camera viewing direction = normalize(baseHeadingDeg + lensOffsetDeg) */
  heading_deg: number;
  fov_deg: number;
  range_m: number;
  calibration_method: CalibrationMethod;
  photo_mode: PhotoMode;
  lens_offset_deg: number;
  previewUrl: string | null;
  exifMeta: ExifMetadata | null;
}
