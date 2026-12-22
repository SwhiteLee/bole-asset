import base64
import binascii
import hashlib
import re
import struct
from pathlib import Path


MAX_SLOGANS = 20
MAX_SLOGAN_LENGTH = 120
MAX_SLOGAN_FONTS = 40
MAX_FONT_BYTES = 12 * 1024 * 1024
MAX_FONT_UPLOAD_BYTES = 20 * 1024 * 1024
MAX_ENCODED_FONT_UPLOAD_BYTES = (MAX_FONT_UPLOAD_BYTES + 2) // 3 * 4 + 4 * MAX_SLOGAN_FONTS
SFNT_TYPES = {b"\x00\x01\x00\x00": "font/ttf", b"true": "font/ttf", b"OTTO": "font/otf"}
FONT_FORMATS = {
    ".ttf": SFNT_TYPES,
    ".otf": SFNT_TYPES,
    ".woff": {b"wOFF": "font/woff"},
    ".woff2": {b"wOF2": "font/woff2"},
}
DEFAULT_SLOGANS = [{
    "id": "default",
    "text": "让素材更好找，\n让创意快一步。",
    "fontFamily": "serif",
    "font": None,
    "size": 46,
    "color": "#ffffff",
    "weight": 600,
    "italic": False,
    "shadeWidth": 70,
}]


class SloganError(ValueError):
    pass


def valid_font(raw, magic):
    if len(raw) < 48 or raw[:4] != magic:
        return False
    if magic in {b"wOFF", b"wOF2"}:
        length, tables, reserved = struct.unpack_from(">IHH", raw, 8)
        if length != len(raw) or not tables or reserved:
            return False
        if magic == b"wOF2":
            return 0 < struct.unpack_from(">I", raw, 20)[0] < len(raw) - 48
        directory_start, record_size = 44, 20
    else:
        tables = struct.unpack_from(">H", raw, 4)[0]
        directory_start, record_size = 12, 16
    directory_end = directory_start + tables * record_size
    if not tables or directory_end > len(raw):
        return False

    tags = set()
    for position in range(directory_start, directory_end, record_size):
        tag, first, second, third = struct.unpack_from(">4sIII", raw, position)
        offset, length = (first, second) if magic == b"wOFF" else (second, third)
        if offset < directory_end or offset + length > len(raw):
            return False
        tags.add(tag)
    return {b"cmap", b"head"}.issubset(tags)


def read_font(upload, load_staged=None):
    if not isinstance(upload, dict):
        raise SloganError("invalid_slogan_font")
    name = upload.get("name")
    if not isinstance(name, str):
        raise SloganError("invalid_slogan_font")
    if load_staged is not None and "uploadId" in upload:
        raw = load_staged(upload["uploadId"])
    else:
        encoded = upload.get("data")
        if not isinstance(encoded, str):
            raise SloganError("invalid_slogan_font")
        if len(encoded) > (MAX_FONT_BYTES + 2) // 3 * 4:
            raise SloganError("slogan_font_size")
        try:
            raw = base64.b64decode(encoded, validate=True)
        except (binascii.Error, ValueError) as error:
            raise SloganError("invalid_slogan_font") from error
    if len(raw) > MAX_FONT_BYTES:
        raise SloganError("slogan_font_size")
    suffix = Path(name.strip()).suffix.lower()
    mime = FONT_FORMATS.get(suffix, {}).get(raw[:4])
    if not mime or not valid_font(raw, raw[:4]):
        raise SloganError("invalid_slogan_font")
    identity = hashlib.sha256(raw).hexdigest()
    name = "".join(char for char in name if char.isprintable())[:180].strip()
    return {"id": identity, "name": name}, (mime, raw)


def font_catalog_from_slogans(slogans):
    return list({item["font"]["id"]: item["font"] for item in slogans if item["font"]}.values())


