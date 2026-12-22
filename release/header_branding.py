import base64
import binascii
import hashlib
import re
import subprocess
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from media_preview import ffmpeg_executable, ffmpeg_input_args


BRANDING_LIMITS = {"logo": 2 * 1024 * 1024, "darkLogo": 2 * 1024 * 1024, "background": 10 * 1024 * 1024}
MAX_SETTINGS_BODY = 256 * 1024 + sum((size + 2) // 3 * 4 for size in BRANDING_LIMITS.values())
IMAGE_TYPES = {"PNG": "image/png", "JPEG": "image/jpeg", "WEBP": "image/webp", "GIF": "image/gif"}
BACKGROUND_VIDEO_TYPES = {
    ".mp4": ("video/mp4", "mov", "h264"),
    ".webm": ("video/webm", "matroska", "vp8,vp9,av1"),
}
COLOR = re.compile(r"#[0-9a-fA-F]{6}")
COLOR_KEYS = ("shadeColor", "gradientColor")
NUMBER_LIMITS = {"shadeOpacity": 100, "gradientOpacity": 100, "gradientAngle": 360, "blur": 32}
DEFAULT_BRANDING = {
    "logo": None,
    "darkLogo": None,
    "background": None,
    "shadeColor": "#121315",
    "shadeOpacity": 0,
    "gradientColor": "#3249dc",
    "gradientOpacity": 0,
    "gradientAngle": 0,
    "blur": 0,
}


class BrandingError(ValueError):
    pass


def background_video_tone(raw, suffix, demuxer, codecs):
    executable = ffmpeg_executable()
    if not executable:
        raise BrandingError("branding_video_unavailable")

    try:
        with TemporaryDirectory(prefix="asset-header-") as directory:
            path = Path(directory) / ("background" + suffix)
            path.write_bytes(raw)
            options = ffmpeg_input_args(path, demuxer, decoder_options=[
                "-max_pixels", "16000000", "-codec_whitelist", codecs,
            ])
            result = subprocess.run([
                executable, *options, "-map", "0:V:0", "-an", "-sn", "-dn",
                "-vf", "scale=32:32:flags=area,scale=1:1:flags=area",
                "-frames:v", "1", "-c:v", "rawvideo", "-pix_fmt", "rgb24", "-threads", "1",
                "-f", "rawvideo", "pipe:1",
            ], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0), timeout=8)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise BrandingError("invalid_branding_video") from error
    if result.returncode or len(result.stdout) != 3:
        raise BrandingError("invalid_branding_video")
    return list(result.stdout)


def read_upload(slot, upload, load_staged=None):
    if not isinstance(upload, dict):
        raise BrandingError("invalid_branding_image")
    name = upload.get("name")
    if not isinstance(name, str) or not name.strip():
        raise BrandingError("invalid_branding_image")
    limit = BRANDING_LIMITS[slot]
    if load_staged is not None and "uploadId" in upload:
        raw = load_staged(upload["uploadId"])
    else:
        encoded = upload.get("data")
        if not isinstance(encoded, str):
            raise BrandingError("invalid_branding_image")
        if len(encoded) > (limit + 2) // 3 * 4:
            raise BrandingError("branding_upload_size")
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError) as error:
            raise BrandingError("invalid_branding_image") from error
    if not raw or len(raw) > limit:
        raise BrandingError("branding_upload_size")

    suffix = Path(name.strip()).suffix.lower()
    name = "".join(char for char in name if char.isprintable())[:180].strip() or slot
    identity = hashlib.sha256(raw).hexdigest()
    video = BACKGROUND_VIDEO_TYPES.get(suffix) if slot == "background" else None
    if video:
        content_type, demuxer, codecs = video
        tone = background_video_tone(raw, suffix, demuxer, codecs)
        return {"id": identity, "name": name, "tone": tone, "kind": "video"}, (identity, content_type, raw)

    try:
        with Image.open(BytesIO(raw)) as image:
            content_type = IMAGE_TYPES.get(image.format)
            if not content_type or not 0 < image.width * image.height <= 16_000_000:
                raise BrandingError("invalid_branding_image")
            image.verify()
        tone = None
        if slot == "background":
            with Image.open(BytesIO(raw)) as image:
                image.thumbnail((48, 48))
                pixels = image.convert("RGBA")
                white = Image.new("RGBA", pixels.size, "white")
                tone = list(Image.alpha_composite(white, pixels).convert("RGB").resize((1, 1)).getpixel((0, 0)))
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError,
            Image.DecompressionBombWarning) as error:
        raise BrandingError("invalid_branding_image") from error

    return {"id": identity, "name": name, "tone": tone}, (identity, content_type, raw)


def validate_branding(candidate, current, uploads, *, load_staged=None):
    if not isinstance(candidate, dict) or not isinstance(uploads, dict) or any(
        slot not in BRANDING_LIMITS for slot in uploads
    ):
        raise BrandingError("invalid_branding")
    result = dict(current)
    for key in COLOR_KEYS:
        value = candidate.get(key, current[key])
        if not isinstance(value, str) or not COLOR.fullmatch(value):
            raise BrandingError("invalid_branding")
        result[key] = value.lower()
    for key, limit in NUMBER_LIMITS.items():
        value = candidate.get(key, current[key])
        if type(value) is not int or not 0 <= value <= limit:
            raise BrandingError("invalid_branding")
        result[key] = value

    media = {}
    for slot in BRANDING_LIMITS:
        requested = candidate.get(slot, current[slot])
        if slot in uploads:
            result[slot], media[slot] = read_upload(slot, uploads[slot], load_staged)
        elif requested is None:
            result[slot] = None
        elif not isinstance(requested, dict) or not current[slot] or requested.get("id") != current[slot]["id"]:
            raise BrandingError("invalid_branding")
    return result, media
