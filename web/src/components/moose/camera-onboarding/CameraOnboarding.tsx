import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  Edit3,
  Eye,
  Info,
  Loader2,
  MapPin,
  Navigation,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Slider } from "@/components/ui/slider";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type {
  CalibrationMethod,
  CameraDraft,
  CameraNode,
  ExifExtractionResult,
  PhotoMode,
} from "@/types/camera";
import {
  checkBackendHealth,
  deleteCamera,
  estimateLensOffsetViaBackend,
  listCameras,
  registerCamera,
  resolveImageUrl,
  updateCamera,
} from "@/lib/camera-api";
import { extractPhotoExif } from "@/lib/camera-exif";
import {
  camerasToGeoJsonFeatureCollection,
  formatCompassCardinal,
  normalizeHeading,
} from "@/lib/camera-geo";
import { E4_JONKOPING_STRETCH } from "@/lib/e4-corridor";
import { CompassDial } from "./CompassDial";
import { SatelliteFovMap } from "./SatelliteFovMap";

export interface CameraOnboardingProps {
  /** Optional explicit FastAPI base URL (e.g. "http://localhost:8000"). Defaults to VITE_MOOSE_WALL_API_URL or Vite proxy. */
  apiBaseUrl?: string | undefined;
  /** Default map center [lat, lng] before EXIF/Geolocation is available. Defaults to Lund, Skåne. */
  defaultCenter?: [number, number] | undefined;
  /** Fired right after a camera is registered or updated. */
  onCameraRegistered?: ((camera: CameraNode) => void) | undefined;
  /** Fired whenever the registered camera list changes. */
  onCamerasChange?: ((cameras: CameraNode[]) => void) | undefined;
}

const DEFAULT_CENTER: [number, number] = E4_JONKOPING_STRETCH.center;

const DEMO_SAMPLES = [
  {
    id: "full",
    title: "Full EXIF",
    subtitle: "GPS + Compass",
    suggestedLabel: "North Garden Edge",
    url: "/samples/north-garden-edge.jpg",
    filename: "north-garden-edge.jpg",
  },
  {
    id: "gps_only",
    title: "GPS Only",
    subtitle: "No compass tag",
    suggestedLabel: "Forest Trail West",
    url: "/samples/forest-trail-west.jpg",
    filename: "forest-trail-west.jpg",
  },
  {
    id: "stripped",
    title: "Stripped EXIF",
    subtitle: "Fallback demo",
    suggestedLabel: "South Barn Driveway",
    url: "/samples/stripped-exif-photo.jpg",
    filename: "stripped-exif-photo.jpg",
  },
] as const;

const CALIBRATION_BADGES: Record<
  CalibrationMethod,
  { label: string; className: string }
> = {
  exif_gps_compass: {
    label: "EXIF GPS + Compass",
    className: "border-primary/30 bg-secondary text-primary",
  },
  exif_gps_manual_heading: {
    label: "EXIF GPS + Manual Aim",
    className: "border-warning/40 bg-warning/10 text-warning",
  },
  geolocation_manual: {
    label: "Browser Geolocation",
    className: "border-location/40 bg-location/10 text-location",
  },
  vision_assisted: {
    label: "Vision AI Assisted",
    className: "border-primary/40 bg-accent text-accent-foreground",
  },
  manual_pin: {
    label: "Manual Map Pin",
    className: "border-border bg-muted text-muted-foreground",
  },
};

function createInitialDraft(center: [number, number]): CameraDraft {
  return {
    label: "",
    lat: center[0],
    lng: center[1],
    baseHeadingDeg: 45,
    heading_deg: 45,
    fov_deg: 60,
    range_m: 50,
    calibration_method: "manual_pin",
    photo_mode: "from_camera",
    lens_offset_deg: 0,
    previewUrl: null,
    exifMeta: null,
  };
}