def validate_font_catalog(requested, current, uploads, load_staged):
    if not isinstance(uploads, dict) or not isinstance(requested, list):
        raise SloganError("invalid_home_slogans")
    if len(requested) > MAX_SLOGAN_FONTS or len(uploads) > MAX_SLOGAN_FONTS:
        raise SloganError("slogan_font_catalog_limit")

    existing = {font["id"]: font for font in current}
    by_requested_id = {}
    catalog = {}
    media_by_id = {}
    uploaded_bytes = 0
    for entry in requested:
        identifier = entry.get("id") if isinstance(entry, dict) else None
        if (not isinstance(identifier, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,64}", identifier)
                or identifier in by_requested_id):
            raise SloganError("invalid_home_slogans")
        if identifier in uploads:
            font, media = read_font(uploads[identifier], load_staged)
            uploaded_bytes += len(media[1])
            if uploaded_bytes > MAX_FONT_UPLOAD_BYTES:
                raise SloganError("slogan_font_batch_size")
            media_by_id[font["id"]] = media
            font = existing.get(font["id"], font)
        elif identifier in existing:
            font = existing[identifier]
        else:
            raise SloganError("slogan_font_unavailable")
        canonical = catalog.setdefault(font["id"], font)
        by_requested_id[identifier] = canonical
    if uploads.keys() - by_requested_id.keys():
        raise SloganError("invalid_home_slogans")
    return list(catalog.values()), by_requested_id, media_by_id


def validate_slogans(candidate, available_fonts, legacy_uploads):
    if not isinstance(candidate, list) or len(candidate) > MAX_SLOGANS:
        raise SloganError("invalid_home_slogans")
    seen = set()
    result = []
    used_uploads = set()
    for slogan in candidate:
        if not isinstance(slogan, dict):
            raise SloganError("invalid_home_slogans")
        identifier = slogan.get("id")
        text, color = slogan.get("text"), slogan.get("color")
        family, size = slogan.get("fontFamily"), slogan.get("size")
        weight, italic, shade_width = slogan.get("weight"), slogan.get("italic"), slogan.get("shadeWidth")
        if (not isinstance(identifier, str) or not re.fullmatch(r"[a-zA-Z0-9-]{1,50}", identifier)
                or identifier in seen or not isinstance(text, str) or not isinstance(color, str)
                or not re.fullmatch(r"#[0-9a-fA-F]{6}", color) or family not in ("serif", "sans", "upload")
                or type(size) is not int or not 18 <= size <= 72 or type(weight) is not int
                or weight not in (400, 600, 700) or type(italic) is not bool
                or type(shade_width) is not int or not 0 <= shade_width <= 100):
            raise SloganError("invalid_home_slogans")
        text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
        if (not text or len(text) > MAX_SLOGAN_LENGTH or text.count("\n") > 3
                or re.search(r"[\x00-\x09\x0b-\x1f\x7f\ud800-\udfff]", text)):
            raise SloganError("invalid_slogan_text")
        seen.add(identifier)
        font = None
        if family == "upload":
            if identifier in legacy_uploads:
                font_id = identifier
                used_uploads.add(identifier)
            else:
                requested = slogan.get("font")
                font_id = requested.get("id") if isinstance(requested, dict) else None
            if not isinstance(font_id, str) or font_id not in available_fonts:
                raise SloganError("slogan_font_unavailable")
            font = available_fonts[font_id]
        result.append({
            "id": identifier, "text": text, "fontFamily": family, "font": font, "size": size,
            "color": color.lower(), "weight": weight, "italic": italic, "shadeWidth": shade_width,
        })
    if legacy_uploads.keys() - used_uploads:
        raise SloganError("invalid_home_slogans")
    return result


def validate_slogan_settings(candidate, current, requested_fonts, uploads, *, load_staged=None):
    legacy_uploads = {}
    if requested_fonts is None:
        if not isinstance(uploads, dict) or len(uploads) > MAX_SLOGANS:
            raise SloganError("invalid_home_slogans")
        legacy_uploads = uploads
        requested_fonts = [*current, *({"id": identifier} for identifier in uploads)]
    catalog, available_fonts, media = validate_font_catalog(requested_fonts, current, uploads, load_staged)
    return validate_slogans(candidate, available_fonts, legacy_uploads), catalog, media
