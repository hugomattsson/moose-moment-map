"""OpenCV overlay renderer for the Camera-Based Invisible Moose Wall."""

from __future__ import annotations

import math
from typing import Sequence

import cv2
import numpy as np

from moose_wall.detector import TrackedDetection
from moose_wall.wall import InvisibleWallMonitor, WallLine


def draw_wall_overlay(
    frame_bgr: np.ndarray,
    wall: WallLine,
    detections: Sequence[TrackedDetection],
    monitor: InvisibleWallMonitor,
    *,
    alert_active: bool = False,
) -> np.ndarray:
    """Draw the Invisible Wall tripwire, animal tracks, footpoints, and HUD."""
    canvas = frame_bgr.copy()
    h, w = canvas.shape[:2]
    (x1, y1), (x2, y2) = wall.to_pixels(w, h)
    pt1 = (int(round(x1)), int(round(y1)))
    pt2 = (int(round(x2)), int(round(y2)))

    # Glowing wall line: bright green when clear, vivid red on breach
    line_color = (40, 40, 255) if alert_active else (60, 220, 80)
    glow_color = (0, 0, 180) if alert_active else (30, 140, 40)

    overlay = canvas.copy()
    cv2.line(overlay, pt1, pt2, glow_color, thickness=12, lineType=cv2.LINE_AA)
    cv2.addWeighted(overlay, 0.35, canvas, 0.65, 0.0, canvas)
    cv2.line(canvas, pt1, pt2, line_color, thickness=3, lineType=cv2.LINE_AA)
    cv2.circle(canvas, pt1, 6, line_color, -1, cv2.LINE_AA)
    cv2.circle(canvas, pt2, 6, line_color, -1, cv2.LINE_AA)

    # Draw perpendicular arrow pointing toward the "IN" side
    mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length > 1.0:
        # In image coords (+Y down), cross(wall, v) < 0 points to (dy, -dx).
        nx, ny = dy / length, -dx / length
        arrow_end = (int(round(mx + nx * 36.0)), int(round(my + ny * 36.0)))
        arrow_start = (int(round(mx)), int(round(my)))
        cv2.arrowedLine(
            canvas,
            arrow_start,
            arrow_end,
            line_color,
            thickness=2,
            tipLength=0.35,
            line_type=cv2.LINE_AA,
        )
        cv2.putText(
            canvas,
            "IN",
            (arrow_end[0] + 6, arrow_end[1] + 5),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            line_color,
            2,
            cv2.LINE_AA,
        )

    # Draw trails, bounding boxes, and ground footpoints
    for det in detections:
        bx1, by1, bx2, by2 = [int(round(v)) for v in det.bbox]
        box_color = (50, 80, 255) if alert_active else (0, 215, 255)
        cv2.rectangle(canvas, (bx1, by1), (bx2, by2), box_color, 2, cv2.LINE_AA)

        label = f"#{det.track_id} {det.class_name} {det.confidence:.2f}"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.55, 2)
        cv2.rectangle(canvas, (bx1, max(0, by1 - th - 8)), (bx1 + tw + 8, by1), box_color, -1)
        cv2.putText(
            canvas,
            label,
            (bx1 + 4, max(th + 2, by1 - 4)),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.55,
            (15, 15, 15),
            2,
            cv2.LINE_AA,
        )

        # Footpoint dot
        fx, fy = int(round(det.footpoint_px[0])), int(round(det.footpoint_px[1]))
        cv2.circle(canvas, (fx, fy), 6, (255, 255, 255), -1, cv2.LINE_AA)
        cv2.circle(canvas, (fx, fy), 4, line_color, -1, cv2.LINE_AA)

        # Motion trail
        trail = monitor.trails.get(det.track_id)
        if trail and len(trail) >= 2:
            pts = np.array([[int(round(px)), int(round(py))] for px, py in trail], dtype=np.int32)
            cv2.polylines(canvas, [pts], isClosed=False, color=box_color, thickness=2, lineType=cv2.LINE_AA)

    # Top HUD bar
    hud_h = 44
    hud_overlay = canvas.copy()
    hud_bg = (20, 20, 160) if alert_active else (25, 35, 25)
    cv2.rectangle(hud_overlay, (0, 0), (w, hud_h), hud_bg, -1)
    cv2.addWeighted(hud_overlay, 0.75, canvas, 0.25, 0.0, canvas)

    status_text = "MOOSE WALL BREACHED!" if alert_active else "INVISIBLE MOOSE WALL: CLEAR"
    metrics_text = f"IN: {monitor.total_in}   OUT: {monitor.total_out}   TOTAL: {monitor.total_breaches}"
    cv2.putText(
        canvas,
        status_text,
        (14, 29),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.72,
        (255, 255, 255),
        2,
        cv2.LINE_AA,
    )
    (mw, _), _ = cv2.getTextSize(metrics_text, cv2.FONT_HERSHEY_SIMPLEX, 0.62, 2)
    cv2.putText(
        canvas,
        metrics_text,
        (max(14, w - mw - 14), 29),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.62,
        (230, 240, 230),
        2,
        cv2.LINE_AA,
    )

    return canvas
