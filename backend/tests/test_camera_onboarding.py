"""Unit and FastAPI integration tests for Moose Wall Camera Onboarding."""

from __future__ import annotations

import base64
import io
import math
import sys
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from moose_wall.api import create_app
from moose_wall.exif_utils import extract_exif_from_bytes
from moose_wall.geo import (
    bearing_and_distance,
    build_fov_cone_polygon,
    destination_point,
    project_detection,
)
from scripts.generate_demo_photos import generate_samples


def test_geo_roundtrip_and_fov_polygon() -> None:
    lat0, lng0 = 55.7047, 13.1910
    dest_lat, dest_lng = destination_point(lat0, lng0, bearing_deg=45.0, distance_m=50.0)
    bearing, dist = bearing_and_distance(lat0, lng0, dest_lat, dest_lng)
    assert abs(bearing - 45.0) < 0.25, f"Expected ~45 deg bearing, got {bearing}"
    assert abs(dist - 50.0) < 0.25, f"Expected ~50 m distance, got {dist}"

    poly = build_fov_cone_polygon(lat0, lng0, heading_deg=45.0, fov_deg=60.0, range_m=50.0, arc_steps=12)
    assert poly["type"] == "Polygon"
    ring = poly["coordinates"][0]
    assert len(ring) == 15  # origin + 13 arc points + closing origin
    assert ring[0] == ring[-1] == [lng0, lat0]

    # Projection at frame center (rel_x=0) should match camera heading
    det = project_detection(lat0, lng0, heading_deg=45.0, fov_deg=60.0, rel_x_norm=0.0, distance_m=30.0)
    assert math.isclose(det["bearing_deg"], 45.0, abs_tol=0.01)
    assert math.isclose(det["distance_m"], 30.0, abs_tol=0.01)

    # Right edge (rel_x=+1) should shift bearing by +fov/2 (+30 deg -> 75 deg)
    det_right = project_detection(lat0, lng0, heading_deg=45.0, fov_deg=60.0, rel_x_norm=1.0, distance_m=30.0)
    assert math.isclose(det_right["bearing_deg"], 75.0, abs_tol=0.01)


def test_exif_extraction_on_demo_samples(tmp_path: Path) -> None:
    samples_dir = tmp_path / "samples"
    generate_samples(samples_dir)

    full_exif = extract_exif_from_bytes((samples_dir / "north-garden-edge.jpg").read_bytes())
    assert full_exif["has_gps"] is True
    assert full_exif["has_heading"] is True
    assert abs(full_exif["lat"] - 55.7047) < 1e-4
    assert abs(full_exif["lng"] - 13.1910) < 1e-4
    assert abs(full_exif["heading_deg"] - 45.0) < 0.1
    assert full_exif["calibration_method"] == "exif_gps_compass"
    assert full_exif["estimated_fov_deg"] is not None

    gps_only = extract_exif_from_bytes((samples_dir / "forest-trail-west.jpg").read_bytes())
    assert gps_only["has_gps"] is True
    assert gps_only["has_heading"] is False
    assert gps_only["calibration_method"] == "exif_gps_manual_heading"

    stripped = extract_exif_from_bytes((samples_dir / "stripped-exif-photo.jpg").read_bytes())
    assert stripped["has_gps"] is False
    assert stripped["has_heading"] is False
    assert stripped["calibration_method"] == "manual_pin"


def test_fastapi_camera_onboarding_lifecycle(tmp_path: Path) -> None:
    samples_dir = tmp_path / "samples"
    generate_samples(samples_dir)

    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    # Health check
    h = client.get("/api/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"
    assert h.json()["camera_count"] == 0

    # Extract EXIF endpoint
    sample_bytes = (samples_dir / "north-garden-edge.jpg").read_bytes()
    ex = client.post(
        "/api/cameras/extract-exif",
        files={"file": ("north-garden-edge.jpg", sample_bytes, "image/jpeg")},
    )
    assert ex.status_code == 200
    ex_data = ex.json()
    assert ex_data["calibration_method"] == "exif_gps_compass"
    assert abs(ex_data["heading_deg"] - 45.0) < 0.1

    # Vision offset endpoint gracefully reports unconfigured when no API key is set
    vis = client.post(
        "/api/cameras/estimate-lens-offset",
        files={"file": ("north-garden-edge.jpg", sample_bytes, "image/jpeg")},
    )
    assert vis.status_code == 200
    assert "reasoning" in vis.json()

    # Build a tiny JPEG data URL to test reference image persistence
    buf = io.BytesIO()
    Image.new("RGB", (32, 24), (20, 90, 50)).save(buf, format="JPEG")
    data_url = "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")

    # Register camera
    create_resp = client.post(
        "/api/cameras",
        json={
            "label": "North Garden Edge",
            "lat": 55.7047,
            "lng": 13.1910,
            "heading_deg": 45,
            "fov_deg": 60,
            "range_m": 50,
            "calibration_method": "exif_gps_compass",
            "photo_mode": "from_camera",
            "lens_offset_deg": 0,
            "reference_image_data_url": data_url,
        },
    )
    assert create_resp.status_code == 201
    cam = create_resp.json()
    assert cam["id"] == "cam_001"
    assert cam["label"] == "North Garden Edge"
    assert cam["reference_image"] == "/api/cameras/cam_001/image"
    assert cam["fov_polygon"]["type"] == "Polygon"

    # Stored reference image is served
    img_resp = client.get("/api/cameras/cam_001/image")
    assert img_resp.status_code == 200
    assert img_resp.headers["content-type"].startswith("image/")

    # List & GeoJSON endpoints
    listed = client.get("/api/cameras")
    assert listed.status_code == 200
    assert len(listed.json()) == 1

    geojson = client.get("/api/cameras/geojson")
    assert geojson.status_code == 200
    fc = geojson.json()
    assert fc["type"] == "FeatureCollection"
    assert len(fc["features"]) == 2
    kinds = {f["properties"]["feature_kind"] for f in fc["features"]}
    assert kinds == {"camera_pin", "fov_cone"}

    # Patch camera heading
    patch_resp = client.patch("/api/cameras/cam_001", json={"heading_deg": 120, "range_m": 75})
    assert patch_resp.status_code == 200
    assert patch_resp.json()["heading_deg"] == 120.0
    assert patch_resp.json()["range_m"] == 75.0

    # Project a moose detection from this camera
    proj = client.post("/api/cameras/cam_001/project", json={"rel_x_norm": 0.5, "distance_m": 40})
    assert proj.status_code == 200
    proj_data = proj.json()
    assert proj_data["camera_id"] == "cam_001"
    assert abs(proj_data["bearing_deg"] - 135.0) < 0.1  # 120 + 0.5 * (60 / 2)

    # Delete camera
    del_resp = client.delete("/api/cameras/cam_001")
    assert del_resp.status_code == 200
    assert client.get("/api/cameras").json() == []
    assert client.get("/api/cameras/cam_001/image").status_code == 404


def test_seed_cameras_fixture_loads_once(tmp_path: Path) -> None:
    from moose_wall.camera_store import CameraStore

    store = CameraStore(tmp_path / "data")
    seed_file = REPO_ROOT / "data" / "seed_cameras.json"
    count = store.seed_if_missing(seed_file)
    assert count == 38
    assert len(store.list_cameras()) == 38

    # Subsequent calls do not overwrite existing cameras.json
    assert store.delete_camera("cam_001") is True
    assert store.seed_if_missing(seed_file) == 0
    assert len(store.list_cameras()) == 37

    fc = store.to_geojson()
    assert fc["type"] == "FeatureCollection"
    assert len(fc["features"]) == 74