export const CameraOnboarding: React.FC<CameraOnboardingProps> = ({
  apiBaseUrl,
  defaultCenter = DEFAULT_CENTER,
  onCameraRegistered,
  onCamerasChange,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<CameraDraft>(() =>
    createInitialDraft(defaultCenter),
  );
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [exifResult, setExifResult] = useState<ExifExtractionResult | null>(null);
  const [isParsingExif, setIsParsingExif] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isEstimatingVision, setIsEstimatingVision] = useState(false);
  const [visionNote, setVisionNote] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [pinDropMode, setPinDropMode] = useState(false);
  const [flyToToken, setFlyToToken] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [cameras, setCameras] = useState<CameraNode[]>([]);
  const [storageMode, setStorageMode] = useState<"api" | "local">("local");
  const [visionConfigured, setVisionConfigured] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  const onCamerasChangeRef = useRef(onCamerasChange);
  onCamerasChangeRef.current = onCamerasChange;

  // Initial load: health check + fetch cameras
  useEffect(() => {
    let active = true;
    void (async () => {
      const [health, listRes] = await Promise.all([
        checkBackendHealth(apiBaseUrl),
        listCameras(apiBaseUrl),
      ]);
      if (!active) return;
      setVisionConfigured(health.visionConfigured);
      setStorageMode(listRes.source);
      setCameras(listRes.cameras);
      onCamerasChangeRef.current?.(listRes.cameras);
    })();
    return () => {
      active = false;
    };
  }, [apiBaseUrl]);

  const handleFileSelected = useCallback(
    async (file: File, suggestedLabel?: string) => {
      setIsParsingExif(true);
      setVisionNote(null);
      setUploadedFile(file);
      try {
        const extracted = await extractPhotoExif(file, apiBaseUrl);
        setExifResult(extracted);

        setDraft((prev) => {
          const nextLat = extracted.lat ?? prev.lat;
          const nextLng = extracted.lng ?? prev.lng;
          const nextBaseHeading = extracted.heading_deg ?? prev.baseHeadingDeg;
          const offset = prev.photo_mode === "of_camera" ? prev.lens_offset_deg : 0;
          const nextHeading = normalizeHeading(nextBaseHeading + offset);
          const nextFov = extracted.estimated_fov_deg
            ? Math.round(extracted.estimated_fov_deg)
            : prev.fov_deg;

          return {
            ...prev,
            label: prev.label || suggestedLabel || `Camera #${cameras.length + 1}`,
            lat: nextLat,
            lng: nextLng,
            baseHeadingDeg: nextBaseHeading,
            heading_deg: nextHeading,
            fov_deg: nextFov,
            calibration_method: extracted.calibration_method,
            previewUrl: extracted.preview_data_url ?? prev.previewUrl,
            exifMeta: {
              has_gps: extracted.has_gps,
              has_heading: extracted.has_heading,
              heading_ref: extracted.heading_ref ?? null,
              altitude_m: extracted.altitude_m ?? null,
              focal_length_35mm: extracted.focal_length_35mm ?? null,
              estimated_fov_deg: extracted.estimated_fov_deg ?? null,
              device_model: extracted.device_model ?? null,
              captured_at: extracted.captured_at ?? null,
            },
          };
        });

        if (extracted.has_gps) {
          setFlyToToken((n) => n + 1);
          setPinDropMode(false);
          if (extracted.has_heading) {
            toast.success(
              `Auto-calibrated from EXIF (${extracted.lat?.toFixed(4)}, ${extracted.lng?.toFixed(4)} · ${Math.round(extracted.heading_deg ?? 0)}°). Fine-tune on the map & register.`,
            );
          } else {
            toast.warning(
              "GPS found in EXIF, but no compass heading. Drag the green aim handle on the map to point the FOV cone.",
            );
          }
        } else {
          setPinDropMode(true);
          toast.warning(
            "EXIF GPS was stripped from this photo. Use 'Current Location' or click the satellite map to drop your pin.",
          );
        }
      } finally {
        setIsParsingExif(false);
      }
    },
    [apiBaseUrl, cameras.length],
  );

  const handleLoadDemoSample = async (sample: (typeof DEMO_SAMPLES)[number]) => {
    try {
      const resp = await fetch(sample.url);
      if (!resp.ok) throw new Error("Sample photo not found");
      const blob = await resp.blob();
      const file = new File([blob], sample.filename, { type: "image/jpeg" });
      setDraft((prev) => ({ ...prev, label: "" }));
      await handleFileSelected(file, sample.suggestedLabel);
    } catch {
      toast.error("Could not load demo sample image.");
    }
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast.error("Browser geolocation is not supported on this device.");
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Math.round(pos.coords.latitude * 1e7) / 1e7;
        const lng = Math.round(pos.coords.longitude * 1e7) / 1e7;
        const deviceHeading =
          typeof pos.coords.heading === "number" && Number.isFinite(pos.coords.heading)
            ? normalizeHeading(pos.coords.heading)
            : null;
        setDraft((prev) => ({
          ...prev,
          lat,
          lng,
          baseHeadingDeg: deviceHeading ?? prev.baseHeadingDeg,
          heading_deg:
            deviceHeading !== null
              ? normalizeHeading(
                  deviceHeading +
                    (prev.photo_mode === "of_camera" ? prev.lens_offset_deg : 0),
                )
              : prev.heading_deg,
          calibration_method: "geolocation_manual",
        }));
        setFlyToToken((n) => n + 1);
        setPinDropMode(false);
        setIsLocating(false);
        toast.success(`Location locked via GPS (${lat.toFixed(5)}, ${lng.toFixed(5)}).`);
      },
      (err) => {
        setIsLocating(false);
        toast.warning(
          `Geolocation unavailable (${err.message}). Click the map to drop your pin.`,
        );
        setPinDropMode(true);
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handlePhotoModeChange = (mode: PhotoMode) => {
    setVisionNote(null);
    setDraft((prev) => {
      const offset = mode === "of_camera" ? prev.lens_offset_deg : 0;
      return {
        ...prev,
        photo_mode: mode,
        heading_deg: normalizeHeading(prev.baseHeadingDeg + offset),
      };
    });
  };

  const handleLensOffsetChange = (offsetDeg: number) => {
    setDraft((prev) => ({
      ...prev,
      lens_offset_deg: offsetDeg,
      heading_deg: normalizeHeading(prev.baseHeadingDeg + offsetDeg),
    }));
  };

  const handleDirectHeadingChange = (newHeadingDeg: number) => {
    const norm = normalizeHeading(newHeadingDeg);
    setDraft((prev) => ({
      ...prev,
      heading_deg: norm,
      baseHeadingDeg:
        prev.photo_mode === "of_camera"
          ? normalizeHeading(norm - prev.lens_offset_deg)
          : norm,
    }));
  };

  const handleEstimateVisionOffset = async () => {
    if (!uploadedFile) {
      toast.warning("Upload a photo of your camera first.");
      return;
    }
    setIsEstimatingVision(true);
    setVisionNote(null);
    try {
      const res = await estimateLensOffsetViaBackend(uploadedFile, apiBaseUrl);
      if (res.offset_deg !== null) {
        const estimatedOffset = res.offset_deg;
        setDraft((prev) => ({
          ...prev,
          lens_offset_deg: estimatedOffset,
          heading_deg: normalizeHeading(prev.baseHeadingDeg + estimatedOffset),
          calibration_method: "vision_assisted",
        }));
        setVisionNote(
          `Estimated ${estimatedOffset > 0 ? "+" : ""}${estimatedOffset}° (${res.confidence ?? "medium"} confidence): ${res.reasoning}`,
        );
        toast.success(`Vision AI estimated lens offset: ${estimatedOffset}°`);
      } else {
        setVisionNote(res.reasoning);
        toast.warning(res.reasoning);
      }
    } finally {
      setIsEstimatingVision(false);
    }
  };

  const handleResetDraft = () => {
    setDraft(createInitialDraft(defaultCenter));
    setUploadedFile(null);
    setExifResult(null);
    setEditingId(null);
    setVisionNote(null);
    setPinDropMode(false);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = draft.label.trim() || `Camera #${cameras.length + 1}`;
    setIsSaving(true);
    try {
      const payload = {
        label,
        lat: draft.lat,
        lng: draft.lng,
        heading_deg: draft.heading_deg,
        fov_deg: draft.fov_deg,
        range_m: draft.range_m,
        calibration_method: draft.calibration_method,
        photo_mode: draft.photo_mode,
        lens_offset_deg: draft.photo_mode === "of_camera" ? draft.lens_offset_deg : 0,
        reference_image_data_url: draft.previewUrl,
        exif_meta: draft.exifMeta,
      };

      if (editingId) {
        const res = await updateCamera(editingId, payload, apiBaseUrl, uploadedFile);
        const nextList = cameras.map((c) => (c.id === editingId ? res.camera : c));
        setCameras(nextList);
        setStorageMode(res.source);
        onCameraRegistered?.(res.camera);
        onCamerasChangeRef.current?.(nextList);
        toast.success(`Updated "${res.camera.label}" (${res.camera.id}).`);
        setEditingId(null);
      } else {
        const res = await registerCamera(payload, apiBaseUrl);
        const nextList = [...cameras, res.camera];
        setCameras(nextList);
        setStorageMode(res.source);
        onCameraRegistered?.(res.camera);
        onCamerasChangeRef.current?.(nextList);
        toast.success(
          `Registered "${res.camera.label}" (${res.camera.id}) onto the Moose Wall network.`,
        );
      }
      handleResetDraft();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save camera.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditCamera = (cam: CameraNode) => {
    setEditingId(cam.id);
    setUploadedFile(null);
    setExifResult(null);
    setVisionNote(null);
    setPinDropMode(false);
    setDraft({
      label: cam.label,
      lat: cam.lat,
      lng: cam.lng,
      baseHeadingDeg: normalizeHeading(cam.heading_deg - (cam.lens_offset_deg || 0)),
      heading_deg: cam.heading_deg,
      fov_deg: cam.fov_deg,
      range_m: cam.range_m,
      calibration_method: cam.calibration_method,
      photo_mode: cam.photo_mode ?? "from_camera",
      lens_offset_deg: cam.lens_offset_deg ?? 0,
      previewUrl: resolveImageUrl(cam.reference_image, apiBaseUrl),
      exifMeta: cam.exif_meta ?? null,
    });
    setFlyToToken((n) => n + 1);
  };

  const handleDeleteCamera = async (cameraId: string) => {
    const res = await deleteCamera(cameraId, apiBaseUrl);
    const nextList = cameras.filter((c) => c.id !== cameraId);
    setCameras(nextList);
    setStorageMode(res.source);
    onCamerasChangeRef.current?.(nextList);
    if (editingId === cameraId) handleResetDraft();
    toast.info(`Removed camera ${cameraId}.`);
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(cameras, null, 2));
      setCopiedJson(true);
      toast.success("Copied camera JSON to clipboard.");
      window.setTimeout(() => setCopiedJson(false), 2000);
    } catch {
      toast.error("Clipboard write failed.");
    }
  };

  const handleDownloadGeoJson = () => {
    const fc = camerasToGeoJsonFeatureCollection(cameras);
    const blob = new Blob([JSON.stringify(fc, null, 2)], {
      type: "application/geo+json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "moose-wall-cameras.geojson";
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeBadge = CALIBRATION_BADGES[draft.calibration_method];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6">
      {/* Main 2-Column Onboarding Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* LEFT COLUMN: Photo Upload + EXIF + Calibration Form */}
        <Card className="lg:col-span-5">
          <CardHeader className="pb-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base">
                  <Camera className="h-4 w-4 text-primary" />
                  {editingId
                    ? `Edit Camera (${editingId})`
                    : "1. Upload Reference Photo"}
                </CardTitle>
                <CardDescription className="text-xs">
                  Hold your phone by the camera and snap a photo — GPS and compass
                  heading are extracted automatically.
                </CardDescription>
              </div>
              <Badge
                variant="outline"
                className={`shrink-0 text-[11px] ${activeBadge.className}`}
              >
                {activeBadge.label}
              </Badge>
            </div>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-4">
              {/* Photo Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-xl border-2 border-dashed transition ${
                  dragActive
                    ? "border-primary bg-secondary"
                    : "border-border bg-muted/40 hover:border-primary/60 hover:bg-secondary/50"
                } ${draft.previewUrl ? "h-40" : "h-36"}`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleFileSelected(file);
                    e.target.value = "";
                  }}
                />

                {draft.previewUrl ? (
                  <>
                    <img
                      src={draft.previewUrl}
                      alt="Camera reference preview"
                      className="h-full w-full object-cover transition group-hover:opacity-80"
                    />
                    <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-linear-to-t from-background/95 via-background/60 to-transparent px-3 py-2 text-xs text-foreground">
                      <span className="font-medium">
                        {isParsingExif
                          ? "Extracting EXIF..."
                          : "Click or drop to replace photo"}
                      </span>
                      {draft.exifMeta?.device_model && (
                        <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px]">
                          {draft.exifMeta.device_model}
                        </span>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 px-4 text-center">
                    {isParsingExif ? (
                      <Loader2 className="h-7 w-7 animate-spin text-primary" />
                    ) : (
                      <Upload className="h-7 w-7 text-primary transition group-hover:scale-105" />
                    )}
                    <span className="text-sm font-medium text-foreground">
                      {isParsingExif
                        ? "Reading GPS & compass EXIF..."
                        : "Drop a phone photo or tap to upload"}
                    </span>
                    <span className="text-[11px] text-muted-foreground">
                      Supports JPEG, PNG, WebP &amp; iPhone HEIC
                    </span>
                  </div>
                )}
              </div>

              {/* 1-Click Demo Sample Photos */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Quick Demo Photos (Real EXIF)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {DEMO_SAMPLES.map((sample) => (
                    <Button
                      key={sample.id}
                      type="button"
                      variant="outline"
                      onClick={() => void handleLoadDemoSample(sample)}
                      className="h-auto flex-col items-start gap-0.5 px-2.5 py-2 text-left"
                    >
                      <span className="text-xs font-semibold text-foreground">
                        {sample.title}
                      </span>
                      <span className="text-[10px] font-normal text-muted-foreground">
                        {sample.subtitle}
                      </span>
                    </Button>
                  ))}
                </div>
              </div>

              {/* EXIF Telemetry Summary */}
              {exifResult && (
                <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-secondary/40 p-2.5 text-xs">
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">
                      EXIF GPS
                    </div>
                    <div
                      className={`font-semibold ${
                        exifResult.has_gps ? "text-primary" : "text-warning"
                      }`}
                    >
                      {exifResult.has_gps ? "Detected" : "Missing"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">
                      Compass
                    </div>
                    <div
                      className={`font-semibold ${
                        exifResult.has_heading ? "text-primary" : "text-warning"
                      }`}
                    >
                      {exifResult.has_heading
                        ? `${Math.round(exifResult.heading_deg ?? 0)}° ${exifResult.heading_ref ?? ""}`
                        : "Manual aim"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-muted-foreground">
                      Lens FOV
                    </div>
                    <div className="font-semibold text-foreground">
                      {exifResult.estimated_fov_deg
                        ? `~${Math.round(exifResult.estimated_fov_deg)}° (${exifResult.focal_length_35mm}mm)`
                        : "60° default"}
                    </div>
                  </div>
                </div>
              )}

              {/* Graceful Fallback Controls */}
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleUseCurrentLocation}
                  disabled={isLocating}
                  className="w-full"
                >
                  {isLocating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Navigation className="h-3.5 w-3.5" />
                  )}
                  Current Location
                </Button>

                <Button
                  type="button"
                  variant={pinDropMode ? "default" : "secondary"}
                  size="sm"
                  onClick={() => setPinDropMode((v) => !v)}
                  className={
                    pinDropMode
                      ? "w-full bg-warning text-warning-foreground hover:bg-warning/90"
                      : "w-full"
                  }
                >
                  <MapPin className="h-3.5 w-3.5" />
                  {pinDropMode ? "Tap Map to Place..." : "Drop Pin on Map"}
                </Button>
              </div>

              <Separator />

              {/* Photo Perspective Mode (From Camera View vs Photo of Camera) */}
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Label className="text-xs font-medium text-foreground">
                    Photo Perspective
                  </Label>
                  <Tabs
                    value={draft.photo_mode}
                    onValueChange={(val) =>
                      handlePhotoModeChange(val as PhotoMode)
                    }
                  >
                    <TabsList className="h-8">
                      <TabsTrigger value="from_camera" className="px-2.5 text-xs">
                        From Camera View
                      </TabsTrigger>
                      <TabsTrigger value="of_camera" className="px-2.5 text-xs">
                        Photo of Camera
                      </TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                {draft.photo_mode === "of_camera" && (
                  <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-secondary/45 p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">
                        Lens Angle Offset vs Phone
                      </span>
                      <span className="font-mono font-semibold text-primary">
                        {draft.lens_offset_deg > 0 ? "+" : ""}
                        {Math.round(draft.lens_offset_deg)}°
                      </span>
                    </div>
                    <Slider
                      min={-180}
                      max={180}
                      step={5}
                      value={[draft.lens_offset_deg]}
                      onValueChange={(vals) => {
                        const v = vals[0];
                        if (v !== undefined) handleLensOffsetChange(v);
                      }}
                    />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] text-muted-foreground">
                        -90° Left · 0° Away · +90° Right · ±180° Facing You
                      </span>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleEstimateVisionOffset()}
                        disabled={isEstimatingVision || !uploadedFile}
                        className="h-7 shrink-0 px-2.5 text-[11px]"
                      >
                        {isEstimatingVision ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Sparkles className="h-3 w-3 text-primary" />
                        )}
                        {visionConfigured ? "Estimate with AI" : "AI Angle (Optional)"}
                      </Button>
                    </div>
                    {visionNote && (
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        {visionNote}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Camera Label & Calibration Controls */}
              <div className="flex flex-col gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="camera-label-input" className="text-xs">
                    Camera Label
                  </Label>
                  <Input
                    id="camera-label-input"
                    type="text"
                    value={draft.label}
                    onChange={(e) =>
                      setDraft((p) => ({ ...p, label: e.target.value }))
                    }
                    placeholder="e.g., North Garden Edge"
                  />
                </div>

                {/* Compass Dial + Sliders */}
                <div className="flex flex-col items-center gap-4 rounded-xl border border-border bg-muted/35 p-3.5 sm:flex-row">
                  <CompassDial
                    headingDeg={draft.heading_deg}
                    fovDeg={draft.fov_deg}
                    onChange={handleDirectHeadingChange}
                  />

                  <div className="flex w-full flex-1 flex-col gap-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1 font-medium text-foreground">
                          <Compass className="h-3.5 w-3.5 text-primary" />
                          Heading
                        </span>
                        <span className="font-mono font-semibold text-primary">
                          {Math.round(draft.heading_deg)}°{" "}
                          {formatCompassCardinal(draft.heading_deg)}
                        </span>
                      </div>
                      <Slider
                        min={0}
                        max={359}
                        step={1}
                        value={[Math.round(draft.heading_deg)]}
                        onValueChange={(vals) => {
                          const v = vals[0];
                          if (v !== undefined) handleDirectHeadingChange(v);
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1 font-medium text-foreground">
                          <Eye className="h-3.5 w-3.5 text-primary" />
                          Field of View
                        </span>
                        <span className="font-mono text-foreground">
                          {draft.fov_deg}°
                        </span>
                      </div>
                      <Slider
                        min={20}
                        max={130}
                        step={1}
                        value={[draft.fov_deg]}
                        onValueChange={(vals) => {
                          const v = vals[0];
                          if (v !== undefined) {
                            setDraft((p) => ({ ...p, fov_deg: v }));
                          }
                        }}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-foreground">
                          Detection Range
                        </span>
                        <span className="font-mono text-foreground">
                          {draft.range_m} m
                        </span>
                      </div>
                      <Slider
                        min={10}
                        max={150}
                        step={5}
                        value={[draft.range_m]}
                        onValueChange={(vals) => {
                          const v = vals[0];
                          if (v !== undefined) {
                            setDraft((p) => ({ ...p, range_m: v }));
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Primary Action Bar */}
              <div className="flex items-center gap-2 pt-1">
                <Button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1"
                  size="lg"
                >
                  {isSaving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {editingId ? "Save Camera Changes" : "Register Camera"}
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={handleResetDraft}
                  title="Reset form"
                  className="h-10 w-10"
                >
                  <RotateCcw className="h-4 w-4" />
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* RIGHT COLUMN: Interactive Satellite Map Preview */}
        <div className="flex flex-col gap-3 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div>
              <h2 className="text-base font-semibold text-foreground">
                2. Satellite FOV Preview &amp; Fine-Tuning
              </h2>
              <p className="text-xs text-muted-foreground">
                Drag the <span className="font-medium text-primary">camera pin</span> to
                reposition, or drag the{" "}
                <span className="font-medium text-primary">cone tip handle</span> to
                rotate direction &amp; resize range.
              </p>
            </div>
            <Badge variant="outline" className="gap-1.5 bg-card text-[11px]">
              <span
                className={`h-2 w-2 rounded-full ${
                  storageMode === "api" ? "bg-emerald-500" : "bg-warning"
                }`}
              />
              {storageMode === "api" ? "FastAPI Synced" : "Local Browser Mode"}
            </Badge>
          </div>

          <div className="min-h-[480px] flex-1">
            <SatelliteFovMap
              lat={draft.lat}
              lng={draft.lng}
              headingDeg={draft.heading_deg}
              fovDeg={draft.fov_deg}
              rangeM={draft.range_m}
              cameraLabel={draft.label || "New Camera"}
              registeredCameras={cameras}
              editingCameraId={editingId}
              pinDropMode={pinDropMode}
              flyToToken={flyToToken}
              onPositionChange={(lat, lng) => {
                setDraft((prev) => ({
                  ...prev,
                  lat,
                  lng,
                  calibration_method:
                    prev.calibration_method === "exif_gps_compass" ||
                    prev.calibration_method === "exif_gps_manual_heading"
                      ? prev.calibration_method
                      : "manual_pin",
                }));
                setPinDropMode(false);
              }}
              onHeadingRangeChange={(headingDeg, rangeM) => {
                setDraft((prev) => ({
                  ...prev,
                  heading_deg: headingDeg,
                  baseHeadingDeg:
                    prev.photo_mode === "of_camera"
                      ? normalizeHeading(headingDeg - prev.lens_offset_deg)
                      : headingDeg,
                  range_m: rangeM,
                }));
              }}
              onSelectRegisteredCamera={handleEditCamera}
              onTogglePinDropMode={() => setPinDropMode((v) => !v)}
            />
          </div>
        </div>
      </div>

      {/* BOTTOM SECTION: Registered Camera Network */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="text-base">
              Registered Moose Wall Cameras ({cameras.length})
            </CardTitle>
            <CardDescription className="text-xs">
              Saved cameras and GeoJSON FOV cones synced with the Moose Wall backend
              for wildlife detection projection &amp; geofencing.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleCopyJson()}
              disabled={cameras.length === 0}
            >
              {copiedJson ? (
                <Check className="h-3.5 w-3.5 text-primary" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copiedJson ? "Copied" : "Copy JSON"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleDownloadGeoJson}
              disabled={cameras.length === 0}
            >
              <Download className="h-3.5 w-3.5" />
              Export GeoJSON
            </Button>
          </div>
        </CardHeader>

        <CardContent>
          {cameras.length === 0 ? (
            <div className="flex items-center gap-3 rounded-xl border border-dashed border-border bg-muted/35 p-6 text-sm text-muted-foreground">
              <Info className="h-5 w-5 shrink-0 text-primary" />
              <span>
                No cameras registered yet. Upload a phone photo (or click{" "}
                <strong className="text-foreground">Full EXIF</strong> above) to
                calibrate your first camera in seconds.
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {cameras.map((cam) => {
                const badge = CALIBRATION_BADGES[cam.calibration_method];
                const thumb = resolveImageUrl(cam.reference_image, apiBaseUrl);
                return (
                  <div
                    key={cam.id}
                    className={`flex gap-3 rounded-xl border p-3 transition ${
                      editingId === cam.id
                        ? "border-primary bg-secondary/60"
                        : "border-border bg-background hover:border-primary/40"
                    }`}
                  >
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={cam.label}
                        className="h-20 w-20 shrink-0 rounded-lg border border-border object-cover"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
                        <Camera className="h-6 w-6" />
                      </div>
                    )}

                    <div className="flex min-w-0 flex-1 flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-foreground">
                            {cam.label}
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                            {cam.id}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                          {cam.lat.toFixed(5)}, {cam.lng.toFixed(5)}
                        </div>
                        <div className="mt-1 text-xs text-foreground">
                          {Math.round(cam.heading_deg)}°{" "}
                          {formatCompassCardinal(cam.heading_deg)} · {cam.fov_deg}° FOV ·{" "}
                          {cam.range_m}m
                        </div>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <Badge
                          variant="outline"
                          className={`truncate text-[10px] ${badge.className}`}
                        >
                          {badge.label}
                        </Badge>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => handleEditCamera(cam)}
                            className="h-7 w-7 text-muted-foreground hover:text-primary"
                            title="Edit camera"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            onClick={() => void handleDeleteCamera(cam.id)}
                            className="h-7 w-7 text-muted-foreground hover:text-destructive"
                            title="Delete camera"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};
