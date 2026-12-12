"""Video processing pipeline and synthetic moose demo generator.

Examples:
    python -m moose_wall.pipeline --demo
    python -m moose_wall.pipeline --input data/raw/moose.mp4 --backend megadetector
    python -m moose_wall.pipeline --input data/raw/test.mp4 --backend yolo
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import replace
from pathlib import Path
from typing import Callable

import cv2
import numpy as np
import supervision as sv

from moose_wall.annotator import draw_wall_overlay
from moose_wall.detector import MockBackend, WildlifeTracker, create_tracker
from moose_wall.wall import InvisibleWallMonitor, TriggerDirection, WallBreach, WallLine


def _draw_synthetic_moose(frame: np.ndarray, cx: int, foot_y: int, scale: float = 1.0) -> tuple[int, int, int, int]:
    """Draw a clean stylized moose silhouette and return its bounding box."""
    body_w = int(110 * scale)
    body_h = int(52 * scale)
    leg_h = int(68 * scale)
    body_cy = foot_y - leg_h - body_h // 2

    dark_brown = (35, 50, 75)
    antler_col = (90, 120, 150)

    # Legs
    for dx in (-body_w // 3, -body_w // 6, body_w // 6, body_w // 3):
        cv2.line(frame, (cx + dx, body_cy + body_h // 3), (cx + dx, foot_y), dark_brown, max(4, int(7 * scale)), cv2.LINE_AA)

    # Torso
    cv2.ellipse(frame, (cx, body_cy), (body_w // 2, body_h // 2), 0, 0, 360, dark_brown, -1, cv2.LINE_AA)

    # Neck + Head (facing right)
    head_x = cx + body_w // 2 + int(22 * scale)
    head_y = body_cy - int(22 * scale)
    cv2.line(frame, (cx + body_w // 3, body_cy - 6), (head_x - 8, head_y + 4), dark_brown, max(10, int(18 * scale)), cv2.LINE_AA)
    cv2.ellipse(frame, (head_x, head_y), (int(26 * scale), int(15 * scale)), 10, 0, 360, dark_brown, -1, cv2.LINE_AA)

    # Antlers
    ant_base = (head_x - int(6 * scale), head_y - int(12 * scale))
    for ax, ay in ((-18, -32), (-4, -38), (12, -30)):
        cv2.line(
            frame,
            ant_base,
            (ant_base[0] + int(ax * scale), ant_base[1] + int(ay * scale)),
            antler_col,
            max(2, int(4 * scale)),
            cv2.LINE_AA,
        )

    x1 = cx - body_w // 2 - int(8 * scale)
    x2 = head_x + int(28 * scale)
    y1 = ant_base[1] - int(40 * scale)
    y2 = foot_y
    return x1, y1, x2, y2


def generate_synthetic_moose_clip(
    output_path: str | Path,
    *,
    width: int = 960,
    height: int = 540,
    fps: int = 15,
    num_frames: int = 60,
) -> tuple[Path, dict[int, sv.Detections]]:
    """Create a synthetic forest-road MP4 with a moose crossing from left to right."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    fourcc = cv2.VideoWriter_fourcc(*"mp4v")
    writer = cv2.VideoWriter(str(out), fourcc, float(fps), (width, height))
    if not writer.isOpened():
        raise RuntimeError(f"Could not open VideoWriter for {out}")

    detections_by_frame: dict[int, sv.Detections] = {}
    for idx in range(num_frames):
        frame = np.zeros((height, width, 3), dtype=np.uint8)
        # Forest background (left) + twilight sky (top) + asphalt road (right/bottom)
        frame[: height // 3, :] = (75, 65, 50)
        frame[height // 3 :, : width // 2] = (38, 72, 42)
        frame[height // 3 :, width // 2 :] = (58, 58, 62)

        # Road dashed center line
        road_mid = int(width * 0.78)
        for y in range(height // 3 + 20, height, 60):
            cv2.line(frame, (road_mid, y), (road_mid, min(height, y + 32)), (210, 210, 210), 4)

        # Stylized pine trees on forest side
        for tx in (70, 175, 290, 385):
            cv2.rectangle(frame, (tx - 6, height // 3 - 10), (tx + 6, height // 3 + 45), (30, 42, 60), -1)
            pts = np.array([[tx, height // 3 - 95], [tx - 38, height // 3 + 5], [tx + 38, height // 3 + 5]], np.int32)
            cv2.fillPoly(frame, [pts], (25, 65, 32))

        # Moose walks from left forest into the road
        progress = idx / max(1, num_frames - 1)
        cx = int(120 + progress * (width - 260))
        foot_y = int(height * 0.78 + 10 * np.sin(progress * 6.0))
        x1, y1, x2, y2 = _draw_synthetic_moose(frame, cx, foot_y, scale=1.05)

        detections_by_frame[idx] = sv.Detections(
            xyxy=np.array([[float(x1), float(y1), float(x2), float(y2)]], dtype=np.float32),
            confidence=np.array([0.94], dtype=np.float32),
            class_id=np.array([0], dtype=int),
        )
        writer.write(frame)

    writer.release()
    return out, detections_by_frame


def process_video(
    video_path: str | Path,
    wall: WallLine,
    tracker: WildlifeTracker,
    *,
    output_video_path: str | Path | None = None,
    events_log_path: str | Path | None = None,
    snapshots_dir: str | Path | None = None,
    min_box_height_ratio: float = 0.0,
    trigger_direction: TriggerDirection = "BOTH",
    cooldown_s: float = 2.0,
    alert_hold_s: float = 1.5,
    on_breach: Callable[[WallBreach], None] | None = None,
) -> list[WallBreach]:
    """Run wildlife detection + Invisible Wall breach monitoring over a video file."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Could not open video: {video_path}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 15.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))

    writer: cv2.VideoWriter | None = None
    if output_video_path is not None:
        out_vid = Path(output_video_path)
        out_vid.parent.mkdir(parents=True, exist_ok=True)
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(out_vid), fourcc, float(fps), (width, height))

    snap_root: Path | None = None
    if snapshots_dir is not None:
        snap_root = Path(snapshots_dir)
        snap_root.mkdir(parents=True, exist_ok=True)

    log_file: Path | None = None
    if events_log_path is not None:
        log_file = Path(events_log_path)
        log_file.parent.mkdir(parents=True, exist_ok=True)
        log_file.write_text("", encoding="utf-8")

    monitor = InvisibleWallMonitor(
        wall=wall,
        trigger_direction=trigger_direction,
        min_box_height_ratio=min_box_height_ratio,
        cooldown_s=cooldown_s,
    )
    tracker.reset()

    all_breaches: list[WallBreach] = []
    last_breach_ts = -1e9
    frame_idx = 0

    try:
        while True:
            ok, frame_bgr = cap.read()
            if not ok:
                break

            timestamp_s = frame_idx / float(fps)
            detections = tracker.process_frame(frame_bgr, frame_idx=frame_idx)
            new_breaches = monitor.update(detections, width, height, timestamp_s)
            if new_breaches:
                last_breach_ts = timestamp_s

            alert_active = (timestamp_s - last_breach_ts) <= alert_hold_s
            annotated = draw_wall_overlay(
                frame_bgr,
                wall,
                detections,
                monitor,
                alert_active=alert_active,
            )

            for breach in new_breaches:
                saved_breach = breach
                if snap_root is not None:
                    snap_path = snap_root / f"breach_{breach.event_id:03d}_frame_{breach.frame:04d}.jpg"
                    cv2.imwrite(str(snap_path), annotated)
                    saved_breach = replace(breach, snapshot_path=str(snap_path))
                all_breaches.append(saved_breach)
                if log_file is not None:
                    with log_file.open("a", encoding="utf-8") as f:
                        f.write(json.dumps(saved_breach.to_dict()) + "\n")
                if on_breach is not None:
                    on_breach(saved_breach)

            if writer is not None:
                writer.write(annotated)
            frame_idx += 1
    finally:
        cap.release()
        if writer is not None:
            writer.release()

    return all_breaches


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description="Camera-based Invisible Moose Wall pipeline.")
    parser.add_argument("--demo", action="store_true", help="Generate and run the synthetic moose crossing demo.")
    parser.add_argument("--input", default=None, help="Input video path.")
    parser.add_argument("--backend", default="yolo", choices=["yolo", "megadetector"], help="Detector backend.")
    parser.add_argument("--model", default="yolov8n.pt", help="YOLO weights path/name (or MDV5A for MegaDetector).")
    parser.add_argument("--conf", type=float, default=0.25, help="Detection confidence threshold.")
    parser.add_argument("--min-height", type=float, default=0.0, help="Min bbox height ratio (0.0-1.0) to trigger.")
    parser.add_argument("--direction", default="BOTH", choices=["BOTH", "IN", "OUT"], help="Crossing direction filter.")
    parser.add_argument("--wall", nargs=4, type=float, default=[0.5, 0.15, 0.5, 0.90], metavar=("X1", "Y1", "X2", "Y2"))
    parser.add_argument("--output", default="data/outputs/annotated.mp4", help="Annotated output MP4 path.")
    parser.add_argument("--log", default="data/outputs/breaches.jsonl", help="JSONL breach events path.")
    parser.add_argument("--snapshots", default="data/outputs/snapshots", help="Directory for breach JPG snapshots.")
    args = parser.parse_args(argv)

    wall = WallLine(p1=(args.wall[0], args.wall[1]), p2=(args.wall[2], args.wall[3]))

    if args.demo:
        demo_vid, dets = generate_synthetic_moose_clip("data/outputs/synthetic_moose.mp4")
        tracker = WildlifeTracker(backend=MockBackend(detections_by_frame=dets), frame_rate=15)
        input_path = demo_vid
    else:
        if not args.input:
            parser.error("Provide --input VIDEO or use --demo.")
        input_path = Path(args.input)
        tracker = create_tracker(
            backend=args.backend,
            model_name=args.model,
            model_version=args.model if args.backend == "megadetector" else "MDV5A",
            conf_threshold=args.conf,
        )

    def _print_breach(b: WallBreach) -> None:
        print(
            f"[BREACH #{b.event_id}] t={b.timestamp_s:.2f}s frame={b.frame} "
            f"track={b.track_id} class={b.class_name} dir={b.direction} conf={b.confidence:.2f}"
        )

    breaches = process_video(
        input_path,
        wall,
        tracker,
        output_video_path=args.output,
        events_log_path=args.log,
        snapshots_dir=args.snapshots,
        min_box_height_ratio=args.min_height,
        trigger_direction=args.direction,
        on_breach=_print_breach,
    )
    print(f"Done. Total breaches: {len(breaches)} | Video: {args.output} | Log: {args.log}")


if __name__ == "__main__":
    main(sys.argv[1:])
