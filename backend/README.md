# Moose Wall Backend (`backend/`)

FastAPI camera onboarding backend, EXIF/HEIC metadata extractor, geodesic FOV cone & detection projector, and MegaDetector / YOLOv8 + ByteTrack wildlife pipeline.

## Quick Start (Camera Onboarding API)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-api.txt   # or requirements.txt for full CV / Streamlit pipeline
uvicorn moose_wall.api:app --reload --port 8000
```

- OpenAPI docs: `http://localhost:8000/docs`
- Registered cameras persist to `backend/data/cameras.json` and `backend/data/camera_images/`.
- The frontend in `../web/` proxies `/api/health`, `/api/cameras`, and `/api/geo` directly to `http://127.0.0.1:8000` during `npm run dev`.

## Optional Vision AI Lens-Offset Estimation

Set either key before starting `uvicorn` to enable **Estimate with AI** in "Photo of Camera" mode:

```bash
export GEMINI_API_KEY="your-key"
# or
export OPENAI_API_KEY="your-key"
```

## Run Tests

```bash
cd backend
.venv/bin/pytest
```
