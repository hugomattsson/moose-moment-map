"""FastAPI backend for the Invisible Moose Wall Svelte web UI.

Run with:
    .venv/bin/uvicorn api.server:app --host 127.0.0.1 --port 8000 --reload
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from moose_wall.detector import MegaDetectorBackend, WildlifeTracker
from moose_wall.road import (
    DEFAULT_FALLBACK_ROAD,
    SAMPLE_ROAD_PRESETS,
    RoadCorridorZone,
    auto_detect_road_polygon,
    load_camera_zones,
    save_camera_zone,
)

REPO_ROOT = Path(__file__).resolve().parents[1]
RAW_DIR = REPO_ROOT / "data" / "raw"
ZONES_FILE = REPO_ROOT / "data" / "camera_zones.json"
DIST_DIR = REPO_ROOT / "web" / "dist"

FRIENDLY_NAMES: dict[str, str] = {
    "moose_1_road_jeep.jpg": "Highway & Jeep",
    "moose_2_gravel_crossing.jpg": "Gravel Road Crossing",
    "moose_3_dusk_shoulder.jpg": "Dusk Forest Shoulder",
}

app = FastAPI(title="Invisible Moose Wall API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Cache MegaDetector backends by model filename so switching photos/sliders is instant.
_BACKEND_CACHE: dict[str, MegaDetectorBackend] = {}


def _get_or_init_zone(camera_id: str) -> RoadCorridorZone:
    """Return the saved stationary-camera road zone (seeding once from preset/fallback)."""
    zones = load_camera_zones(ZONES_FILE)
    if camera_id in zones:
        return zones[camera_id]
    poly = SAMPLE_ROAD_PRESETS.get(camera_id, DEFAULT_FALLBACK_ROAD)
    zone = RoadCorridorZone(road_polygon=poly, buffer_m=3.0, road_width_m=6.0)
    save_camera_zone(ZONES_FILE, camera_id, zone)
    return zone


def _get_backend(model_version: str) -> MegaDetectorBackend:
    if model_version not in _BACKEND_CACHE:
        _BACKEND_CACHE[model_version] = MegaDetectorBackend(
            model_version=model_version,
            conf_threshold=0.10,  # Filter dynamically per request
            allowed_classes=None,  # Filter dynamically per request
            models_dir=REPO_ROOT / "models",
        )
    return _BACKEND_CACHE[model_version]


def _normalized_buffer_polygon(zone: RoadCorridorZone, w: int, h: int) -> list[list[float]]:
    pts = zone.buffer_contour_pixels(w, h)
    if len(pts) < 3:
        return []
    return [[round(float(x) / w, 4), round(float(y) / h, 4)] for x, y in pts]


def _classify_detections(
    dets: list[dict[str, Any]],
    zone: RoadCorridorZone,
    w: int,
    h: int,
) -> tuple[list[dict[str, Any]], str]:
    road_mask, buffer_mask = zone.build_masks(w, h)
    classified: list[dict[str, Any]] = []
    overall = "CLEAR"

    for d in dets:
        fx = float(d["footpoint"][0]) * w
        fy = float(d["footpoint"][1]) * h
        ix = min(max(0, int(round(fx))), w - 1)
        iy = min(max(0, int(round(fy))), h - 1)
        if road_mask[iy, ix] > 0:
            z = "ON_ROAD"
            overall = "ON_ROAD"
        elif buffer_mask[iy, ix] > 0:
            z = "IN_BUFFER"
            if overall != "ON_ROAD":
                overall = "IN_BUFFER"
        else:
            z = "CLEAR"
        classified.append({**d, "zone": z})

    return classified, overall


def _run_megadetector(
    img_bgr: np.ndarray,
    *,
    model: str,
    conf: float,
    include_people: bool,
    min_height_pct: float,
) -> tuple[list[dict[str, Any]], float]:
    h, w = img_bgr.shape[:2]
    backend = _get_backend(model)
    t0 = time.perf_counter()
    raw = backend.predict(img_bgr)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    tracker = WildlifeTracker(backend=backend, track_activation_threshold=conf)
    tracked = tracker.track_detections(raw, frame_idx=0, class_names=backend.class_names)

    allowed = {"animal", "person"} if include_people else {"animal"}
    results: list[dict[str, Any]] = []
    for det in tracked:
        if det.confidence < conf:
            continue
        if det.class_name.lower() not in allowed:
            continue
        h_pct = (det.bbox[3] - det.bbox[1]) / float(h) * 100.0
        if h_pct < min_height_pct:
            continue
        results.append(
            {
                "track_id": det.track_id,
                "class_name": det.class_name,
                "confidence": round(det.confidence, 3),
                "bbox": [
                    round(det.bbox[0] / w, 4),
                    round(det.bbox[1] / h, 4),
                    round(det.bbox[2] / w, 4),
                    round(det.bbox[3] / h, 4),
                ],
                "footpoint": [
                    round(det.footpoint_px[0] / w, 4),
                    round(det.footpoint_px[1] / h, 4),
                ],
                "height_pct": round(h_pct, 1),
            }
        )
    return results, round(elapsed_ms, 1)


class AnalyzeRequest(BaseModel):
    sample_name: str
    model: str = "MDV6b-yolov9c.pt"
    conf: float = Field(default=0.30, ge=0.05, le=0.95)
    buffer_m: float = Field(default=3.0, ge=0.0, le=12.0)
    road_width_m: float = Field(default=6.0, ge=2.0, le=15.0)
    include_people: bool = False
    min_height_pct: float = Field(default=0.0, ge=0.0, le=80.0)
    road_polygon: list[list[float]] | None = None


class BufferRequest(BaseModel):
    width: int
    height: int
    road_polygon: list[list[float]]
    buffer_m: float = 3.0
    road_width_m: float = 6.0
    detections: list[dict[str, Any]] = Field(default_factory=list)


class AutoRoadRequest(BaseModel):
    sample_name: str
    buffer_m: float = 3.0
    road_width_m: float = 6.0


class SaveZoneRequest(BaseModel):
    road_polygon: list[list[float]]
    buffer_m: float = Field(default=3.0, ge=0.0, le=12.0)
    road_width_m: float = Field(default=6.0, ge=2.0, le=15.0)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/cameras/{camera_id}/zone")
def get_camera_zone(camera_id: str) -> dict[str, Any]:
    zone = _get_or_init_zone(Path(camera_id).name)
    return {"camera_id": Path(camera_id).name, **zone.to_dict()}


@app.put("/api/cameras/{camera_id}/zone")
def put_camera_zone(camera_id: str, req: SaveZoneRequest) -> dict[str, Any]:
    if len(req.road_polygon) < 3:
        raise HTTPException(status_code=400, detail="road_polygon requires at least 3 points")
    cid = Path(camera_id).name
    zone = RoadCorridorZone(
        road_polygon=tuple((float(p[0]), float(p[1])) for p in req.road_polygon),
        buffer_m=req.buffer_m,
        road_width_m=req.road_width_m,
    )
    save_camera_zone(ZONES_FILE, cid, zone)
    return {"camera_id": cid, "saved": True, **zone.to_dict()}


@app.get("/api/samples")
def list_samples() -> dict[str, Any]:
    files = sorted(list(RAW_DIR.glob("*.jpg")) + list(RAW_DIR.glob("*.png")))
    samples = []
    for p in files:
        img = cv2.imread(str(p))
        if img is None:
            continue
        h, w = img.shape[:2]
        saved_zone = _get_or_init_zone(p.name)
        preset = SAMPLE_ROAD_PRESETS.get(p.name, DEFAULT_FALLBACK_ROAD)
        samples.append(
            {
                "name": p.name,
                "label": FRIENDLY_NAMES.get(p.name, p.stem.replace("_", " ").title()),
                "width": w,
                "height": h,
                "image_url": f"/api/samples/{p.name}/image",
                "saved_zone": {
                    **saved_zone.to_dict(),
                    "buffer_polygon": _normalized_buffer_polygon(saved_zone, w, h),
                },
                "preset_polygon": [[x, y] for x, y in preset],
            }
        )
    return {"samples": samples}


@app.get("/api/samples/{sample_name}/image")
def get_sample_image(sample_name: str) -> FileResponse:
    path = (RAW_DIR / Path(sample_name).name).resolve()
    if not path.is_file() or path.parent != RAW_DIR.resolve():
        raise HTTPException(status_code=404, detail="Sample not found")
    return FileResponse(path)


@app.post("/api/analyze")
def analyze_sample(req: AnalyzeRequest) -> dict[str, Any]:
    path = (RAW_DIR / Path(req.sample_name).name).resolve()
    if not path.is_file() or path.parent != RAW_DIR.resolve():
        raise HTTPException(status_code=404, detail="Sample not found")

    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Failed to decode image")
    h, w = img_bgr.shape[:2]

    if req.road_polygon and len(req.road_polygon) >= 3:
        road_poly = tuple((float(p[0]), float(p[1])) for p in req.road_polygon)
    else:
        road_poly = _get_or_init_zone(req.sample_name).road_polygon

    zone = RoadCorridorZone(
        road_polygon=road_poly,
        buffer_m=req.buffer_m,
        road_width_m=req.road_width_m,
    )

    dets, inference_ms = _run_megadetector(
        img_bgr,
        model=req.model,
        conf=req.conf,
        include_people=req.include_people,
        min_height_pct=req.min_height_pct,
    )
    classified, status = _classify_detections(dets, zone, w, h)

    return {
        "sample_name": req.sample_name,
        "width": w,
        "height": h,
        "status": status,
        "road_polygon": [[x, y] for x, y in road_poly],
        "buffer_polygon": _normalized_buffer_polygon(zone, w, h),
        "detections": classified,
        "inference_ms": inference_ms,
        "model": req.model,
    }


@app.post("/api/analyze-upload")
async def analyze_upload(
    file: UploadFile = File(...),
    model: str = Form("MDV6-yolov10n.pt"),
    conf: float = Form(0.30),
    buffer_m: float = Form(3.0),
    road_width_m: float = Form(6.0),
    include_people: bool = Form(False),
    min_height_pct: float = Form(0.0),
    road_polygon_json: str = Form(""),
) -> dict[str, Any]:
    import json

    raw_bytes = await file.read()
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Could not decode uploaded image")
    h, w = img_bgr.shape[:2]

    road_poly: tuple[tuple[float, float], ...]
    if road_polygon_json.strip():
        parsed = json.loads(road_polygon_json)
        road_poly = tuple((float(p[0]), float(p[1])) for p in parsed)
    else:
        # Never run live road detection; reuse saved stationary zone.
        road_poly = _get_or_init_zone("webcam").road_polygon

    zone = RoadCorridorZone(
        road_polygon=road_poly,
        buffer_m=buffer_m,
        road_width_m=road_width_m,
    )
    dets, inference_ms = _run_megadetector(
        img_bgr,
        model=model,
        conf=conf,
        include_people=include_people,
        min_height_pct=min_height_pct,
    )
    classified, status = _classify_detections(dets, zone, w, h)

    return {
        "width": w,
        "height": h,
        "status": status,
        "road_polygon": [[x, y] for x, y in road_poly],
        "buffer_polygon": _normalized_buffer_polygon(zone, w, h),
        "detections": classified,
        "inference_ms": inference_ms,
        "model": model,
    }


@app.post("/api/buffer")
def recompute_buffer(req: BufferRequest) -> dict[str, Any]:
    """Fast (<2 ms) geometry-only update for smooth 60 FPS slider & vertex dragging."""
    road_poly = tuple((float(p[0]), float(p[1])) for p in req.road_polygon)
    zone = RoadCorridorZone(
        road_polygon=road_poly,
        buffer_m=req.buffer_m,
        road_width_m=req.road_width_m,
    )
    classified, status = _classify_detections(req.detections, zone, req.width, req.height)
    return {
        "status": status,
        "buffer_polygon": _normalized_buffer_polygon(zone, req.width, req.height),
        "detections": classified,
    }


@app.post("/api/auto-road")
def auto_road(req: AutoRoadRequest) -> dict[str, Any]:
    path = (RAW_DIR / Path(req.sample_name).name).resolve()
    if not path.is_file() or path.parent != RAW_DIR.resolve():
        raise HTTPException(status_code=404, detail="Sample not found")
    img_bgr = cv2.imread(str(path))
    if img_bgr is None:
        raise HTTPException(status_code=400, detail="Failed to decode image")
    h, w = img_bgr.shape[:2]
    poly = auto_detect_road_polygon(img_bgr)
    zone = RoadCorridorZone(road_polygon=poly, buffer_m=req.buffer_m, road_width_m=req.road_width_m)
    return {
        "road_polygon": [[x, y] for x, y in poly],
        "buffer_polygon": _normalized_buffer_polygon(zone, w, h),
    }


if DIST_DIR.is_dir():
    app.mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static")
