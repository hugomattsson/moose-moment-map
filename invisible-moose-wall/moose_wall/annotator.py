"""Modern OpenCV overlay renderer for the Camera-Based Invisible Moose Wall."""

from __future__ import annotations

import math
from typing import Sequence

import cv2
import numpy as np

from moose_wall.detector import TrackedDetection
from moose_wall.road import RoadCorridorZone, ZoneStatus
from moose_wall.wall import InvisibleWallMonitor, WallLine


def _draw_corner_box(
    canvas: np.ndarray,
    x1: int,
    y1: int,
    x2: int,
    y2: int,
    color: tuple[int, int, int],
) -> None:
    """Draw a sleek translucent box with crisp corner brackets."""
    overlay = canvas.copy()
    cv2.rectangle(overlay, (x1, y1), (x2, y2), color, -1)
    cv2.addWeighted(overlay, 0.08, canvas, 0.92, 0.0, canvas)
    cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 1, cv2.LINE_AA)

    clen = max(12, min(28, int(min(x2 - x1, y2 - y1) * 0.18)))
    t = 3
    # Top-left
    cv2.line(canvas, (x1, y1), (x1 + clen, y1), color, t, cv2.LINE_AA)
    cv2.line(canvas, (x1, y1), (x1, y1 + clen), color, t, cv2.LINE_AA)
    # Top-right
    cv2.line(canvas, (x2, y1), (x2 - clen, y1), color, t, cv2.LINE_AA)
    cv2.line(canvas, (x2, y1), (x2, y1 + clen), color, t, cv2.LINE_AA)
    # Bottom-left
    cv2.line(canvas, (x1, y2), (x1 + clen, y2), color, t, cv2.LINE_AA)
    cv2.line(canvas, (x1, y2), (x1, y2 - clen), color, t, cv2.LINE_AA)
    # Bottom-right
    cv2.line(canvas, (x2, y2), (x2 - clen, y2), color, t, cv2.LINE_AA)
    cv2.line(canvas, (x2, y2), (x2, y2 - clen), color, t, cv2.LINE_AA)


