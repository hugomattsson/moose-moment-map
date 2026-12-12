"""Generate realistic demo sample photos with real EXIF metadata for Moose Wall onboarding.

Creates 3 sample JPEGs in frontend/public/samples/:
  1. north-garden-edge.jpg   -> Full EXIF (GPS + Compass Heading + 35mm focal length)
  2. forest-trail-west.jpg   -> Partial EXIF (GPS only, no compass heading)
  3. stripped-exif-photo.jpg -> No EXIF (tests graceful geolocation/manual fallback)
"""

from __future__ import annotations

import math
from pathlib import Path

import piexif
from PIL import Image, ImageDraw


def _deg_to_dms_rational(decimal_deg: float) -> tuple[tuple[int, int], tuple[int, int], tuple[int, int]]:
    abs_val = abs(decimal_deg)
    deg = int(abs_val)
    rem_min = (abs_val - deg) * 60.0
    minutes = int(rem_min)
    seconds = (rem_min - minutes) * 60.0
    return (
        (deg, 1),
        (minutes, 1),
        (int(round(seconds * 1000)), 1000),
    )


def _draw_forest_scene(
    palette: tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int]],
    seed_offset: int,
    label_text: str,
    sub_text: str,
    width: int = 800,
    height: int = 520,
) -> Image.Image:
    """Render a crisp Nordic forest-edge / garden-camera preview image."""
    sky_top, sky_bot, ground = palette
    img = Image.new("RGB", (width, height), sky_top)
    draw = ImageDraw.Draw(img)

    horizon = int(height * 0.56)

    # Sky gradient
    for y in range(horizon):
        t = y / max(1, horizon - 1)
        r = int(sky_top[0] * (1 - t) + sky_bot[0] * t)
        g = int(sky_top[1] * (1 - t) + sky_bot[1] * t)
        b = int(sky_top[2] * (1 - t) + sky_bot[2] * t)
        draw.line([(0, y), (width, y)], fill=(r, g, b))

    # Distant treeline ridge
    ridge_pts = [(0, horizon)]
    for x in range(0, width + 16, 16):
        h = int(26 + 18 * math.sin((x + seed_offset * 40) * 0.025) + 10 * math.cos(x * 0.07))
        ridge_pts.append((x, horizon - h))
    ridge_pts.append((width, horizon))
    draw.polygon(ridge_pts, fill=(32, 54, 44))

    # Pine tree silhouettes along the forest edge
    for i in range(18):
        tx = int((i * 52 + seed_offset * 29) % (width + 40)) - 20
        tree_h = 90 + ((i * 37 + seed_offset * 19) % 85)
        tree_w = 24 + ((i * 13) % 18)
        base_y = horizon + 12 + ((i * 7) % 16)
        color = (20 + (i % 3) * 6, 44 + (i % 3) * 8, 30 + (i % 3) * 5)
        for layer in range(3):
            ly_top = base_y - tree_h + layer * int(tree_h * 0.22)
            ly_bot = base_y - int(tree_h * (0.45 - layer * 0.22))
            lw = int(tree_w * (0.55 + layer * 0.35))
            draw.polygon([(tx, ly_top), (tx - lw, ly_bot), (tx + lw, ly_bot)], fill=color)

    # Meadow / ground gradient
    for y in range(horizon, height):
        t = (y - horizon) / max(1, height - horizon - 1)
        r = int(ground[0] * (1 - 0.35 * t))
        g = int(ground[1] * (1 - 0.30 * t))
        b = int(ground[2] * (1 - 0.25 * t))
        draw.line([(0, y), (width, y)], fill=(r, g, b))

    # Forest dirt trail leading toward the road
    trail_pts = [
        (int(width * 0.44), horizon + 4),
        (int(width * 0.56), horizon + 4),
        (int(width * 0.72), height),
        (int(width * 0.26), height),
    ]
    draw.polygon(trail_pts, fill=(92, 82, 66))

    # Subtle garden fence posts along left edge
    for p in range(5):
        frac = p / 4.0
        px = int(width * (0.34 - frac * 0.22))
        py = int(horizon + 12 + frac * (height - horizon - 60))
        ph = int(22 + frac * 55)
        pw = int(4 + frac * 6)
        draw.rectangle([px - pw // 2, py - ph, px + pw // 2, py], fill=(64, 52, 42))

    # Camera HUD bar at bottom
    draw.rectangle([0, height - 48, width, height], fill=(15, 23, 20))
    draw.text((18, height - 38), label_text, fill=(235, 245, 240))
    draw.text((18, height - 20), sub_text, fill=(148, 184, 165))

    return img


def build_exif_bytes(
    *,
    lat: float | None = None,
    lng: float | None = None,
    heading_deg: float | None = None,
    focal_35mm: int | None = None,
    make: str = "Apple",
    model: str = "iPhone 15 Pro",
    captured_at: str = "2026:12:12 08:14:22",
) -> bytes:
    zeroth_ifd = {
        piexif.ImageIFD.Make: make.encode("utf-8"),
        piexif.ImageIFD.Model: model.encode("utf-8"),
    }
    exif_ifd: dict[int, object] = {
        piexif.ExifIFD.DateTimeOriginal: captured_at.encode("utf-8"),
    }
    if focal_35mm is not None:
        exif_ifd[piexif.ExifIFD.FocalLengthIn35mmFilm] = int(focal_35mm)

    gps_ifd: dict[int, object] = {}
    if lat is not None and lng is not None:
        gps_ifd[piexif.GPSIFD.GPSLatitudeRef] = b"N" if lat >= 0 else b"S"
        gps_ifd[piexif.GPSIFD.GPSLatitude] = _deg_to_dms_rational(lat)
        gps_ifd[piexif.GPSIFD.GPSLongitudeRef] = b"E" if lng >= 0 else b"W"
        gps_ifd[piexif.GPSIFD.GPSLongitude] = _deg_to_dms_rational(lng)
        gps_ifd[piexif.GPSIFD.GPSAltitudeRef] = 0
        gps_ifd[piexif.GPSIFD.GPSAltitude] = (42, 1)

    if heading_deg is not None:
        gps_ifd[piexif.GPSIFD.GPSImgDirectionRef] = b"T"
        gps_ifd[piexif.GPSIFD.GPSImgDirection] = (int(round(heading_deg * 10)), 10)

    exif_dict = {"0th": zeroth_ifd, "Exif": exif_ifd, "GPS": gps_ifd, "1st": {}, "thumbnail": None}
    return piexif.dump(exif_dict)


def generate_samples(out_dir: Path) -> list[Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    created: list[Path] = []

    # 1. Full EXIF: GPS + Compass Heading + Focal Length
    p1 = out_dir / "north-garden-edge.jpg"
    img1 = _draw_forest_scene(
        palette=((44, 78, 114), (176, 198, 208), (74, 108, 66)),
        seed_offset=1,
        label_text="SAMPLE 1: NORTH GARDEN EDGE — FULL EXIF (GPS + COMPASS)",
        sub_text="55.7047 N, 13.1910 E  |  Heading 45 deg NE  |  28mm eq. lens",
    )
    exif1 = build_exif_bytes(
        lat=55.7047,
        lng=13.1910,
        heading_deg=45.0,
        focal_35mm=28,
        make="Apple",
        model="iPhone 15 Pro",
        captured_at="2026:12:12 08:14:22",
    )
    img1.save(p1, format="JPEG", quality=88, exif=exif1)
    created.append(p1)

    # 2. Partial EXIF: GPS only (no compass heading)
    p2 = out_dir / "forest-trail-west.jpg"
    img2 = _draw_forest_scene(
        palette=((76, 86, 112), (218, 184, 152), (82, 98, 58)),
        seed_offset=4,
        label_text="SAMPLE 2: FOREST TRAIL WEST — GPS ONLY (NO COMPASS EXIF)",
        sub_text="55.7062 N, 13.1945 E  |  Drag FOV cone on map to aim",
    )
    exif2 = build_exif_bytes(
        lat=55.7062,
        lng=13.1945,
        heading_deg=None,
        focal_35mm=26,
        make="Google",
        model="Pixel 9",
        captured_at="2026:12:12 09:02:11",
    )
    img2.save(p2, format="JPEG", quality=88, exif=exif2)
    created.append(p2)

    # 3. Stripped EXIF (no GPS, no compass — e.g., messaging app forward)
    p3 = out_dir / "stripped-exif-photo.jpg"
    img3 = _draw_forest_scene(
        palette=((48, 62, 74), (138, 156, 162), (68, 86, 62)),
        seed_offset=9,
        label_text="SAMPLE 3: MESSAGING APP FORWARD — STRIPPED EXIF",
        sub_text="No GPS or Compass metadata  |  Tests 1-click Geolocation & Pin Drop",
    )
    img3.save(p3, format="JPEG", quality=88)
    created.append(p3)

    return created


if __name__ == "__main__":
    repo_root = Path(__file__).resolve().parents[2]
    out = repo_root / "web" / "public" / "samples"
    files = generate_samples(out)
    for f in files:
        print(f"Generated {f.relative_to(repo_root)} ({f.stat().st_size} bytes)")
