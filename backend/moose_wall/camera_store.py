"""Camera node Pydantic models and atomic JSON file persistence for Moose Wall."""

from __future__ import annotations

import base64
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from moose_wall.geo import build_fov_cone_polygon, normalize_heading

CalibrationMethod = Literal[
    "exif_gps_compass",
    "exif_gps_manual_heading",
    "geolocation_manual",
    "manual_pin",
    "vision_assisted",
]

PhotoMode = Literal["from_camera", "of_camera"]


class ExifMetadata(BaseModel):
    has_gps: bool = False
    has_heading: bool = False
    heading_ref: str | None = None
    altitude_m: float | None = None
    focal_length_35mm: float | None = None
    estimated_fov_deg: float | None = None
    device_model: str | None = None
    captured_at: str | None = None


class CameraCreate(BaseModel):
    label: str = Field(..., min_length=1, max_length=120)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    heading_deg: float = Field(default=0.0)
    fov_deg: float = Field(default=60.0, ge=10.0, le=170.0)
    range_m: float = Field(default=50.0, ge=5.0, le=500.0)
    calibration_method: CalibrationMethod = "manual_pin"
    photo_mode: PhotoMode = "from_camera"
    lens_offset_deg: float = Field(default=0.0, ge=-180.0, le=180.0)
    reference_image_data_url: str | None = None
    exif_meta: ExifMetadata | None = None

    @field_validator("label")
    @classmethod
    def strip_label(cls, v: str) -> str:
        cleaned = v.strip()
        if not cleaned:
            raise ValueError("Camera label cannot be blank")
        return cleaned

    @field_validator("heading_deg")
    @classmethod
    def norm_heading(cls, v: float) -> float:
        return round(normalize_heading(v), 1)


class CameraUpdate(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=120)
    lat: float | None = Field(default=None, ge=-90.0, le=90.0)
    lng: float | None = Field(default=None, ge=-180.0, le=180.0)
    heading_deg: float | None = None
    fov_deg: float | None = Field(default=None, ge=10.0, le=170.0)
    range_m: float | None = Field(default=None, ge=5.0, le=500.0)
    calibration_method: CalibrationMethod | None = None
    photo_mode: PhotoMode | None = None
    lens_offset_deg: float | None = Field(default=None, ge=-180.0, le=180.0)

    @field_validator("heading_deg")
    @classmethod
    def norm_heading(cls, v: float | None) -> float | None:
        return None if v is None else round(normalize_heading(v), 1)


class CameraNode(BaseModel):
    id: str
    label: str
    lat: float
    lng: float
    heading_deg: float
    fov_deg: float = 60.0
    range_m: float = 50.0
    calibration_method: CalibrationMethod = "manual_pin"
    photo_mode: PhotoMode = "from_camera"
    lens_offset_deg: float = 0.0
    reference_image: str | None = None
    exif_meta: ExifMetadata | None = None
    created_at: str

    def to_response_dict(self) -> dict[str, Any]:
        data = self.model_dump()
        data["fov_polygon"] = build_fov_cone_polygon(
            lat=self.lat,
            lng=self.lng,
            heading_deg=self.heading_deg,
            fov_deg=self.fov_deg,
            range_m=self.range_m,
        )
        return data

    def to_geojson_features(self) -> list[dict[str, Any]]:
        props = {
            "id": self.id,
            "label": self.label,
            "heading_deg": self.heading_deg,
            "fov_deg": self.fov_deg,
            "range_m": self.range_m,
            "calibration_method": self.calibration_method,
            "photo_mode": self.photo_mode,
            "reference_image": self.reference_image,
            "created_at": self.created_at,
        }
        return [
            {
                "type": "Feature",
                "id": f"{self.id}_pin",
                "properties": {**props, "feature_kind": "camera_pin"},
                "geometry": {
                    "type": "Point",
                    "coordinates": [round(self.lng, 7), round(self.lat, 7)],
                },
            },
            {
                "type": "Feature",
                "id": f"{self.id}_fov",
                "properties": {**props, "feature_kind": "fov_cone"},
                "geometry": build_fov_cone_polygon(
                    lat=self.lat,
                    lng=self.lng,
                    heading_deg=self.heading_deg,
                    fov_deg=self.fov_deg,
                    range_m=self.range_m,
                ),
            },
        ]


_DATA_URL_RE = re.compile(r"^data:image/(jpeg|jpg|png|webp);base64,(.+)$", re.IGNORECASE)


