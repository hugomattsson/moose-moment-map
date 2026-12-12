# Invisible Moose Wall — MegaDetector V6 + Svelte

Virtual camera-based **Invisible Moose Wall** powered by official **Microsoft MegaDetector V6** (`MDV6b-yolov9c.pt` / `MDV6-yolov10n.pt`) + **ByteTrack**, with a **FastAPI** backend and **Svelte 5** dark-mode web UI.

## Features
- **MegaDetector V6 (`moose_wall/detector.py`)**: Runs official Microsoft Zenodo MegaDetector V6 `.pt` checkpoints natively via `ultralytics` (`animal`, `person`, `vehicle`).
- **Perspective Road Corridor & Buffer (`moose_wall/road.py`)**: Traces straight or curved roads and expands an outer **Invisible Wall buffer** (`0–8 m`) row-by-row proportional to apparent road width at each depth.
- **Interactive Svelte 5 UI (`web/`)**:
  - Retina-sharp SVG corridor overlay (no page reloads!)
  - Drag road vertices live or trace a new road polygon with instant `<2 ms` buffer updates
  - Field Camera presets, Photo Upload, and Live Webcam mode

## Setup & Run

```bash
# 1. Python backend
source .venv/bin/activate
pip install -r requirements.txt
uvicorn api.server:app --host 127.0.0.1 --port 8000

# 2. Svelte frontend (in a second terminal)
cd web
npm install
npm run dev
# Open http://127.0.0.1:5173
```

Or build the frontend once (`cd web && npm run build`) and FastAPI serves everything on **`http://127.0.0.1:8000`**.

## CLI & Tests

```bash
python -m moose_wall.pipeline --input data/raw/moose.mp4 --model MDV6b-yolov9c.pt
python -m moose_wall.pipeline --demo
python tests/test_camera_wall.py
```
