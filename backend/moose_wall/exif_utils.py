"""EXIF metadata extraction (GPS, compass heading, focal-length FOV) and optional Vision offset."""

from __future__ import annotations

import base64
import io
import json
import math
import os
import re
from typing import Any

import httpx
from PIL import ExifTags, Image, ImageOps

try:
    import pillow_heif

    pillow_heif.register_heif_opener()
    HEIF_SUPPORTED = True
except Exception:
    HEIF_SUPPORTED = False


# Standard EXIF GPS IFD tags
_TAG_GPS_LAT_REF = 1
_TAG_GPS_LAT = 2
_TAG_GPS_LNG_REF = 3
_TAG_GPS_LNG = 4
_TAG_GPS_ALT_REF = 5
_TAG_GPS_ALT = 6
_TAG_GPS_IMG_DIR_REF = 16
_TAG_GPS_IMG_DIR = 17

# Standard EXIF Main & Sub-IFD tags
_TAG_MAKE = 271
_TAG_MODEL = 272
_TAG_DATETIME_ORIGINAL = 36867
_TAG_FOCAL_LENGTH_35MM = 41989


def _to_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        f = float(val)
        return None if math.isnan(f) or math.isinf(f) else f
    # Pillow IFDRational
    if hasattr(val, "numerator") and hasattr(val, "denominator"):
        denom = float(val.denominator)
        if denom == 0:
            return None
        return float(val.numerator) / denom
    if isinstance(val, (tuple, list)) and len(val) == 2:
        num = _to_float(val[0])
        den = _to_float(val[1])
        if num is None or den is None or den == 0:
            return None
        return num / den
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _dms_to_decimal(dms: Any, ref: Any) -> float | None:
    if not isinstance(dms, (tuple, list)) or len(dms) != 3:
        return None
    deg = _to_float(dms[0])
    minutes = _to_float(dms[1])
    seconds = _to_float(dms[2])
    if deg is None or minutes is None or seconds is None:
        return None

    decimal = deg + (minutes / 60.0) + (seconds / 3600.0)
    ref_str = str(ref or "").strip().upper()
    if ref_str in {"S", "W"}:
        decimal = -abs(decimal)
    elif ref_str in {"N", "E"}:
        decimal = abs(decimal)
    return round(decimal, 7)


def _clean_str(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, bytes):
        try:
            val = val.decode("utf-8", errors="ignore")
        except Exception:
            return None
    text = str(val).replace("\x00", "").strip()
    return text or None


def estimate_fov_from_35mm(focal_length_35mm: float | None) -> float | None:
    """Estimate horizontal FOV (degrees) from 35mm-equivalent focal length (36mm sensor width)."""
    if focal_length_35mm is None or focal_length_35mm <= 0:
        return None
    fov = 2.0 * math.degrees(math.atan(36.0 / (2.0 * focal_length_35mm)))
    return round(max(20.0, min(130.0, fov)), 1)


def _make_preview_data_url(img: Image.Image, max_dim: int = 960) -> str:
    """Create a browser-safe JPEG data URL thumbnail (especially helpful for HEIC uploads)."""
    rgb = ImageOps.exif_transpose(img).convert("RGB")
    rgb.thumbnail((max_dim, max_dim))
    buf = io.BytesIO()
    rgb.save(buf, format="JPEG", quality=82)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def extract_exif_from_bytes(
    image_bytes: bytes,
    include_preview: bool = False,
) -> dict[str, Any]:
    """Extract GPS, compass heading, estimated FOV, and camera info from image bytes."""
    with Image.open(io.BytesIO(image_bytes)) as img:
        exif = img.getexif()
        gps_ifd: dict[int, Any] = {}
        exif_ifd: dict[int, Any] = {}
        if exif:
            try:
                gps_ifd = dict(exif.get_ifd(ExifTags.IFD.GPSInfo))
            except Exception:
                gps_ifd = {}
            try:
                exif_ifd = dict(exif.get_ifd(ExifTags.IFD.Exif))
            except Exception:
                exif_ifd = {}

        lat = _dms_to_decimal(gps_ifd.get(_TAG_GPS_LAT), gps_ifd.get(_TAG_GPS_LAT_REF))
        lng = _dms_to_decimal(gps_ifd.get(_TAG_GPS_LNG), gps_ifd.get(_TAG_GPS_LNG_REF))

        raw_heading = _to_float(gps_ifd.get(_TAG_GPS_IMG_DIR))
        heading_deg = round(raw_heading % 360.0, 1) if raw_heading is not None else None
        heading_ref = _clean_str(gps_ifd.get(_TAG_GPS_IMG_DIR_REF))

        altitude_m = _to_float(gps_ifd.get(_TAG_GPS_ALT))
        if altitude_m is not None:
            alt_ref = gps_ifd.get(_TAG_GPS_ALT_REF)
            if alt_ref in (1, b"\x01"):
                altitude_m = -abs(altitude_m)
            altitude_m = round(altitude_m, 1)

        focal_35mm = _to_float(exif_ifd.get(_TAG_FOCAL_LENGTH_35MM))
        estimated_fov_deg = estimate_fov_from_35mm(focal_35mm)

        make = _clean_str(exif.get(_TAG_MAKE)) if exif else None
        model = _clean_str(exif.get(_TAG_MODEL)) if exif else None
        device_parts = [p for p in (make, model) if p]
        device_model = " ".join(device_parts) if device_parts else None
        if make and model and model.lower().startswith(make.lower()):
            device_model = model

        captured_at = _clean_str(exif_ifd.get(_TAG_DATETIME_ORIGINAL))

        has_gps = lat is not None and lng is not None
        has_heading = heading_deg is not None

        if has_gps and has_heading:
            calibration_method = "exif_gps_compass"
        elif has_gps:
            calibration_method = "exif_gps_manual_heading"
        else:
            calibration_method = "manual_pin"

        result: dict[str, Any] = {
            "has_gps": has_gps,
            "has_heading": has_heading,
            "lat": lat,
            "lng": lng,
            "heading_deg": heading_deg,
            "heading_ref": heading_ref,
            "altitude_m": altitude_m,
            "focal_length_35mm": round(focal_35mm, 1) if focal_35mm is not None else None,
            "estimated_fov_deg": estimated_fov_deg,
            "device_model": device_model,
            "captured_at": captured_at,
            "calibration_method": calibration_method,
            "image_format": img.format,
            "width": img.width,
            "height": img.height,
        }

        if include_preview or (img.format and img.format.upper() in {"HEIF", "HEIC"}):
            result["preview_data_url"] = _make_preview_data_url(img)

        return result


