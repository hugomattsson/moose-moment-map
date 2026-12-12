"""Interactive Streamlit App — Camera-Based Invisible Moose Wall.

Supports:
- Built-in Synthetic Moose Demo (zero setup, offline)
- Uploaded trail-camera video or image (.mp4, .mov, .avi, .jpg, .png)
- Live Webcam feed (real-time crossing alerts with YOLO proxy)
- MegaDetector (PytorchWildlife) and YOLOv8 (ultralytics) backends
- Interactive 2-click OR slider placement of the virtual Invisible Wall
"""

from __future__ import annotations

import tempfile
import time
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
import streamlit as st
from PIL import Image
from streamlit_image_coordinates import streamlit_image_coordinates

from moose_wall.annotator import draw_wall_overlay
from moose_wall.detector import (
    MockBackend,
    WildlifeTracker,
    create_tracker,
    is_megadetector_available,
)
from moose_wall.pipeline import generate_synthetic_moose_clip, process_video
from moose_wall.wall import InvisibleWallMonitor, TriggerDirection, WallBreach, WallLine


def _init_state() -> None:
    defaults = {
        "wall_x1": 0.50,
        "wall_y1": 0.15,
        "wall_x2": 0.50,
        "wall_y2": 0.90,
        "click_points": [],
        "last_click": None,
        "breaches": [],
        "last_output_video": None,
        "webcam_running": False,
    }
    for k, v in defaults.items():
        if k not in st.session_state:
            st.session_state[k] = v


def _read_first_frame(video_path: Path) -> np.ndarray | None:
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    ok, frame = cap.read()
    cap.release()
    return frame if ok else None


@st.cache_resource
def _load_tracker(backend: str, model_name: str, conf: float) -> WildlifeTracker:
    return create_tracker(
        backend=backend,
        model_name=model_name,
        model_version=model_name if backend == "megadetector" else "MDV5A",
        conf_threshold=conf,
    )


def _current_wall() -> WallLine:
    return WallLine(
        p1=(float(st.session_state.wall_x1), float(st.session_state.wall_y1)),
        p2=(float(st.session_state.wall_x2), float(st.session_state.wall_y2)),
    )


def _render_breach_table(breaches: list[WallBreach]) -> None:
    if not breaches:
        st.caption("No wall breaches detected yet.")
        return
    rows = [
        {
            "Event #": b.event_id,
            "Time (s)": round(b.timestamp_s, 2),
            "Frame": b.frame,
            "Track ID": b.track_id,
            "Class": b.class_name,
            "Confidence": round(b.confidence, 2),
            "Direction": b.direction,
        }
        for b in breaches
    ]
    st.dataframe(pd.DataFrame(rows), use_container_width=True)

    snaps = [b for b in breaches if b.snapshot_path and Path(b.snapshot_path).is_file()]
    if snaps:
        st.subheader("Breach Snapshots")
        cols = st.columns(min(3, len(snaps)))
        for idx, breach in enumerate(snaps[:6]):
            with cols[idx % len(cols)]:
                st.image(
                    breach.snapshot_path,
                    caption=f"#{breach.event_id} {breach.class_name} ({breach.direction}) @ {breach.timestamp_s:.2f}s",
                    use_container_width=True,
                )


