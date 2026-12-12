"""Perspective-aware road corridor & Invisible Moose Wall buffer geometry.

Given a road surface polygon (either auto-detected or traced by clicking
points along the road edges), expands it outward horizontally at every image
row proportional to the local road width at that row:

    pad_px(y) = road_width_px(y) * (buffer_m / road_width_m)

Because pixel-per-meter scales linearly with apparent road width at each depth
row ``y``, this produces a physically accurate perspective buffer ("N meters
from the road") along both straight and curved roads without needing camera
extrinsics calibration.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal, Sequence

import cv2
import numpy as np

ZoneStatus = Literal["ON_ROAD", "IN_BUFFER", "CLEAR"]


@dataclass(frozen=True)
class RoadCorridorZone:
    """Road surface polygon + perspective-scaled outer Invisible Wall buffer."""

    road_polygon: tuple[tuple[float, float], ...]  # normalized [0, 1] vertices
    buffer_m: float = 3.0
    road_width_m: float = 6.0

    def road_pixels(self, width: int, height: int) -> np.ndarray:
        """Return road polygon vertices as ``(N, 2)`` int32 pixel array."""
        pts = [
            [int(round(x * width)), int(round(y * height))]
            for x, y in self.road_polygon
        ]
        return np.array(pts, dtype=np.int32)

    def build_masks(self, width: int, height: int) -> tuple[np.ndarray, np.ndarray]:
        """Return ``(road_mask, buffer_mask)`` as uint8 ``{0, 255}`` masks.

        ``buffer_mask`` covers the entire protected corridor (road + outer buffer).
        """
        road_mask = np.zeros((height, width), dtype=np.uint8)
        if len(self.road_polygon) < 3:
            return road_mask, road_mask.copy()

        road_pts = self.road_pixels(width, height)
        cv2.fillPoly(road_mask, [road_pts], 255)

        if self.buffer_m <= 0.0 or self.road_width_m <= 0.0:
            return road_mask, road_mask.copy()

        ratio = float(self.buffer_m) / float(self.road_width_m)
        buffer_mask = road_mask.copy()

        # Row-wise perspective-correct horizontal expansion
        ys = np.where(np.any(road_mask > 0, axis=1))[0]
        for y in ys:
            xs = np.where(road_mask[y] > 0)[0]
            if xs.size == 0:
                continue
            x_min = int(xs[0])
            x_max = int(xs[-1])
            row_w = max(1, x_max - x_min)
            pad = max(2, int(round(row_w * ratio)))
            bx1 = max(0, x_min - pad)
            bx2 = min(width - 1, x_max + pad)
            buffer_mask[y, bx1 : bx2 + 1] = 255

        # Gentle vertical smoothing so the outer wall follows curves cleanly
        k = max(3, int(round(height * 0.015)) | 1)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
        buffer_mask = cv2.morphologyEx(buffer_mask, cv2.MORPH_CLOSE, kernel)
        return road_mask, buffer_mask

    def buffer_contour_pixels(self, width: int, height: int) -> np.ndarray:
        """Return outer Invisible Wall contour as ``(M, 2)`` int32 pixel array."""
        _, buffer_mask = self.build_masks(width, height)
        contours, _ = cv2.findContours(buffer_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            return np.empty((0, 2), dtype=np.int32)
        largest = max(contours, key=cv2.contourArea)
        peri = cv2.arcLength(largest, True)
        approx = cv2.approxPolyDP(largest, 0.004 * peri, True)
        return approx.reshape(-1, 2).astype(np.int32)

    def classify_point(self, u: float, v: float, width: int, height: int) -> ZoneStatus:
        """Classify a ground footpoint ``(u, v)`` as ``ON_ROAD``, ``IN_BUFFER``, or ``CLEAR``."""
        ix = int(round(u))
        iy = int(round(v))
        if ix < 0 or ix >= width or iy < 0 or iy >= height:
            return "CLEAR"
        road_mask, buffer_mask = self.build_masks(width, height)
        if road_mask[iy, ix] > 0:
            return "ON_ROAD"
        if buffer_mask[iy, ix] > 0:
            return "IN_BUFFER"
        return "CLEAR"

    def to_dict(self) -> dict[str, Any]:
        return {
            "road_polygon": [[round(x, 4), round(y, 4)] for x, y in self.road_polygon],
            "buffer_m": self.buffer_m,
            "road_width_m": self.road_width_m,
        }

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> RoadCorridorZone:
        pts = tuple((float(p[0]), float(p[1])) for p in data["road_polygon"])
        return cls(
            road_polygon=pts,
            buffer_m=float(data.get("buffer_m", 3.0)),
            road_width_m=float(data.get("road_width_m", 6.0)),
        )


def auto_detect_road_polygon(frame_bgr: np.ndarray) -> tuple[tuple[float, float], ...]:
    """Heuristic OpenCV road-surface detector for asphalt and gravel roads.

    Uses Lab color similarity seeded from the lower-frame road region while
    rejecting green vegetation (Excess Green index) and sky, then simplifies
    the largest road-like contour into a normalized polygon.
    """
    h, w = frame_bgr.shape[:2]
    lab = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2LAB).astype(np.float32)

    # Reject vegetation using Excess Green (2G - R - B) and bright sky (top 35%)
    b, g, r = cv2.split(frame_bgr.astype(np.float32))
    exg = 2.0 * g - r - b
    sat = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2HSV)[:, :, 1].astype(np.float32)

    # Candidate road pixels: low saturation & low greenness in lower 65% of image
    road_prior = np.zeros((h, w), dtype=np.uint8)
    lower_start = int(h * 0.38)
    cand = (sat < 68.0) & (exg < 18.0)
    road_prior[lower_start:, :] = (cand[lower_start:, :]).astype(np.uint8) * 255

    # Seed Lab mean from the bottom-center band where road pixels dominate
    seed_slice = road_prior[int(h * 0.72) : int(h * 0.96), int(w * 0.20) : int(w * 0.85)]
    seed_lab = lab[int(h * 0.72) : int(h * 0.96), int(w * 0.20) : int(w * 0.85)]
    seed_pts = seed_lab[seed_slice > 0]

    if seed_pts.shape[0] >= 50:
        median_lab = np.median(seed_pts, axis=0)
        dist = np.linalg.norm(lab - median_lab, axis=2)
        mask = np.zeros((h, w), dtype=np.uint8)
        mask[lower_start:, :] = ((dist[lower_start:, :] < 28.0) & (exg[lower_start:, :] < 20.0)).astype(np.uint8) * 255
    else:
        mask = road_prior

    # Clean up noise and bridge moose legs / road markings
    k_close = max(9, int(round(min(w, h) * 0.03)) | 1)
    k_open = max(5, int(round(min(w, h) * 0.015)) | 1)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_close, k_close)))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_open, k_open)))

    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        # Safe trapezoid fallback
        return ((0.38, 0.50), (0.62, 0.50), (0.92, 0.98), (0.08, 0.98))

    # Prefer the largest contour touching the bottom third of the frame
    bottom_contours = [c for c in contours if cv2.boundingRect(c)[1] + cv2.boundingRect(c)[3] >= int(h * 0.75)]
    target = max(bottom_contours or contours, key=cv2.contourArea)

    if cv2.contourArea(target) < (w * h * 0.04):
        return ((0.38, 0.50), (0.62, 0.50), (0.92, 0.98), (0.08, 0.98))

    hull = cv2.convexHull(target)
    peri = cv2.arcLength(hull, True)
    approx = cv2.approxPolyDP(hull, 0.018 * peri, True).reshape(-1, 2)
    return tuple((round(float(x) / w, 4), round(float(y) / h, 4)) for x, y in approx)


DEFAULT_FALLBACK_ROAD: tuple[tuple[float, float], ...] = (
    (0.38, 0.48),
    (0.62, 0.48),
    (0.90, 0.98),
    (0.10, 0.98),
)


def load_camera_zones(path: str | Path) -> dict[str, RoadCorridorZone]:
    """Load saved stationary-camera road zones from JSON."""
    p = Path(path)
    if not p.is_file():
        return {}
    raw = json.loads(p.read_text(encoding="utf-8"))
    zones: dict[str, RoadCorridorZone] = {}
    for cam_id, item in raw.items():
        if isinstance(item, dict) and "road_polygon" in item:
            zones[str(cam_id)] = RoadCorridorZone.from_dict(item)
    return zones


def save_camera_zone(
    path: str | Path,
    camera_id: str,
    zone: RoadCorridorZone,
) -> dict[str, RoadCorridorZone]:
    """Persist one stationary camera's road zone to JSON and return all saved zones."""
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    zones = load_camera_zones(p)
    zones[str(camera_id)] = zone
    serialized = {cid: z.to_dict() for cid, z in sorted(zones.items())}
    p.write_text(json.dumps(serialized, indent=2) + "\n", encoding="utf-8")
    return zones


# Hand-tuned road polygons for the 3 bundled real moose photos (normalized [0, 1])
SAMPLE_ROAD_PRESETS: dict[str, tuple[tuple[float, float], ...]] = {
    "moose_1_road_jeep.jpg": (
        (0.65, 0.53),
        (0.71, 0.53),
        (0.84, 0.62),
        (1.00, 0.76),
        (1.00, 1.00),
        (0.03, 1.00),
        (0.28, 0.81),
        (0.49, 0.65),
    ),
    "moose_2_gravel_crossing.jpg": (
        (0.76, 0.45),
        (1.00, 0.41),
        (1.00, 1.00),
        (0.25, 1.00),
        (0.39, 0.78),
        (0.54, 0.61),
        (0.65, 0.51),
    ),
    "moose_3_dusk_shoulder.jpg": (
        (0.36, 0.48),
        (0.45, 0.48),
        (0.41, 0.64),
        (0.32, 0.84),
        (0.24, 1.00),
        (0.00, 1.00),
        (0.00, 0.72),
        (0.22, 0.56),
    ),
}