_VISION_PROMPT = """You are calibrating a wildlife trail/garden camera onto a satellite map.
The user took this photo OF the mounted camera itself (not from the camera's perspective).
Estimate the horizontal angle offset (in degrees, from -180 to +180) of where the camera lens is pointing relative to the phone's viewing direction when this photo was taken:
- 0 = the camera lens points away from the photographer (same direction the phone is pointing)
- +90 = the camera lens points to the photographer's right
- -90 = the camera lens points to the photographer's left
- 180 or -180 = the camera lens points directly back at the photographer

Return ONLY valid JSON with keys:
{"offset_deg": number, "confidence": "high"|"medium"|"low", "reasoning": "short 1-sentence explanation"}
"""


def _parse_json_object(text: str) -> dict[str, Any] | None:
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not match:
        return None
    try:
        data = json.loads(match.group(0))
        return data if isinstance(data, dict) else None
    except json.JSONDecodeError:
        return None


def estimate_lens_angle_offset(image_bytes: bytes) -> dict[str, Any]:
    """Optional Vision API stretch helper: estimate lens horizontal angle offset from a photo OF the camera.

    Supports GEMINI_API_KEY or OPENAI_API_KEY from environment variables.
    Gracefully returns supported=False if no Vision API key is configured.
    """
    gemini_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
    openai_key = os.getenv("OPENAI_API_KEY")

    if not gemini_key and not openai_key:
        return {
            "supported": False,
            "offset_deg": None,
            "confidence": None,
            "reasoning": (
                "No Vision API key configured (set GEMINI_API_KEY or OPENAI_API_KEY on the backend). "
                "Use the manual lens offset slider or drag the FOV cone directly on the map."
            ),
        }

    # Normalize to compact JPEG for reliable API transfer
    with Image.open(io.BytesIO(image_bytes)) as img:
        rgb = ImageOps.exif_transpose(img).convert("RGB")
        rgb.thumbnail((1024, 1024))
        buf = io.BytesIO()
        rgb.save(buf, format="JPEG", quality=85)
        b64_jpeg = base64.b64encode(buf.getvalue()).decode("ascii")

    try:
        if gemini_key:
            model = os.getenv("GEMINI_VISION_MODEL", "gemini-2.5-flash")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
            payload = {
                "contents": [
                    {
                        "parts": [
                            {"text": _VISION_PROMPT},
                            {"inline_data": {"mime_type": "image/jpeg", "data": b64_jpeg}},
                        ]
                    }
                ]
            }
            resp = httpx.post(url, params={"key": gemini_key}, json=payload, timeout=20.0)
            resp.raise_for_status()
            body = resp.json()
            text = body["candidates"][0]["content"]["parts"][0]["text"]
            provider = f"gemini:{model}"
        else:
            model = os.getenv("OPENAI_VISION_MODEL", "gpt-4o-mini")
            url = "https://api.openai.com/v1/chat/completions"
            payload = {
                "model": model,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": _VISION_PROMPT},
                            {
                                "type": "image_url",
                                "image_url": {"url": f"data:image/jpeg;base64,{b64_jpeg}"},
                            },
                        ],
                    }
                ],
                "max_tokens": 200,
            }
            resp = httpx.post(
                url,
                headers={"Authorization": f"Bearer {openai_key}"},
                json=payload,
                timeout=20.0,
            )
            resp.raise_for_status()
            text = resp.json()["choices"][0]["message"]["content"]
            provider = f"openai:{model}"

        parsed = _parse_json_object(text)
        if not parsed or "offset_deg" not in parsed:
            return {
                "supported": True,
                "provider": provider,
                "offset_deg": None,
                "confidence": "low",
                "reasoning": "Vision model response could not be parsed as an angle offset.",
            }

        offset = float(parsed["offset_deg"])
        # Wrap to [-180, 180]
        offset = ((offset + 180.0) % 360.0) - 180.0
        return {
            "supported": True,
            "provider": provider,
            "offset_deg": round(offset, 1),
            "confidence": str(parsed.get("confidence", "medium")),
            "reasoning": str(parsed.get("reasoning", "")),
        }
    except Exception as exc:
        return {
            "supported": True,
            "offset_deg": None,
            "confidence": "low",
            "reasoning": f"Vision estimation failed: {exc}",
        }