def _draw_pill_label(
    canvas: np.ndarray,
    text: str,
    x: int,
    y: int,
    accent: tuple[int, int, int],
) -> None:
    """Draw a clean dark translucent pill badge with an accent indicator dot."""
    font = cv2.FONT_HERSHEY_SIMPLEX
    scale = 0.52
    thickness = 1
    (tw, th), baseline = cv2.getTextSize(text, font, scale, thickness)
    pad_x, pad_y = 10, 6
    dot_space = 14
    pw = tw + pad_x * 2 + dot_space
    ph = th + pad_y * 2

    px1 = max(4, min(x, canvas.shape[1] - pw - 4))
    py2 = max(ph + 4, y - 6)
    py1 = py2 - ph
    px2 = px1 + pw

    overlay = canvas.copy()
    cv2.rectangle(overlay, (px1, py1), (px2, py2), (18, 24, 32), -1)
    cv2.addWeighted(overlay, 0.82, canvas, 0.18, 0.0, canvas)
    cv2.rectangle(canvas, (px1, py1), (px2, py2), accent, 1, cv2.LINE_AA)
    cv2.circle(canvas, (px1 + 11, (py1 + py2) // 2), 4, accent, -1, cv2.LINE_AA)
    cv2.putText(
        canvas,
        text,
        (px1 + dot_space + pad_x - 2, py2 - pad_y - baseline // 2 + 1),
        font,
        scale,
        (240, 246, 252),
        thickness,
        cv2.LINE_AA,
    )


def _draw_footpoint(canvas: np.ndarray, fx: int, fy: int, color: tuple[int, int, int]) -> None:
    """Draw a clean ground-contact target ring."""
    cv2.circle(canvas, (fx, fy), 9, color, 2, cv2.LINE_AA)
    cv2.circle(canvas, (fx, fy), 4, (255, 255, 255), -1, cv2.LINE_AA)


def draw_road_zone_overlay(
    frame_bgr: np.ndarray,
    zone: RoadCorridorZone,
    detections: Sequence[TrackedDetection],
    *,
    remap_wildlife_label: bool = False,
    show_hud: bool = False,
) -> tuple[np.ndarray, list[ZoneStatus]]:
    """Render sleek translucent road corridor, perspective buffer wall, and detections."""
    canvas = frame_bgr.copy()
    h, w = canvas.shape[:2]
    road_mask, buffer_mask = zone.build_masks(w, h)
    buffer_only = cv2.bitwise_and(buffer_mask, cv2.bitwise_not(road_mask))

    statuses: list[ZoneStatus] = []
    for det in detections:
        fx, fy = det.footpoint_px
        ix = min(max(0, int(round(fx))), w - 1)
        iy = min(max(0, int(round(fy))), h - 1)
        if road_mask[iy, ix] > 0:
            statuses.append("ON_ROAD")
        elif buffer_mask[iy, ix] > 0:
            statuses.append("IN_BUFFER")
        else:
            statuses.append("CLEAR")

    has_on_road = any(s == "ON_ROAD" for s in statuses)
    has_in_buffer = any(s == "IN_BUFFER" for s in statuses)

    # Subtle modern translucent fills (BGR)
    # Emerald #22C55E -> (94, 197, 34), Amber #F59E0B -> (11, 158, 245), Coral #EF4444 -> (68, 68, 239)
    tint = canvas.copy()
    if has_on_road:
        tint[road_mask > 0] = (68, 68, 239)
        tint[buffer_only > 0] = (11, 158, 245)
    elif has_in_buffer:
        tint[road_mask > 0] = (60, 65, 190)
        tint[buffer_only > 0] = (11, 158, 245)
    else:
        tint[road_mask > 0] = (110, 80, 60)
        tint[buffer_only > 0] = (94, 197, 34)
    cv2.addWeighted(tint, 0.22, canvas, 0.78, 0.0, canvas)

    # Crisp inner road edge
    road_pts = zone.road_pixels(w, h)
    if len(road_pts) >= 3:
        inner_col = (95, 95, 245) if has_on_road else (180, 195, 210)
        cv2.polylines(canvas, [road_pts], isClosed=True, color=inner_col, thickness=1, lineType=cv2.LINE_AA)

    # Soft glowing outer Invisible Wall boundary
    outer_pts = zone.buffer_contour_pixels(w, h)
    if len(outer_pts) >= 3:
        wall_col = (68, 68, 239) if has_on_road else ((11, 158, 245) if has_in_buffer else (94, 197, 34))
        glow = canvas.copy()
        cv2.polylines(glow, [outer_pts], isClosed=True, color=wall_col, thickness=8, lineType=cv2.LINE_AA)
        cv2.addWeighted(glow, 0.30, canvas, 0.70, 0.0, canvas)
        cv2.polylines(canvas, [outer_pts], isClosed=True, color=wall_col, thickness=2, lineType=cv2.LINE_AA)

    # Draw sleek corner-bracket detections + pill badges
    for det, status in zip(detections, statuses):
        bx1, by1, bx2, by2 = [int(round(v)) for v in det.bbox]
        if status == "ON_ROAD":
            box_col = (68, 68, 239)
            badge = "ON ROAD"
        elif status == "IN_BUFFER":
            box_col = (11, 158, 245)
            badge = f"IN {zone.buffer_m:.1f}m WALL"
        else:
            box_col = (94, 197, 34)
            badge = "FOREST"

        _draw_corner_box(canvas, bx1, by1, bx2, by2, box_col)
        display_cls = (
            "moose"
            if (remap_wildlife_label and det.class_name.lower() in {"cow", "horse", "sheep", "bear", "animal"})
            else det.class_name
        )
        _draw_pill_label(canvas, f"{display_cls} {int(round(det.confidence * 100))}%  |  {badge}", bx1, by1, box_col)
        _draw_footpoint(canvas, int(round(det.footpoint_px[0])), int(round(det.footpoint_px[1])), box_col)

    if show_hud:
        hud = canvas.copy()
        hud_bg = (30, 30, 140) if has_on_road else ((20, 90, 150) if has_in_buffer else (22, 32, 26))
        cv2.rectangle(hud, (0, 0), (w, 40), hud_bg, -1)
        cv2.addWeighted(hud, 0.78, canvas, 0.22, 0.0, canvas)
        hud_text = (
            "CRITICAL: MOOSE ON ROAD"
            if has_on_road
            else (f"WALL BREACHED ({zone.buffer_m:.1f}m)" if has_in_buffer else f"WALL CLEAR ({zone.buffer_m:.1f}m)")
        )
        cv2.putText(canvas, hud_text, (14, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (240, 246, 252), 2, cv2.LINE_AA)

    return canvas, statuses


def draw_wall_overlay(
    frame_bgr: np.ndarray,
    wall: WallLine,
    detections: Sequence[TrackedDetection],
    monitor: InvisibleWallMonitor,
    *,
    alert_active: bool = False,
    show_hud: bool = True,
) -> np.ndarray:
    """Draw the sleek line tripwire, animal tracks, footpoints, and optional HUD."""
    canvas = frame_bgr.copy()
    h, w = canvas.shape[:2]
    (x1, y1), (x2, y2) = wall.to_pixels(w, h)
    pt1 = (int(round(x1)), int(round(y1)))
    pt2 = (int(round(x2)), int(round(y2)))

    line_color = (68, 68, 239) if alert_active else (94, 197, 34)

    overlay = canvas.copy()
    cv2.line(overlay, pt1, pt2, line_color, thickness=10, lineType=cv2.LINE_AA)
    cv2.addWeighted(overlay, 0.28, canvas, 0.72, 0.0, canvas)
    cv2.line(canvas, pt1, pt2, line_color, thickness=2, lineType=cv2.LINE_AA)
    cv2.circle(canvas, pt1, 5, line_color, -1, cv2.LINE_AA)
    cv2.circle(canvas, pt2, 5, line_color, -1, cv2.LINE_AA)

    mx, my = (x1 + x2) / 2.0, (y1 + y2) / 2.0
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy)
    if length > 1.0:
        nx, ny = dy / length, -dx / length
        arrow_end = (int(round(mx + nx * 32.0)), int(round(my + ny * 32.0)))
        cv2.arrowedLine(
            canvas,
            (int(round(mx)), int(round(my))),
            arrow_end,
            line_color,
            thickness=2,
            tipLength=0.35,
            line_type=cv2.LINE_AA,
        )

    for det in detections:
        bx1, by1, bx2, by2 = [int(round(v)) for v in det.bbox]
        box_color = (68, 68, 239) if alert_active else (11, 158, 245)
        _draw_corner_box(canvas, bx1, by1, bx2, by2, box_color)
        _draw_pill_label(canvas, f"#{det.track_id} {det.class_name} {int(round(det.confidence * 100))}%", bx1, by1, box_color)
        _draw_footpoint(canvas, int(round(det.footpoint_px[0])), int(round(det.footpoint_px[1])), line_color)

        trail = monitor.trails.get(det.track_id)
        if trail and len(trail) >= 2:
            pts = np.array([[int(round(px)), int(round(py))] for px, py in trail], dtype=np.int32)
            cv2.polylines(canvas, [pts], isClosed=False, color=box_color, thickness=2, lineType=cv2.LINE_AA)

    if show_hud:
        hud_overlay = canvas.copy()
        hud_bg = (30, 30, 140) if alert_active else (18, 24, 32)
        cv2.rectangle(hud_overlay, (0, 0), (w, 40), hud_bg, -1)
        cv2.addWeighted(hud_overlay, 0.78, canvas, 0.22, 0.0, canvas)
        status_text = "MOOSE WALL BREACHED" if alert_active else "INVISIBLE MOOSE WALL: CLEAR"
        metrics_text = f"IN {monitor.total_in}  |  OUT {monitor.total_out}  |  TOTAL {monitor.total_breaches}"
        cv2.putText(canvas, status_text, (14, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.60, (240, 246, 252), 2, cv2.LINE_AA)
        (mw, _), _ = cv2.getTextSize(metrics_text, cv2.FONT_HERSHEY_SIMPLEX, 0.54, 1)
        cv2.putText(canvas, metrics_text, (max(14, w - mw - 14), 26), cv2.FONT_HERSHEY_SIMPLEX, 0.54, (200, 215, 225), 1, cv2.LINE_AA)

    return canvas
