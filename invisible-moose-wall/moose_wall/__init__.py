"""Camera-Based Invisible Moose Wall (MegaDetector V6 + ByteTrack)."""

from moose_wall.annotator import draw_road_zone_overlay, draw_wall_overlay
from moose_wall.detector import (
    MEGADETECTOR_CLASSES,
    MEGADETECTOR_V6_URLS,
    MegaDetectorBackend,
    MockBackend,
    TrackedDetection,
    WildlifeTracker,
    bbox_to_footpoint,
    create_tracker,
)
from moose_wall.pipeline import generate_synthetic_moose_clip, process_video
from moose_wall.road import SAMPLE_ROAD_PRESETS, RoadCorridorZone, auto_detect_road_polygon
from moose_wall.wall import (
    InvisibleWallMonitor,
    WallBreach,
    WallLine,
    segments_intersect_with_direction,
)

__all__ = [
    "InvisibleWallMonitor",
    "MEGADETECTOR_CLASSES",
    "MEGADETECTOR_V6_URLS",
    "MegaDetectorBackend",
    "MockBackend",
    "RoadCorridorZone",
    "SAMPLE_ROAD_PRESETS",
    "TrackedDetection",
    "WallBreach",
    "WallLine",
    "WildlifeTracker",
    "auto_detect_road_polygon",
    "bbox_to_footpoint",
    "create_tracker",
    "draw_road_zone_overlay",
    "draw_wall_overlay",
    "generate_synthetic_moose_clip",
    "process_video",
    "segments_intersect_with_direction",
]
