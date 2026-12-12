"""FastAPI backend for Moose Wall crowdsourced camera onboarding & GeoJSON registry.

Designed for seamless integration with Lovable (React/Vite/TS) frontends and
downstream wildlife detection / Moose Wall geofence pipelines.

Run with:
    .venv/bin/uvicorn moose_wall.api:app --reload --port 8000
"""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from moose_wall.camera_store import CameraCreate, CameraStore, CameraUpdate
from moose_wall.exif_utils import (
    HEIF_SUPPORTED,
    estimate_lens_angle_offset,
    extract_exif_from_bytes,
)
from moose_wall.geo import build_fov_cone_polygon, project_detection

MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB


class DetectionProjectionRequest(BaseModel):
    rel_x_norm: float = Field(
        default=0.0,
        ge=-1.0,
        le=1.0,
        description="Horizontal position in camera frame: -1 (left edge), 0 (center), +1 (right edge).",
    )
    distance_m: float = Field(
        ...,
        ge=0.0,
        le=1000.0,
        description="Estimated distance from camera to detected animal in meters.",
    )


class FovConeRequest(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    heading_deg: float = 0.0
    fov_deg: float = Field(default=60.0, ge=10.0, le=170.0)
    range_m: float = Field(default=50.0, ge=5.0, le=500.0)


DEFAULT_DATA_DIR = Path(__file__).resolve().parents[1] / "data"


def create_app(data_dir: str | Path | None = None) -> FastAPI:
    use_default_dir = data_dir is None and not os.getenv("MOOSE_WALL_DATA_DIR")
    resolved_dir = Path(
        data_dir or os.getenv("MOOSE_WALL_DATA_DIR") or DEFAULT_DATA_DIR
    )
    store = CameraStore(resolved_dir)
    if use_default_dir:
        store.seed_if_missing(DEFAULT_DATA_DIR / "seed_cameras.json")

    api = FastAPI(
        title="Moose Wall Camera Onboarding API",
        version="0.1.0",
        description=(
            "Zero-friction camera onboarding, EXIF GPS/compass extraction, "
            "FOV cone GeoJSON generation, and camera registry for the Moose Wall wildlife network."
        ),
    )

    # Permissive CORS so Lovable preview domains (*.lovable.app, *.lovableproject.com)
    # and local Vite dev servers can talk directly to this API.
    api.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @api.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "heif_supported": HEIF_SUPPORTED,
            "vision_configured": bool(
                os.getenv("GEMINI_API_KEY")
                or os.getenv("GOOGLE_API_KEY")
                or os.getenv("OPENAI_API_KEY")
            ),
            "camera_count": len(store.list_cameras()),
        }

    @api.post("/api/cameras/extract-exif")
    async def extract_exif(
        file: UploadFile = File(...),
        include_preview: bool = Query(default=False),
    ) -> dict[str, Any]:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Image exceeds 20 MB limit.")
        try:
            return extract_exif_from_bytes(raw, include_preview=include_preview)
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail=f"Could not read image metadata: {exc}",
            ) from exc

    @api.post("/api/cameras/estimate-lens-offset")
    async def estimate_lens_offset(file: UploadFile = File(...)) -> dict[str, Any]:
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Uploaded file is empty.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Image exceeds 20 MB limit.")
        return estimate_lens_angle_offset(raw)

    @api.get("/api/cameras")
    def list_cameras() -> list[dict[str, Any]]:
        return [cam.to_response_dict() for cam in store.list_cameras()]

    @api.get("/api/cameras/geojson")
    def cameras_geojson() -> dict[str, Any]:
        return store.to_geojson()

    @api.get("/api/cameras/{camera_id}")
    def get_camera(camera_id: str) -> dict[str, Any]:
        cam = store.get_camera(camera_id)
        if cam is None:
            raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")
        return cam.to_response_dict()

    @api.post("/api/cameras", status_code=201)
    def create_camera(payload: CameraCreate) -> dict[str, Any]:
        node = store.create_camera(payload)
        return node.to_response_dict()

    @api.patch("/api/cameras/{camera_id}")
    def update_camera(camera_id: str, patch: CameraUpdate) -> dict[str, Any]:
        node = store.update_camera(camera_id, patch)
        if node is None:
            raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")
        return node.to_response_dict()

    @api.delete("/api/cameras/{camera_id}")
    def delete_camera(camera_id: str) -> dict[str, Any]:
        deleted = store.delete_camera(camera_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")
        return {"deleted": True, "id": camera_id}

    @api.post("/api/cameras/{camera_id}/image")
    async def upload_camera_image(
        camera_id: str,
        file: UploadFile = File(...),
    ) -> dict[str, Any]:
        cam = store.get_camera(camera_id)
        if cam is None:
            raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")
        raw = await file.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Uploaded image is empty.")
        if len(raw) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Image exceeds 20 MB limit.")

        ext = Path(file.filename or "photo.jpg").suffix.lstrip(".") or "jpg"
        ref_url = store.save_image_bytes(camera_id, raw, ext=ext)
        # Persist updated reference_image URL on the camera record
        cameras = store.list_cameras()
        for idx, item in enumerate(cameras):
            if item.id == camera_id:
                cameras[idx] = item.model_copy(update={"reference_image": ref_url})
                store._save_raw(cameras)
                return cameras[idx].to_response_dict()
        raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")

    @api.get("/api/cameras/{camera_id}/image")
    def get_camera_image(camera_id: str) -> FileResponse:
        img_path = store.get_image_path(camera_id)
        if img_path is None:
            raise HTTPException(status_code=404, detail="No reference image found for camera.")
        return FileResponse(img_path)

    @api.post("/api/cameras/{camera_id}/project")
    def project_camera_detection(
        camera_id: str,
        req: DetectionProjectionRequest,
    ) -> dict[str, Any]:
        cam = store.get_camera(camera_id)
        if cam is None:
            raise HTTPException(status_code=404, detail=f"Camera '{camera_id}' not found.")
        projected = project_detection(
            lat=cam.lat,
            lng=cam.lng,
            heading_deg=cam.heading_deg,
            fov_deg=cam.fov_deg,
            rel_x_norm=req.rel_x_norm,
            distance_m=req.distance_m,
        )
        return {
            "camera_id": cam.id,
            "camera_label": cam.label,
            **projected,
        }

    @api.post("/api/geo/fov-cone")
    def compute_fov_cone(req: FovConeRequest) -> dict[str, Any]:
        return build_fov_cone_polygon(
            lat=req.lat,
            lng=req.lng,
            heading_deg=req.heading_deg,
            fov_deg=req.fov_deg,
            range_m=req.range_m,
        )

    return api


app = create_app()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "moose_wall.api:app",
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8000")),
        reload=True,
    )
