"""Geodesic utilities for Moose Wall camera FOV cones and detection projection."""

from __future__ import annotations

import math
from typing import Any

EARTH_RADIUS_M = 6_371_000.0


def normalize_heading(deg: float) -> float:
    """Normalize an azimuth angle in degrees to [0, 360)."""
    return float(deg) % 360.0


def destination_point(
    lat_deg: float,
    lng_deg: float,
    bearing_deg: float,
    distance_m: float,
) -> tuple[float, float]:
    """Compute (lat, lng) starting from (lat_deg, lng_deg) along bearing_deg for distance_m."""
    if distance_m <= 0:
        return (lat_deg, lng_deg)

    phi1 = math.radians(lat_deg)
    lam1 = math.radians(lng_deg)
    theta = math.radians(normalize_heading(bearing_deg))
    delta = distance_m / EARTH_RADIUS_M

    sin_phi1 = math.sin(phi1)
    cos_phi1 = math.cos(phi1)
    sin_delta = math.sin(delta)
    cos_delta = math.cos(delta)

    sin_phi2 = sin_phi1 * cos_delta + cos_phi1 * sin_delta * math.cos(theta)
    sin_phi2 = max(-1.0, min(1.0, sin_phi2))
    phi2 = math.asin(sin_phi2)

    lam2 = lam1 + math.atan2(
        math.sin(theta) * sin_delta * cos_phi1,
        cos_delta - sin_phi1 * sin_phi2,
    )

    out_lat = math.degrees(phi2)
    out_lng = (math.degrees(lam2) + 540.0) % 360.0 - 180.0
    return (round(out_lat, 7), round(out_lng, 7))


def bearing_and_distance(
    lat1_deg: float,
    lng1_deg: float,
    lat2_deg: float,
    lng2_deg: float,
) -> tuple[float, float]:
    """Return (forward_bearing_deg [0, 360), distance_m) between two WGS84 points."""
    phi1 = math.radians(lat1_deg)
    phi2 = math.radians(lat2_deg)
    d_phi = math.radians(lat2_deg - lat1_deg)
    d_lam = math.radians(lng2_deg - lng1_deg)

    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    a = max(0.0, min(1.0, a))
    distance_m = 2.0 * EARTH_RADIUS_M * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))

    y = math.sin(d_lam) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(d_lam)
    bearing_deg = normalize_heading(math.degrees(math.atan2(y, x)))
    return (round(bearing_deg, 2), round(distance_m, 2))


def build_fov_cone_polygon(
    lat: float,
    lng: float,
    heading_deg: float,
    fov_deg: float,
    range_m: float,
    arc_steps: int = 24,
) -> dict[str, Any]:
    """Build a GeoJSON Polygon representing a camera's ground-projected FOV sector."""
    steps = max(4, arc_steps)
    half_fov = max(1.0, min(179.0, float(fov_deg))) / 2.0
    start_bearing = heading_deg - half_fov
    end_bearing = heading_deg + half_fov

    origin = [round(lng, 7), round(lat, 7)]
    ring: list[list[float]] = [origin]

    for i in range(steps + 1):
        frac = i / steps
        b = start_bearing + frac * (end_bearing - start_bearing)
        p_lat, p_lng = destination_point(lat, lng, b, max(1.0, float(range_m)))
        ring.append([p_lng, p_lat])

    ring.append(origin)
    return {
        "type": "Polygon",
        "coordinates": [ring],
    }


def project_detection(
    lat: float,
    lng: float,
    heading_deg: float,
    fov_deg: float,
    rel_x_norm: float,
    distance_m: float,
) -> dict[str, float]:
    """Project a camera-frame detection onto real-world GPS coordinates.

    Args:
        lat, lng: Camera position in decimal degrees.
        heading_deg: Camera optical axis azimuth in degrees (0=North, 90=East).
        fov_deg: Horizontal field of view in degrees.
        rel_x_norm: Horizontal position in frame in [-1.0, 1.0] (-1=left, 0=center, +1=right).
        distance_m: Estimated distance from camera to detected animal in meters.
    """
    clamped_x = max(-1.0, min(1.0, float(rel_x_norm)))
    bearing = normalize_heading(heading_deg + clamped_x * (fov_deg / 2.0))
    det_lat, det_lng = destination_point(lat, lng, bearing, max(0.0, float(distance_m)))
    return {
        "lat": det_lat,
        "lng": det_lng,
        "bearing_deg": round(bearing, 2),
        "distance_m": round(max(0.0, float(distance_m)), 2),
    }