def main() -> None:
    st.set_page_config(
        page_title="Invisible Moose Wall — Camera + MegaDetector",
        page_icon="🦌",
        layout="wide",
    )
    _init_state()

    st.title("Invisible Moose Wall")
    st.caption(
        "Camera-based virtual tripwire powered by MegaDetector / YOLOv8 + ByteTrack. "
        "Place the invisible wall line across the road edge and get instant directional breach alerts."
    )

    md_ready = is_megadetector_available()

    with st.sidebar:
        st.header("1. Camera Source")
        source = st.radio(
            "Input",
            ["Built-in Synthetic Moose Demo", "Upload Video / Image", "Live Webcam"],
            index=0,
        )

        st.divider()
        st.header("2. Detector")
        if source == "Built-in Synthetic Moose Demo":
            backend_choice = "Synthetic Demo Detector"
            st.info("Using built-in synthetic moose clip & detector (100% offline).")
            model_name = "mock"
        else:
            backend_options = ["YOLOv8 (Fast Proxy)", "MegaDetector (PytorchWildlife)"]
            backend_choice = st.selectbox("Model Backend", backend_options, index=0)
            if backend_choice.startswith("MegaDetector"):
                if not md_ready:
                    st.warning(
                        "`PytorchWildlife` is not installed in this environment. "
                        "Install it on Linux/CUDA/Apple Silicon with `pip install PytorchWildlife`, "
                        "or use YOLOv8 (which also loads MegaDetector V6 `.pt` weights)."
                    )
                model_name = st.text_input("MegaDetector Version", value="MDV5A")
            else:
                model_name = st.text_input("YOLO / MDv6 Weights", value="yolov8n.pt")

        conf_threshold = st.slider("Confidence Threshold", 0.10, 0.90, 0.25, 0.05)
        min_height_pct = st.slider(
            "Min Animal Height (% of frame — moose filter)",
            0,
            60,
            0,
            2,
        )
        direction: TriggerDirection = st.selectbox("Trigger Direction", ["BOTH", "IN", "OUT"], index=0)  # type: ignore[assignment]

        st.divider()
        st.header("3. Invisible Wall Line")
        st.caption("Adjust sliders or click 2 points directly on the preview image.")
        st.session_state.wall_x1 = st.slider("Start X", 0.0, 1.0, float(st.session_state.wall_x1), 0.02)
        st.session_state.wall_y1 = st.slider("Start Y", 0.0, 1.0, float(st.session_state.wall_y1), 0.02)
        st.session_state.wall_x2 = st.slider("End X", 0.0, 1.0, float(st.session_state.wall_x2), 0.02)
        st.session_state.wall_y2 = st.slider("End Y", 0.0, 1.0, float(st.session_state.wall_y2), 0.02)

    wall = _current_wall()

    # --- Source 1: Built-in Synthetic Moose Demo ---
    if source == "Built-in Synthetic Moose Demo":
        demo_dir = Path("data/outputs/demo")
        demo_vid, demo_dets = generate_synthetic_moose_clip(demo_dir / "synthetic_moose.mp4")
        preview_bgr = _read_first_frame(demo_vid)
        assert preview_bgr is not None

        col_left, col_right = st.columns([2, 1])
        with col_left:
            st.subheader("Wall Setup (Click 2 points to reposition)")
            empty_mon = InvisibleWallMonitor(wall=wall)
            preview_drawn = draw_wall_overlay(preview_bgr, wall, [], empty_mon, alert_active=False)
            preview_rgb = cv2.cvtColor(preview_drawn, cv2.COLOR_BGR2RGB)
            h, w = preview_rgb.shape[:2]
            display_w = min(760, w)
            coords = streamlit_image_coordinates(Image.fromarray(preview_rgb), width=display_w, key="demo_click")
            if coords and coords != st.session_state.last_click:
                st.session_state.last_click = coords
                nx = round(coords["x"] / float(display_w), 3)
                ny = round(coords["y"] / float(display_w * (h / float(w))), 3)
                st.session_state.click_points.append((nx, ny))
                if len(st.session_state.click_points) >= 2:
                    p1, p2 = st.session_state.click_points[-2:]
                    st.session_state.wall_x1, st.session_state.wall_y1 = p1
                    st.session_state.wall_x2, st.session_state.wall_y2 = p2
                    st.session_state.click_points = []
                    st.rerun()

        with col_right:
            st.subheader("Run Detection")
            if st.button("Run Invisible Moose Wall Demo", type="primary", use_container_width=True):
                tracker = WildlifeTracker(backend=MockBackend(detections_by_frame=demo_dets), frame_rate=15)
                out_mp4 = demo_dir / "annotated_demo.mp4"
                out_log = demo_dir / "breaches.jsonl"
                out_snaps = demo_dir / "snapshots"
                breaches = process_video(
                    demo_vid,
                    wall,
                    tracker,
                    output_video_path=out_mp4,
                    events_log_path=out_log,
                    snapshots_dir=out_snaps,
                    min_box_height_ratio=min_height_pct / 100.0,
                    trigger_direction=direction,
                )
                st.session_state.breaches = breaches
                st.session_state.last_output_video = str(out_mp4)

            breaches = st.session_state.breaches
            if breaches:
                st.error(f"MOOSE WALL BREACHED! ({len(breaches)} crossing(s) detected)")
            else:
                st.success("WALL CLEAR — Click Run to test crossing")

            m1, m2 = st.columns(2)
            m1.metric("IN (To Road)", sum(1 for b in breaches if b.direction == "IN"))
            m2.metric("OUT (To Forest)", sum(1 for b in breaches if b.direction == "OUT"))

        _render_breach_table(st.session_state.breaches)
        if st.session_state.last_output_video and Path(st.session_state.last_output_video).is_file():
            with Path(st.session_state.last_output_video).open("rb") as vf:
                st.download_button(
                    "Download Annotated MP4",
                    data=vf.read(),
                    file_name="moose_wall_demo.mp4",
                    mime="video/mp4",
                )
        return

    # --- Source 2: Upload Video or Image ---
    if source == "Upload Video / Image":
        uploaded = st.file_uploader("Upload trail-cam video or image", type=["mp4", "mov", "avi", "jpg", "jpeg", "png"])
        if uploaded is None:
            st.info("Upload a video (`.mp4`, `.mov`, `.avi`) or still image (`.jpg`, `.png`) to test.")
            return

        suffix = Path(uploaded.name).suffix.lower()
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(uploaded.getbuffer())
            tmp_path = Path(tmp.name)

        backend_key = "megadetector" if backend_choice.startswith("MegaDetector") else "yolo"

        if suffix in {".jpg", ".jpeg", ".png"}:
            img_bgr = cv2.imread(str(tmp_path))
            if img_bgr is None:
                st.error("Failed to read uploaded image.")
                return
            if st.button("Detect Wildlife on Image", type="primary"):
                tracker = _load_tracker(backend_key, model_name, conf_threshold)
                tracker.reset()
                dets = tracker.process_frame(img_bgr, frame_idx=0)
                mon = InvisibleWallMonitor(wall=wall)
                drawn = draw_wall_overlay(img_bgr, wall, dets, mon, alert_active=len(dets) > 0)
                st.image(cv2.cvtColor(drawn, cv2.COLOR_BGR2RGB), use_container_width=True)
                st.write(f"Detected **{len(dets)}** object(s).")
            else:
                mon = InvisibleWallMonitor(wall=wall)
                drawn = draw_wall_overlay(img_bgr, wall, [], mon, alert_active=False)
                st.image(cv2.cvtColor(drawn, cv2.COLOR_BGR2RGB), use_container_width=True)
            return

        preview_bgr = _read_first_frame(tmp_path)
        if preview_bgr is not None:
            mon = InvisibleWallMonitor(wall=wall)
            preview_drawn = draw_wall_overlay(preview_bgr, wall, [], mon, alert_active=False)
            st.image(cv2.cvtColor(preview_drawn, cv2.COLOR_BGR2RGB), caption="First frame + Invisible Wall preview", use_container_width=True)

        if st.button("Process Video", type="primary"):
            with st.spinner(f"Running {backend_choice} + ByteTrack..."):
                tracker = _load_tracker(backend_key, model_name, conf_threshold)
                out_dir = Path("data/outputs/upload")
                out_mp4 = out_dir / "annotated_upload.mp4"
                breaches = process_video(
                    tmp_path,
                    wall,
                    tracker,
                    output_video_path=out_mp4,
                    events_log_path=out_dir / "breaches.jsonl",
                    snapshots_dir=out_dir / "snapshots",
                    min_box_height_ratio=min_height_pct / 100.0,
                    trigger_direction=direction,
                )
                st.session_state.breaches = breaches
                st.session_state.last_output_video = str(out_mp4)

        if st.session_state.breaches:
            st.error(f"MOOSE WALL BREACHED! ({len(st.session_state.breaches)} crossing(s))")
        _render_breach_table(st.session_state.breaches)
        if st.session_state.last_output_video and Path(st.session_state.last_output_video).is_file():
            with Path(st.session_state.last_output_video).open("rb") as vf:
                st.download_button(
                    "Download Annotated MP4",
                    data=vf.read(),
                    file_name="moose_wall_annotated.mp4",
                    mime="video/mp4",
                )
        return

    # --- Source 3: Live Webcam ---
    st.subheader("Live Webcam Invisible Wall")
    backend_key = "megadetector" if backend_choice.startswith("MegaDetector") else "yolo"
    run_cam = st.toggle("Start Live Webcam", value=False)
    frame_slot = st.empty()
    status_slot = st.empty()

    if run_cam:
        tracker = _load_tracker(backend_key, model_name, conf_threshold)
        tracker.reset()
        monitor = InvisibleWallMonitor(
            wall=wall,
            trigger_direction=direction,
            min_box_height_ratio=min_height_pct / 100.0,
        )
        cap = cv2.VideoCapture(0)
        if not cap.isOpened():
            st.error("Could not open webcam (camera index 0). Check macOS camera permissions.")
            return

        last_breach_ts = -1e9
        frame_idx = 0
        start_ts = time.monotonic()
        try:
            while run_cam:
                ok, frame_bgr = cap.read()
                if not ok:
                    st.warning("Webcam frame read failed.")
                    break
                ts = time.monotonic() - start_ts
                dets = tracker.process_frame(frame_bgr, frame_idx=frame_idx)
                new_breaches = monitor.update(dets, frame_bgr.shape[1], frame_bgr.shape[0], ts)
                if new_breaches:
                    last_breach_ts = ts
                alert_active = (ts - last_breach_ts) <= 1.5
                drawn = draw_wall_overlay(frame_bgr, wall, dets, monitor, alert_active=alert_active)
                frame_slot.image(cv2.cvtColor(drawn, cv2.COLOR_BGR2RGB), use_container_width=True)
                if alert_active:
                    status_slot.error(f"BREACH ALERT! IN={monitor.total_in} | OUT={monitor.total_out}")
                else:
                    status_slot.success(f"WALL CLEAR | IN={monitor.total_in} | OUT={monitor.total_out}")
                frame_idx += 1
        finally:
            cap.release()


if __name__ == "__main__":
    main()
