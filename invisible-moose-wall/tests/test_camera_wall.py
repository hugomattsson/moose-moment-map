"""Offline end-to-end tests for the Camera-Based Invisible Moose Wall.

Run with:
    .venv/bin/python tests/test_camera_wall.py
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

import cv2

REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from moose_wall.detector import MockBackend, TrackedDetection, WildlifeTracker
from moose_wall.pipeline import generate_synthetic_moose_clip, process_video
from moose_wall.road import SAMPLE_ROAD_PRESETS, RoadCorridorZone, auto_detect_road_polygon
from moose_wall.wall import InvisibleWallMonitor, WallLine, segments_intersect_with_direction


def test_line_crossing_geometry() -> None:
    # Vertical wall at x=500 from y=100 (top) to y=900 (bottom)
    p1, p2 = (500.0, 100.0), (500.0, 900.0)
    assert segments_intersect_with_direction((450.0, 500.0), (550.0, 500.0), p1, p2) == "IN"
    assert segments_intersect_with_direction((550.0, 500.0), (450.0, 500.0), p1, p2) == "OUT"
    assert segments_intersect_with_direction((450.0, 500.0), (480.0, 500.0), p1, p2) is None
    assert segments_intersect_with_direction((450.0, 50.0), (550.0, 50.0), p1, p2) is None
    assert segments_intersect_with_direction((450.0, 100.0), (450.0, 900.0), p1, p2) is None
    print("[PASS] Line crossing geometry (IN, OUT, miss, parallel)")


def test_size_filter_and_cooldown() -> None:
    wall = WallLine(p1=(0.5, 0.1), p2=(0.5, 0.9))
    mon = InvisibleWallMonitor(wall=wall, min_box_height_ratio=0.15, cooldown_s=2.0)

    # Small bird (bbox height = 30px / 500px = 6% < 15%) should be ignored
    small_1 = TrackedDetection(0, 1, 0, "animal", 0.9, (200, 300, 230, 330), (215, 330))
    small_2 = TrackedDetection(1, 1, 0, "animal", 0.9, (290, 300, 320, 330), (305, 330))
    assert mon.update([small_1], 500, 500, 0.0) == []
    assert mon.update([small_2], 500, 500, 0.1) == []
    assert mon.total_breaches == 0

    # Large moose (bbox height = 150px / 500px = 30% >= 15%) should trigger once
    moose_1 = TrackedDetection(2, 2, 0, "animal", 0.95, (180, 200, 240, 350), (210, 350))
    moose_2 = TrackedDetection(3, 2, 0, "animal", 0.95, (250, 200, 310, 350), (280, 350))
    moose_jitter = TrackedDetection(4, 2, 0, "animal", 0.95, (190, 200, 250, 350), (220, 350))
    assert mon.update([moose_1], 500, 500, 1.0) == []
    breaches = mon.update([moose_2], 500, 500, 1.1)
    assert len(breaches) == 1 and breaches[0].direction == "IN"
    # Immediate jitter back within cooldown_s=2.0 should NOT double-trigger
    assert mon.update([moose_jitter], 500, 500, 1.3) == []
    assert mon.total_breaches == 1
    print("[PASS] Size filter (moose vs small animal) and cooldown deduplication")


def test_end_to_end_synthetic_moose_pipeline() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        raw_vid, dets = generate_synthetic_moose_clip(tmp / "moose.mp4", num_frames=45)
        out_vid = tmp / "annotated.mp4"
        out_log = tmp / "breaches.jsonl"
        out_snaps = tmp / "snapshots"

        wall = WallLine(p1=(0.50, 0.15), p2=(0.50, 0.90))
        tracker = WildlifeTracker(backend=MockBackend(detections_by_frame=dets), frame_rate=15)

        breaches = process_video(
            raw_vid,
            wall,
            tracker,
            output_video_path=out_vid,
            events_log_path=out_log,
            snapshots_dir=out_snaps,
            min_box_height_ratio=0.15,
            trigger_direction="BOTH",
        )

        assert len(breaches) == 1, f"Expected 1 breach, got {len(breaches)}"
        b = breaches[0]
        assert b.direction == "IN", f"Expected direction IN, got {b.direction}"
        assert b.class_name == "animal"
        assert b.snapshot_path is not None and Path(b.snapshot_path).is_file()

        # Verify annotated MP4 is readable
        cap = cv2.VideoCapture(str(out_vid))
        assert cap.isOpened()
        frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        cap.release()
        assert frame_count == 45, f"Expected 45 annotated frames, got {frame_count}"

        # Verify JSONL schema
        lines = [line for line in out_log.read_text(encoding="utf-8").splitlines() if line.strip()]
        assert len(lines) == 1
        entry = json.loads(lines[0])
        for key in ("event_id", "frame", "timestamp_s", "track_id", "class_name", "direction", "footpoint_px", "bbox"):
            assert key in entry, f"Missing key {key} in breach JSONL"

    print(
        f"[PASS] End-to-end synthetic moose pipeline: 1 breach ({b.direction}) at frame {b.frame}, "
        f"45-frame MP4 + snapshot + JSONL verified"
    )


def test_road_corridor_perspective_buffer() -> None:
    # Road trapezoid: narrower at top (y=0.5), wider at bottom (y=1.0)
    zone = RoadCorridorZone(
        road_polygon=((0.45, 0.50), (0.55, 0.50), (0.75, 1.00), (0.25, 1.00)),
        buffer_m=3.0,
        road_width_m=6.0,
    )
    assert zone.classify_point(500, 900, 1000, 1000) == "ON_ROAD"
    # Just outside road edge at y=900 -> IN_BUFFER
    assert zone.classify_point(200, 900, 1000, 1000) == "IN_BUFFER"
    # Far in the forest -> CLEAR
    assert zone.classify_point(10, 200, 1000, 1000) == "CLEAR"
    # Perspective check: buffer at bottom should be wider than buffer near top
    road_mask, buf_mask = zone.build_masks(1000, 1000)
    top_w = int((buf_mask[550] > 0).sum())
    bot_w = int((buf_mask[950] > 0).sum())
    assert bot_w > top_w * 2, f"Expected perspective widening: top={top_w}, bot={bot_w}"
    assert len(SAMPLE_ROAD_PRESETS) == 3
    print(f"[PASS] RoadCorridorZone perspective buffer (top_w={top_w}px, bot_w={bot_w}px)")


def main() -> None:
    test_line_crossing_geometry()
    test_size_filter_and_cooldown()
    test_road_corridor_perspective_buffer()
    test_end_to_end_synthetic_moose_pipeline()
    print("\nAll Camera Invisible Moose Wall tests passed.")


if __name__ == "__main__":
    main()
