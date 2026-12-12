"""Camera-Based Invisible Moose Wall (MegaDetector / YOLO + ByteTrack + Camera Onboarding API).

Uses PEP 562 lazy attribute loading so lightweight submodules such as
`moose_wall.api` (FastAPI camera onboarding) can be imported without
requiring OpenCV / PyTorch / Ultralytics to be installed.
"""

from __future__ import annotations

import importlib
from typing import Any

_LAZY_EXPORTS: dict[str, tuple[str, str]] = {
    "draw_wall_overlay": ("moose_wall.annotator", "draw_wall_overlay"),
    "COCO_ANIMAL_AND_PROXY_CLASSES": ("moose_wall.detector", "COCO_ANIMAL_AND_PROXY_CLASSES"),
    "MEGADETECTOR_CLASSES": ("moose_wall.detector", "MEGADETECTOR_CLASSES"),
    "MegaDetectorBackend": ("moose_wall.detector", "MegaDetectorBackend"),
    "MockBackend": ("moose_wall.detector", "MockBackend"),
    "TrackedDetection": ("moose_wall.detector", "TrackedDetection"),
    "WildlifeTracker": ("moose_wall.detector", "WildlifeTracker"),
    "YOLOBackend": ("moose_wall.detector", "YOLOBackend"),
    "bbox_to_footpoint": ("moose_wall.detector", "bbox_to_footpoint"),
    "create_tracker": ("moose_wall.detector", "create_tracker"),
    "is_megadetector_available": ("moose_wall.detector", "is_megadetector_available"),
    "generate_synthetic_moose_clip": ("moose_wall.pipeline", "generate_synthetic_moose_clip"),
    "process_video": ("moose_wall.pipeline", "process_video"),
    "InvisibleWallMonitor": ("moose_wall.wall", "InvisibleWallMonitor"),
    "WallBreach": ("moose_wall.wall", "WallBreach"),
    "WallLine": ("moose_wall.wall", "WallLine"),
    "segments_intersect_with_direction": ("moose_wall.wall", "segments_intersect_with_direction"),
}

__all__ = sorted(_LAZY_EXPORTS.keys())


def __getattr__(name: str) -> Any:
    target = _LAZY_EXPORTS.get(name)
    if target is None:
        raise AttributeError(f"module 'moose_wall' has no attribute {name!r}")
    module_name, attr_name = target
    module = importlib.import_module(module_name)
    value = getattr(module, attr_name)
    globals()[name] = value
    return value