class CameraStore:
    """File-backed JSON store for calibrated Moose Wall cameras."""

    def __init__(self, data_dir: str | Path = "data") -> None:
        self.data_dir = Path(data_dir)
        self.cameras_file = self.data_dir / "cameras.json"
        self.images_dir = self.data_dir / "camera_images"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.images_dir.mkdir(parents=True, exist_ok=True)

    def seed_if_missing(self, seed_file: str | Path) -> int:
        """Populate cameras.json from a seed fixture only when no store file exists yet."""
        if self.cameras_file.exists():
            return 0
        seed_path = Path(seed_file)
        if not seed_path.exists():
            return 0
        try:
            raw = json.loads(seed_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return 0
        if not isinstance(raw, list):
            return 0
        seeded = [CameraNode.model_validate(item) for item in raw]
        if seeded:
            self._save_raw(seeded)
        return len(seeded)

    def _load_raw(self) -> list[CameraNode]:
        if not self.cameras_file.exists():
            return []
        try:
            raw = json.loads(self.cameras_file.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            return []
        if not isinstance(raw, list):
            return []
        return [CameraNode.model_validate(item) for item in raw]

    def _save_raw(self, cameras: list[CameraNode]) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.cameras_file.with_suffix(".json.tmp")
        payload = [cam.model_dump() for cam in cameras]
        tmp.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        tmp.replace(self.cameras_file)

    def _next_id(self, existing: list[CameraNode]) -> str:
        max_num = 0
        for cam in existing:
            m = re.match(r"^cam_(\d+)$", cam.id)
            if m:
                max_num = max(max_num, int(m.group(1)))
        return f"cam_{max_num + 1:03d}"

    def _save_image_data_url(self, camera_id: str, data_url: str) -> str | None:
        m = _DATA_URL_RE.match(data_url.strip())
        if not m:
            return None
        ext = m.group(1).lower()
        if ext == "jpeg":
            ext = "jpg"
        try:
            raw_bytes = base64.b64decode(m.group(2), validate=True)
        except Exception:
            return None
        return self.save_image_bytes(camera_id, raw_bytes, ext=ext)

    def save_image_bytes(self, camera_id: str, raw_bytes: bytes, ext: str = "jpg") -> str:
        self.images_dir.mkdir(parents=True, exist_ok=True)
        safe_ext = ext.lower().lstrip(".")
        if safe_ext not in {"jpg", "jpeg", "png", "webp"}:
            safe_ext = "jpg"
        if safe_ext == "jpeg":
            safe_ext = "jpg"
        # Clean up any previous image extension for this camera
        for old in self.images_dir.glob(f"{camera_id}.*"):
            old.unlink(missing_ok=True)
        dest = self.images_dir / f"{camera_id}.{safe_ext}"
        dest.write_bytes(raw_bytes)
        return f"/api/cameras/{camera_id}/image"

    def get_image_path(self, camera_id: str) -> Path | None:
        for candidate in self.images_dir.glob(f"{camera_id}.*"):
            if candidate.is_file():
                return candidate
        return None

    def list_cameras(self) -> list[CameraNode]:
        return self._load_raw()

    def get_camera(self, camera_id: str) -> CameraNode | None:
        for cam in self._load_raw():
            if cam.id == camera_id:
                return cam
        return None

    def create_camera(
        self,
        payload: CameraCreate,
        image_bytes: bytes | None = None,
        image_ext: str = "jpg",
    ) -> CameraNode:
        cameras = self._load_raw()
        camera_id = self._next_id(cameras)

        ref_image: str | None = None
        if image_bytes:
            ref_image = self.save_image_bytes(camera_id, image_bytes, ext=image_ext)
        elif payload.reference_image_data_url:
            ref_image = self._save_image_data_url(camera_id, payload.reference_image_data_url)

        node = CameraNode(
            id=camera_id,
            label=payload.label,
            lat=round(payload.lat, 7),
            lng=round(payload.lng, 7),
            heading_deg=round(normalize_heading(payload.heading_deg), 1),
            fov_deg=round(payload.fov_deg, 1),
            range_m=round(payload.range_m, 1),
            calibration_method=payload.calibration_method,
            photo_mode=payload.photo_mode,
            lens_offset_deg=round(payload.lens_offset_deg, 1),
            reference_image=ref_image,
            exif_meta=payload.exif_meta,
            created_at=datetime.now(timezone.utc).isoformat(),
        )
        cameras.append(node)
        self._save_raw(cameras)
        return node

    def update_camera(self, camera_id: str, patch: CameraUpdate) -> CameraNode | None:
        cameras = self._load_raw()
        updates = patch.model_dump(exclude_none=True)
        for idx, cam in enumerate(cameras):
            if cam.id == camera_id:
                updated = cam.model_copy(update=updates)
                cameras[idx] = updated
                self._save_raw(cameras)
                return updated
        return None

    def delete_camera(self, camera_id: str) -> bool:
        cameras = self._load_raw()
        remaining = [cam for cam in cameras if cam.id != camera_id]
        if len(remaining) == len(cameras):
            return False
        self._save_raw(remaining)
        for old in self.images_dir.glob(f"{camera_id}.*"):
            old.unlink(missing_ok=True)
        return True

    def to_geojson(self) -> dict[str, Any]:
        features: list[dict[str, Any]] = []
        for cam in self._load_raw():
            features.extend(cam.to_geojson_features())
        return {
            "type": "FeatureCollection",
            "features": features,
        }
