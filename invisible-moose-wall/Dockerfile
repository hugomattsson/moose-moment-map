FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    YOLO_CONFIG_DIR=/tmp/Ultralytics \
    MPLCONFIGDIR=/tmp/matplotlib

WORKDIR /app

# Runtime libs for OpenCV + PyTorch CPU
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install CPU-only PyTorch first so Ultralytics does not pull multi-GB CUDA wheels
RUN pip install --no-cache-dir \
    torch torchvision \
    --index-url https://download.pytorch.org/whl/cpu

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Pre-download official MegaDetector V6 checkpoints for fast cold starts
RUN mkdir -p /app/models \
    && curl -fsSL -L -o /app/models/MDV6-yolov10n.pt \
      "https://zenodo.org/api/records/14567879/files/MDV6-yolov10n.pt/content" \
    && curl -fsSL -L -o /app/models/MDV6b-yolov9c.pt \
      "https://zenodo.org/api/records/14567879/files/MDV6b-yolov9c.pt/content"

COPY api ./api
COPY moose_wall ./moose_wall
COPY data ./data

EXPOSE 8000

CMD ["sh", "-c", "uvicorn api.server:app --host 0.0.0.0 --port ${PORT:-8000}"]
