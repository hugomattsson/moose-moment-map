"""Virtual Invisible Moose Wall geometry and directional crossing detection."""

from __future__ import annotations

from collections import deque
from dataclasses import asdict, dataclass
from typing import Any, Literal, Sequence

from moose_wall.detector import TrackedDetection

TriggerDirection = Literal["BOTH", "IN", "OUT"]


@dataclass(frozen=True)
class WallLine:
    """Virtual tripwire line stored in normalized ``[0, 1]`` image coordinates.

    Looking from ``p1`` toward ``p2``, crossing from the left side to the right
    side (in image coordinates where +Y points down) is labeled ``"IN"``
    (e.g., forest -> road), and the opposite crossing is labeled ``"OUT"``.
    """

    p1: tuple[float, float] = (0.5, 0.15)
    p2: tuple[float, float] = (0.5, 0.90)

    def to_pixels(self, width: int, height: int) -> tuple[tuple[float, float], tuple[float, float]]:
        return (
            (float(self.p1[0]) * width, float(self.p1[1]) * height),
            (float(self.p2[0]) * width, float(self.p2[1]) * height),
        )

    def to_dict(self) -> dict[str, Any]:
        return {"p1": [self.p1[0], self.p1[1]], "p2": [self.p2[0], self.p2[1]]}

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> WallLine:
        return cls(
            p1=(float(data["p1"][0]), float(data["p1"][1])),
            p2=(float(data["p2"][0]), float(data["p2"][1])),
        )


@dataclass(frozen=True)
class WallBreach:
    """Event emitted when a tracked animal's footpoint crosses the Invisible Wall."""

    event_id: int
    frame: int
    timestamp_s: float
    track_id: int
    class_name: str
    confidence: float
    direction: str  # "IN" or "OUT"
    footpoint_px: tuple[float, float]
    bbox: tuple[float, float, float, float]
    snapshot_path: str | None = None

    def to_dict(self) -> dict[str, Any]:
        data = asdict(self)
        data["footpoint_px"] = [round(v, 2) for v in self.footpoint_px]
        data["bbox"] = [round(v, 2) for v in self.bbox]
        data["timestamp_s"] = round(self.timestamp_s, 3)
        data["confidence"] = round(self.confidence, 3)
        return data


def _cross(ax: float, ay: float, bx: float, by: float) -> float:
    return ax * by - ay * bx


def segments_intersect_with_direction(
    prev_pt: tuple[float, float],
    curr_pt: tuple[float, float],
    wall_p1: tuple[float, float],
    wall_p2: tuple[float, float],
) -> str | None:
    """Return ``'IN'``, ``'OUT'``, or ``None`` if movement ``prev_pt -> curr_pt`` crosses ``wall_p1 -> wall_p2``."""
    ax, ay = prev_pt
    bx, by = curr_pt
    cx, cy = wall_p1
    dx, dy = wall_p2

    wx, wy = dx - cx, dy - cy
    mx, my = bx - ax, by - ay

    denom = _cross(mx, my, wx, wy)
    if abs(denom) < 1e-9:
        return None  # Parallel or collinear

    side_prev = _cross(wx, wy, ax - cx, ay - cy)
    side_curr = _cross(wx, wy, bx - cx, by - cy)
    if side_prev == 0.0 and side_curr == 0.0:
        return None

    t = _cross(cx - ax, cy - ay, wx, wy) / denom
    u = _cross(cx - ax, cy - ay, mx, my) / denom

    # Strict > 0 on movement parameter t avoids double-triggering if prev_pt landed exactly on wall.
    if 0.0 < t <= 1.0 and 0.0 <= u <= 1.0:
        if side_curr < side_prev:
            return "IN"
        if side_curr > side_prev:
            return "OUT"
    return None


class InvisibleWallMonitor:
    """Tracks animal footpoints across frames and fires directional wall breach events."""

    def __init__(
        self,
        wall: WallLine,
        *,
        trigger_direction: TriggerDirection = "BOTH",
        min_box_height_ratio: float = 0.0,
        cooldown_s: float = 2.0,
        trail_len: int = 25,
    ) -> None:
        self.wall = wall
        self.trigger_direction: TriggerDirection = trigger_direction
        self.min_box_height_ratio = float(min_box_height_ratio)
        self.cooldown_s = float(cooldown_s)
        self.trail_len = int(trail_len)

        self._prev_footpoint: dict[int, tuple[float, float]] = {}
        self._last_trigger_ts: dict[int, float] = {}
        self.trails: dict[int, deque[tuple[float, float]]] = {}
        self.breaches: list[WallBreach] = []
        self.total_in: int = 0
        self.total_out: int = 0

    @property
    def total_breaches(self) -> int:
        return len(self.breaches)

    def reset(self) -> None:
        self._prev_footpoint.clear()
        self._last_trigger_ts.clear()
        self.trails.clear()
        self.breaches.clear()
        self.total_in = 0
        self.total_out = 0

    def update(
        self,
        detections: Sequence[TrackedDetection],
        frame_width: int,
        frame_height: int,
        timestamp_s: float,
    ) -> list[WallBreach]:
        """Update trails and return any new ``WallBreach`` events on this frame."""
        wall_p1, wall_p2 = self.wall.to_pixels(frame_width, frame_height)
        new_breaches: list[WallBreach] = []

        for det in detections:
            box_h_ratio = (det.bbox[3] - det.bbox[1]) / max(1.0, float(frame_height))
            if box_h_ratio < self.min_box_height_ratio:
                continue

            fp = det.footpoint_px
            trail = self.trails.setdefault(det.track_id, deque(maxlen=self.trail_len))
            trail.append(fp)

            prev_fp = self._prev_footpoint.get(det.track_id)
            self._prev_footpoint[det.track_id] = fp
            if prev_fp is None:
                continue

            direction = segments_intersect_with_direction(prev_fp, fp, wall_p1, wall_p2)
            if direction is None:
                continue
            if self.trigger_direction != "BOTH" and direction != self.trigger_direction:
                continue

            last_ts = self._last_trigger_ts.get(det.track_id, -1e9)
            if (timestamp_s - last_ts) < self.cooldown_s:
                continue

            self._last_trigger_ts[det.track_id] = timestamp_s
            if direction == "IN":
                self.total_in += 1
            else:
                self.total_out += 1

            breach = WallBreach(
                event_id=len(self.breaches) + 1,
                frame=det.frame,
                timestamp_s=timestamp_s,
                track_id=det.track_id,
                class_name=det.class_name,
                confidence=det.confidence,
                direction=direction,
                footpoint_px=fp,
                bbox=det.bbox,
            )
            self.breaches.append(breach)
            new_breaches.append(breach)

        return new_breaches
