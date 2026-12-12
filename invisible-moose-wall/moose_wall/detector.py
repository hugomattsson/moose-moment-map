"""Official Microsoft MegaDetector V6 detection + ByteTrack tracking wrapper.

Runs official MegaDetector V6 checkpoints (``MDV6b-yolov9c.pt``,
``MDV6-yolov10n.pt``, etc.) directly via ``ultralytics`` and tracks each
detected animal's bottom-center ground footpoint ``((x1 + x2) / 2, y2)``
using ``supervision.ByteTrack``.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Mapping, Protocol, Sequence
from urllib.request import urlretrieve

import numpy as np
import supervision as sv

MEGADETECTOR_CLASSES: dict[int, str] = {
    0: "animal",
    1: "person",
    2: "vehicle",
}

MEGADETECTOR_V6_URLS: dict[str, str] = {
    "MDV6b-yolov9c.pt": "https://zenodo.org/api/records/14567879/files/MDV6b-yolov9c.pt/content",
    "MDV6-yolov10n.pt": "https://zenodo.org/api/records/14567879/files/MDV6-yolov10n.pt/content",
    "MDV6-yolov10x.pt": "https://zenodo.org/api/records/14567879/files/MDV6-yolov10x.pt/content",
    "MDV6-yolov9e.pt": "https://zenodo.org/api/records/14567879/files/MDV6-yolov9e.pt/content",
}


@dataclass(frozen=True)
class TrackedDetection:
    """Single tracked detection with bottom-center ground footpoint."""

    frame: int
    track_id: int
    class_id: int
    class_name: str
    confidence: float
    bbox: tuple[float, float, float, float]
    footpoint_px: tuple[float, float]


def bbox_to_footpoint(bbox: Sequence[float]) -> tuple[float, float]:
    """Return bottom-center footpoint ``((x1 + x2) / 2, y2)`` of a bounding box."""
    x1, _, x2, y2 = float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3])
    return (x1 + x2) / 2.0, y2


def _filter_detections(
    detections: sv.Detections,
    class_names: Mapping[int, str],
    *,
    conf_threshold: float | None = None,
    allowed_classes: set[str] | frozenset[str] | None = None,
) -> sv.Detections:
    if len(detections) == 0:
        return detections

    mask = np.ones(len(detections), dtype=bool)
    if conf_threshold is not None and detections.confidence is not None:
        mask &= detections.confidence >= float(conf_threshold)

    if allowed_classes is not None and detections.class_id is not None:
        allowed_lower = {name.lower() for name in allowed_classes}
        class_mask = np.array(
            [class_names.get(int(cid), "").lower() in allowed_lower for cid in detections.class_id],
            dtype=bool,
        )
        mask &= class_mask

    return detections[mask]


class DetectionBackend(Protocol):
    """Protocol implemented by detection backends."""

    class_names: dict[int, str]

    def predict(self, frame_bgr: np.ndarray) -> sv.Detections:
        """Run object detection on a single BGR frame."""
        ...


class MegaDetectorBackend:
    """Official Microsoft MegaDetector V6 backend running natively via Ultralytics."""

    def __init__(
        self,
        model_version: str = "MDV6b-yolov9c.pt",
        conf_threshold: float = 0.25,
        allowed_classes: set[str] | frozenset[str] | None = frozenset({"animal"}),
        device: str | None = None,
        models_dir: str | Path = "models",
    ) -> None:
        from ultralytics import YOLO

        filename = model_version if model_version.endswith(".pt") else "MDV6b-yolov9c.pt"
        weights_path = Path(filename)
        if not weights_path.is_file():
            candidate = Path(models_dir) / Path(filename).name
            if not candidate.is_file():
                url = MEGADETECTOR_V6_URLS.get(Path(filename).name)
                if url is None:
                    raise FileNotFoundError(
                        f"MegaDetector weights {filename!r} not found locally and no download URL registered."
                    )
                candidate.parent.mkdir(parents=True, exist_ok=True)
                urlretrieve(url, str(candidate))
            weights_path = candidate

        self.model_version = str(weights_path)
        self.conf_threshold = float(conf_threshold)
        self.allowed_classes = allowed_classes
        self.device = device
        self.class_names: dict[int, str] = dict(MEGADETECTOR_CLASSES)
        self.model = YOLO(str(weights_path))

    def predict(self, frame_bgr: np.ndarray) -> sv.Detections:
        kwargs: dict[str, object] = {"conf": self.conf_threshold, "verbose": False}
        if self.device is not None:
            kwargs["device"] = self.device
        result = self.model(frame_bgr, **kwargs)[0]
        detections = sv.Detections.from_ultralytics(result)
        return _filter_detections(
            detections,
            self.class_names,
            conf_threshold=self.conf_threshold,
            allowed_classes=self.allowed_classes,
        )


class MockBackend:
    """Deterministic backend for offline synthetic moose demos and unit tests."""

    def __init__(
        self,
        detections_by_frame: dict[int, sv.Detections] | None = None,
        predict_fn: Callable[[np.ndarray, int], sv.Detections] | None = None,
        class_names: Mapping[int, str] | None = None,
    ) -> None:
        self._detections_by_frame = detections_by_frame or {}
        self._predict_fn = predict_fn
        self._frame_counter = 0
        self.class_names: dict[int, str] = (
            {int(k): str(v) for k, v in class_names.items()}
            if class_names is not None
            else dict(MEGADETECTOR_CLASSES)
        )

    def predict(self, frame_bgr: np.ndarray) -> sv.Detections:
        frame_idx = self._frame_counter
        self._frame_counter += 1
        if self._predict_fn is not None:
            return self._predict_fn(frame_bgr, frame_idx)
        return self._detections_by_frame.get(frame_idx, sv.Detections.empty())

    def reset(self) -> None:
        self._frame_counter = 0


class WildlifeTracker:
    """Combines MegaDetector V6 (or MockBackend) with ``supervision.ByteTrack``."""

    def __init__(
        self,
        backend: DetectionBackend,
        *,
        track_activation_threshold: float = 0.25,
        lost_track_buffer: int = 30,
        minimum_matching_threshold: float = 0.8,
        frame_rate: int = 30,
    ) -> None:
        self.backend = backend
        self.tracker = sv.ByteTrack(
            track_activation_threshold=track_activation_threshold,
            lost_track_buffer=lost_track_buffer,
            minimum_matching_threshold=minimum_matching_threshold,
            frame_rate=frame_rate,
        )

    def track_detections(
        self,
        detections: sv.Detections,
        frame_idx: int,
        class_names: Mapping[int, str] | None = None,
    ) -> list[TrackedDetection]:
        names = class_names if class_names is not None else self.backend.class_names
        if len(detections) == 0:
            tracked = self.tracker.update_with_detections(sv.Detections.empty())
        else:
            tracked = self.tracker.update_with_detections(detections)

        if len(tracked) == 0 or tracked.tracker_id is None:
            return []

        results: list[TrackedDetection] = []
        for i in range(len(tracked)):
            tid = tracked.tracker_id[i]
            if tid is None:
                continue
            xyxy = tracked.xyxy[i]
            bbox = (float(xyxy[0]), float(xyxy[1]), float(xyxy[2]), float(xyxy[3]))
            cid = int(tracked.class_id[i]) if tracked.class_id is not None else -1
            conf = float(tracked.confidence[i]) if tracked.confidence is not None else 1.0
            results.append(
                TrackedDetection(
                    frame=int(frame_idx),
                    track_id=int(tid),
                    class_id=cid,
                    class_name=names.get(cid, str(cid)),
                    confidence=conf,
                    bbox=bbox,
                    footpoint_px=bbox_to_footpoint(bbox),
                )
            )
        return results

    def process_frame(self, frame_bgr: np.ndarray, frame_idx: int) -> list[TrackedDetection]:
        detections = self.backend.predict(frame_bgr)
        return self.track_detections(detections, frame_idx=frame_idx)

    def reset(self) -> None:
        self.tracker.reset()
        if isinstance(self.backend, MockBackend):
            self.backend.reset()


def create_tracker(
    model_version: str = "MDV6b-yolov9c.pt",
    *,
    conf_threshold: float = 0.25,
    allowed_classes: set[str] | frozenset[str] | None = frozenset({"animal"}),
    device: str | None = None,
    frame_rate: int = 30,
) -> WildlifeTracker:
    """Create a MegaDetector V6 ``WildlifeTracker``."""
    backend = MegaDetectorBackend(
        model_version=model_version,
        conf_threshold=conf_threshold,
        allowed_classes=allowed_classes,
        device=device,
    )
    return WildlifeTracker(
        backend=backend,
        track_activation_threshold=conf_threshold,
        frame_rate=frame_rate,
    )
