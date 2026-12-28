import hashlib
import json
import mimetypes
import os
import re
import shutil
import sqlite3
import stat
import struct
import tempfile
import time
import zipfile
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from itertools import islice
from pathlib import Path
from random import shuffle
from threading import BoundedSemaphore, Lock
from unicodedata import normalize
from urllib.parse import parse_qs, quote, unquote, urlsplit
import warnings
from collections import OrderedDict

from PIL import Image, ImageOps, UnidentifiedImageError

from collections_store import CollectionError, apply_operation, change_collections, load_collections, named_item
from generated_media import PREVIEW_SECONDS, cached_preview, request_preview
from header_branding import BRANDING_LIMITS, MAX_SETTINGS_BODY, BrandingError, validate_branding
from home_slogans import MAX_ENCODED_FONT_UPLOAD_BYTES, SloganError, validate_slogan_settings
import settings_uploads
from hub_user import allowed, current_user, share_dir
from search_index import search as search_index
from recommendations import MAX_COUNTS, TILE_SIZES, mix, recommendations
from media_preview import (
    AUDIO_TYPES, PSD_EXTENSIONS, SEQUENCE_EXTENSIONS, TEXT_EXTENSIONS, VIDEO_TYPES, byte_range,
    frame_candidates, group_sequence_rows, is_previewable_gif, psd_thumbnail, sequence_groups, text_preview,
)
from settings_store import (
    DATA_DIR, DEFAULT_DIRECTORY, DEFAULT_LIBRARY_ID, DEFAULT_SHARE, DEFAULT_SHARE_ADDRESSES,
    legacy_library, load_branding_media, load_settings, load_slogan_font, store_settings,
)
from vector_preview import EPS_EXTENSIONS, SVG_CSP, VECTOR_EXTENSIONS, document_bitmap, postscript_source, svg_image
from view_access import department_keys, directory_people, visible_navigation


APP_ROOT = Path(__file__).resolve().parent
APP_CONFIG = json.loads((APP_ROOT / "app.json").read_text(encoding="utf-8-sig"))
SLUG = APP_CONFIG["slug"]
BUILD_FILE = APP_ROOT / "version.json"
BUILD_ID = json.loads(BUILD_FILE.read_text("utf8"))["build"] if BUILD_FILE.is_file() else "dev"
SHARE_IDS = tuple(APP_CONFIG.get("shares", []))
SHARE_LABELS = {
    "market": "市场部素材",
    "market-cbr": "市场部素材-CBR",
    "market-cds": "市场部素材-CDS",
    "market-cm": "市场部素材-CM",
    "market-hz": "市场部素材-HZ",
    "market-mt": "市场部素材-MT",
    "market-rd": "市场部素材-RD",
    "market-tu": "市场部素材-TU",
    "marketcd": "市场部素材成都",
    "project": "56渲染工程包",
    "theme": "55Slots主题素材",
}
DIRECTORY_IDS = tuple(APP_CONFIG.get("directory", []))
EMAIL = re.compile(r"[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+")
PAGE_SIZE = 30
MAX_ENTRIES = 2000
MAX_PREVIEW_BYTES = 100 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 32_000_000
warnings.filterwarnings("error", category=Image.DecompressionBombWarning)
PREVIEW_READS = BoundedSemaphore(4)
PREVIEW_CACHE_LIMIT = 256 * 1024 * 1024
_preview_cache = OrderedDict()
_preview_cache_bytes = 0
_preview_cache_lock = Lock()
MODEL_THUMBNAIL_DIR = DATA_DIR / "model-thumbnails"
MODEL_THUMBNAIL_MAX_BYTES = 8 * 1024 * 1024
MODEL_CACHE_VERSION = 4
_model_trim_lock = Lock()
_model_write_lock = Lock()
_model_last_trim = 0
MEDIA_READS = BoundedSemaphore(6)
DOWNLOADS = BoundedSemaphore(2)
ZIP_GROUPS = {"folder": "文件夹", "sequence": "序列帧", "image": "图片", "design": "设计文件",
              "video": "视频", "audio": "音频", "text": "文本", "other": "其他"}
FOLDER_PREVIEW_READS = BoundedSemaphore(4)
SEQUENCE_READS = BoundedSemaphore(2)
MAX_SEQUENCE_ENTRIES = 12_000
KINDS = {
    "image": {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".tga", ".avif"},
    "design": {".psd", ".psb", ".fig", ".aep", ".sketch", ".glb", ".gltf", ".fbx"} | VECTOR_EXTENSIONS,
    "video": {".mp4", ".mov", ".webm", ".m4v", ".avi", ".mkv"},
    "audio": set(AUDIO_TYPES),
    "text": TEXT_EXTENSIONS,
}
MODEL_EXTENSIONS = {".glb", ".gltf", ".fbx"}
MODEL_TYPES = {".glb": "model/gltf-binary", ".gltf": "model/gltf+json", ".fbx": "application/octet-stream"}
MODEL_RESOURCES = {
    ".bin": "application/octet-stream", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
    ".webp": "image/webp", ".avif": "image/avif", ".bmp": "image/bmp", ".gif": "image/gif",
    ".tga": "application/octet-stream", ".ktx2": "image/ktx2",
}
KNOWN_EXTENSIONS = sorted({suffix[1:].upper() for group in KINDS.values() for suffix in group})
PREVIEW_EXTENSIONS = KINDS["image"] | PSD_EXTENSIONS | VECTOR_EXTENSIONS | MODEL_EXTENSIONS
IGNORED_SHARE_NAMES = ("@eadir", "thumbs.db")


def preview_cache_get(key, inspect):
    with _preview_cache_lock:
        result = _preview_cache.get(key)
        if result is None:
            return None
        _preview_cache.move_to_end(key)
    return result if inspect else result[:2]


def preview_cache_put(key, result):
    global _preview_cache_bytes
    size = len(result[0])
    if size > 8 * 1024 * 1024:
        return
    with _preview_cache_lock:
        previous = _preview_cache.pop(key, None)
        if previous:
            _preview_cache_bytes -= len(previous[0])
        _preview_cache[key] = result
        _preview_cache_bytes += size
        while _preview_cache and _preview_cache_bytes > PREVIEW_CACHE_LIMIT:
            _key, old = _preview_cache.popitem(last=False)
            _preview_cache_bytes -= len(old[0])


def model_thumbnail_path(root, relative):
    source = library_path(root, relative)
    if source.suffix.lower() not in MODEL_EXTENSIONS or not source.is_file():
        raise RequestError(404, "model_unavailable")
    info = source.stat()
    version = (info.st_size, info.st_mtime_ns, info.st_ctime_ns, MODEL_CACHE_VERSION)
    key = hashlib.sha256((str(source) + "\0" + repr(version)).encode()).hexdigest()
    return MODEL_THUMBNAIL_DIR / (key + ".png")


def trim_model_thumbnails():
    global _model_last_trim
    if not _model_trim_lock.acquire(blocking=False):
        return
    try:
        if time.monotonic() - _model_last_trim < 30:
            return
        _model_last_trim = time.monotonic()
        entries = []
        for path in MODEL_THUMBNAIL_DIR.iterdir():
            if path.suffix.lower() != ".png":
                continue
            try:
                info = path.stat()
                entries.append((info.st_mtime, info.st_size, path))
            except OSError:
                continue
        total = sum(size for _stamp, size, _path in entries)
        for _stamp, size, path in sorted(entries):
            if total <= 512 * 1024 * 1024:
                break
            try:
                path.unlink()
                total -= size
            except OSError:
                continue
    except OSError:
        return
    finally:
        _model_trim_lock.release()


class RequestError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code


def request_path(path):
    parts = path.split("/", 4)
    if len(parts) == 5 and parts[1] == "lab" and parts[3] == SLUG:
        return "/" + parts[4]
    prefix = f"/{SLUG}/"
    if path.startswith(prefix):
        return path[len(prefix) - 1:]
    return path


def relative_parts(relative):
    if not relative:
        return []
    parts = relative.split("/")
    if any(part in {"", ".", ".."} or re.search(r'[\\:\x00-\x1f]', part) for part in parts):
        raise RequestError(400, "invalid_path")
    return parts


def share_variable(share):
    return "HUB_SHARE_" + re.sub(r"[^A-Z0-9]", "_", share.upper())


def share_status(share):
    if share not in SHARE_IDS:
        raise RequestError(400, "unknown_share")
    if not os.environ.get(share_variable(share)):
        return {"id": share, "name": SHARE_LABELS.get(share, share), "status": "unapproved", "mount": None}
    try:
        mount = share_dir(share)
    except OSError:
        mount = None
    return {"id": share, "name": SHARE_LABELS.get(share, share),
            "status": "available" if mount else "unavailable", "mount": mount}


def share_root(share):
    entry = share_status(share)
    if entry["status"] != "available":
        code = "share_unapproved" if entry["status"] == "unapproved" else "share_unavailable"
        raise RequestError(503, code)
    try:
        return Path(entry["mount"]).resolve(strict=True)
    except OSError as error:
        raise RequestError(503, "share_unavailable") from error


def directory_status(share, relative):
    try:
        root = share_root(share)
        folder = library_path(root, relative)
        if not stat.S_ISDIR(folder.stat().st_mode):
            return "not_found"
        with os.scandir(folder):
            return "available"
    except RequestError as error:
        return error.code
    except (FileNotFoundError, NotADirectoryError):
        return "not_found"
    except (ValueError, RuntimeError):
        return "invalid_path"
    except OSError:
        return "share_unavailable"


def library_root(relative=DEFAULT_DIRECTORY, share=DEFAULT_SHARE):
    try:
        root = library_path(share_root(share), relative)
    except FileNotFoundError as error:
        raise RequestError(503, "library_missing") from error
    if not root.is_dir():
        raise RequestError(503, "library_missing")
    return root


def library_details(relative, share=DEFAULT_SHARE):
    name = relative.rsplit("/", 1)[-1] or SHARE_LABELS.get(share, share)
    if share == DEFAULT_SHARE:
        key = name if relative == DEFAULT_DIRECTORY else hashlib.sha256(relative.encode()).hexdigest()
    else:
        key = hashlib.sha256(f"{share}:{relative}".encode()).hexdigest()
    return {"name": name, "key": key}


def library_path(root, relative):
    path = root
    for part in relative_parts(relative):
        if part.casefold() in IGNORED_SHARE_NAMES:
            raise RequestError(404, "not_found")
        candidate = path.joinpath(part)
        path = candidate.resolve(strict=True)
        # Skip redirected entries, including junctions outside the configured folder.
        if not path.is_relative_to(root) or candidate != path or candidate.is_symlink():
            raise RequestError(404, "not_found")
    return path


def asset_kind(extension):
    return next((kind for kind, suffixes in KINDS.items() if extension in suffixes), "other")


def asset_row(path, name, extension, *, folder=False):
    return {
        "id": hashlib.sha256(path.encode()).hexdigest(),
        "path": path,
        "name": name,
        "kind": "folder" if folder else asset_kind(extension),
        "extension": extension.removeprefix(".").upper(),
        "preview": extension in PREVIEW_EXTENSIONS,
    }


def visible_entry(entry):
    if entry.name.startswith(".") or entry.name.casefold() in IGNORED_SHARE_NAMES or entry.is_symlink():
        return False
    is_junction = getattr(entry, "is_junction", None)
    if is_junction and is_junction():
        return False
    if is_junction is None and os.name == "nt":
        if entry.stat(follow_symlinks=False).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            return False
    try:
        entry.name.encode()
        relative_parts(entry.name)
    except (UnicodeError, RequestError):
        return False
    return True


def list_assets(root, relative, query, kind, sort, page):
    folder = library_path(root, relative)
    if not folder.is_dir():
        raise RequestError(404, "not_found")
    keywords = query.casefold().split()
    rows = []
    with os.scandir(folder) as directory:
        for index, entry in enumerate(islice(directory, MAX_ENTRIES + 1)):
            if index == MAX_ENTRIES:
                break
            if not visible_entry(entry):
                continue
            if any(keyword not in entry.name.casefold() for keyword in keywords):
                continue
            if entry.is_dir(follow_symlinks=False):
                row_kind, extension = "folder", ""
            elif kind != "folder" and entry.is_file(follow_symlinks=False):
                extension = Path(entry.name).suffix.lower()
                row_kind = asset_kind(extension)
            else:
                continue
            if kind != "all" and row_kind not in {kind, "folder"}:
                continue
            path = f"{relative}/{entry.name}" if relative else entry.name
            rows.append(asset_row(path, entry.name, extension, folder=row_kind == "folder"))
        else:
            index = -1
    rows.sort(key=lambda row: (row["name"].casefold(), row["name"]), reverse=sort == "desc")
    rows.sort(key=lambda row: row["kind"] != "folder")
    start = (page - 1) * PAGE_SIZE
    return {"items": rows[start:start + PAGE_SIZE], "total": len(rows),
            "pageSize": PAGE_SIZE, "limited": index == MAX_ENTRIES}


def list_folders(root, relative, focus, page):
    if focus and len(relative_parts(focus)) != 1:
        raise RequestError(400, "invalid_path")
    listing = list_assets(root, relative, "", "folder", "asc", page)
    if focus and not focus.startswith("."):
        path = f"{relative}/{focus}" if relative else focus
        try:
            if library_path(root, path).is_dir():
                listing["focused"] = asset_row(path, focus, "", folder=True)
        except (FileNotFoundError, RequestError):
            pass
    return listing


def folder_cover(root, relative, *, inspect_sequence=False):
    folder = library_path(root, relative)
    if not folder.is_dir():
        raise RequestError(404, "not_found")
    if not FOLDER_PREVIEW_READS.acquire(timeout=2):
        raise RequestError(503, "preview_busy")
    thumbnails, other_files = [], []
    candidates = [] if inspect_sequence else None
    prefix = f"{relative}/" if relative else ""
    try:
        with os.scandir(folder) as entries:
            for index, entry in enumerate(entries):
                if index >= (MAX_SEQUENCE_ENTRIES if candidates is not None else 120):
                    candidates = None
                    break
                if not visible_entry(entry):
                    continue
                if not entry.is_file(follow_symlinks=False):
                    candidates = None
                else:
                    name = entry.name
                    if candidates is not None:
                        if next(frame_candidates(name), None):
                            candidates.append(name)
                        else:
                            candidates = None
                    if len(thumbnails) < 4:
                        extension = Path(name).suffix.lower()
                        if extension in PREVIEW_EXTENSIONS or extension in KINDS["video"]:
                            thumbnails.append(asset_row(prefix + name, name, extension))
                        elif len(other_files) < 4:
                            other_files.append(asset_row(prefix + name, name, extension))
                if candidates is None and len(thumbnails) == 4:
                    break
        result = {"items": (thumbnails + other_files)[:4]}
        if candidates:
            sequence = next(sequence_groups(candidates), None)
            if sequence and len(sequence[1]) == len(candidates):
                label, frames = sequence
                first = frames[0][1]
                result["sequence"] = {
                    **asset_row(prefix + first, first, Path(first).suffix.lower()),
                    "sequenceName": label, "frameCount": len(frames), "folder": relative,
                }
        return result
    finally:
        FOLDER_PREVIEW_READS.release()


def describe_formats(extensions):
    return [{"extension": suffix, "kind": asset_kind("." + suffix.lower())} for suffix in extensions]


def format_extensions(format_filter):
    if format_filter == "all":
        return (), False
    if format_filter == "kind:other":
        return KNOWN_EXTENSIONS, True
    if format_filter.startswith("kind:"):
        kind = format_filter[5:]
        if kind not in KINDS:
            raise RequestError(400, "invalid_format")
        return sorted(suffix[1:].upper() for suffix in KINDS[kind]), False
    return (format_filter,), False


def browse_assets(root, relative, query, format_filter, sort, page, folder_page, include_folders=True,
                  group_sequences=False, focus=None):
    if focus and len(relative_parts(focus)) != 1:
        raise RequestError(400, "invalid_path")
    folder = library_path(root, relative)
    if not folder.is_dir():
        raise RequestError(404, "not_found")
    keywords = query.casefold().split()
    extensions, exclude = format_extensions(format_filter)
    folders, files, formats = [], [], set()
    limited = False
    with os.scandir(folder) as directory:
        for index, entry in enumerate(islice(directory, MAX_ENTRIES + 1)):
            if index == MAX_ENTRIES:
                limited = True
                break
            if not visible_entry(entry):
                continue

            matches = all(word in entry.name.casefold() for word in keywords)
            path = f"{relative}/{entry.name}" if relative else entry.name
            if entry.is_dir(follow_symlinks=False):
                if include_folders and matches:
                    folders.append(asset_row(path, entry.name, "", folder=True))
            elif entry.is_file(follow_symlinks=False):
                extension = Path(entry.name).suffix.lower()
                label = extension.removeprefix(".").upper()
                formats.add(label)
                if matches and (not extensions or (label in extensions) != exclude):
                    files.append(asset_row(path, entry.name, extension))

    if group_sequences and not keywords:
        files, focus = group_sequence_rows(files, focus)
    for rows in (folders, files):
        rows.sort(key=lambda row: (row["name"].casefold(), row["name"]), reverse=sort == "desc")
    focused = None
    if focus:
        for position, row in enumerate(files):
            if row["name"] == focus:
                page = position // PAGE_SIZE + 1
                focused = {"id": row["id"], "page": page}
                break
    start, folder_start = (page - 1) * PAGE_SIZE, (folder_page - 1) * PAGE_SIZE
    for row in files[start:start + PAGE_SIZE]:
        if "." + row["extension"].lower() in MODEL_EXTENSIONS:
            try:
                info = library_path(root, row["path"]).stat()
                row["modelVersion"] = f"{info.st_size}-{info.st_mtime_ns}-{info.st_ctime_ns}"
            except (OSError, RequestError):
                pass
    return {
        "items": files[start:start + PAGE_SIZE], "total": len(files), "pageSize": PAGE_SIZE,
        "folders": folders[folder_start:folder_start + PAGE_SIZE], "folderTotal": len(folders),
        "formats": describe_formats(sorted(formats)), "limited": limited, "focused": focused,
    }


def index_library(item):
    try:
        root = library_root(item["directory"], item["share"])
    except RequestError as error:
        raise OSError("Library root unavailable") from error

    pending = [""]
    while pending:
        relative = pending.pop()
        try:
            # Recheck queued directories in case a share entry has been replaced.
            with os.scandir(library_path(root, relative)) as directory:
                for entry in directory:
                    if not visible_entry(entry):
                        continue
                    path = f"{relative}/{entry.name}" if relative else entry.name
                    if entry.is_dir(follow_symlinks=False):
                        pending.append(path)
                    elif entry.is_file(follow_symlinks=False):
                        yield path, entry.name, Path(entry.name).suffix.removeprefix(".").upper()
        except (OSError, RequestError):
            yield None


def search_libraries(libraries, query, format_filter, sort, page, *, folder=""):
    extensions, exclude = format_extensions(format_filter)
    sources, origins = {}, {}
    unavailable = 0
    for item in libraries:
        share = item["share"]
        mount = os.environ.get(share_variable(share)) if share in SHARE_IDS else None
        if not mount:
            unavailable += 1
            continue
        details = describe_library(item)
        key = hashlib.sha256(f'{details["key"]}\0{mount}'.encode()).hexdigest()
        sources[key] = lambda item=item: index_library(item)
        origins[key] = details

    items = []
    total = indexing = indexed_files = 0
    formats = []
    if sources:
        rows, formats, total, indexing, incomplete, indexed_files = search_index(
            sources, query.casefold().split(), extensions, exclude, sort, page, PAGE_SIZE,
            ignored_names=IGNORED_SHARE_NAMES, folder=folder,
        )
        unavailable += incomplete
        for key, path, name, _extension in rows:
            items.append({
                **asset_row(path, name, Path(name).suffix.lower()),
                "library": origins[key],
                "folder": path.rpartition("/")[0],
            })
    return {
        "items": items, "total": total, "pageSize": PAGE_SIZE, "formats": describe_formats(formats),
        "indexing": indexing, "incomplete": unavailable,
        "libraryCount": len(libraries), "indexedFiles": indexed_files,
    }


def preview_sidecar(root, relative, suffix):
    name = Path(relative).stem
    if name.endswith(".preview"):
        return None
    folder = relative.rpartition("/")[0]
    preview = f"{name}.preview{suffix}"
    try:
        path = library_path(root, f"{folder}/{preview}" if folder else preview)
    except (FileNotFoundError, RequestError):
        return None
    return path if path.is_file() else None


def light_preview_source(root, relative):
    path = library_path(root, relative)
    if not path.is_file():
        raise RequestError(404, "not_found")
    extension = path.suffix.lower()
    if extension in KINDS["video"]:
        return preview_sidecar(root, relative, ".mp4") or path, "video"
    if extension in KINDS["audio"]:
        return path, "audio"
    raise RequestError(415, "media_unavailable")


@lru_cache(maxsize=12)
def scan_sequences(folder, modified, interval):
    # The cache key uses both the directory timestamp and a short time interval for network shares.
    if not SEQUENCE_READS.acquire(timeout=3):
        raise RequestError(503, "preview_busy")
    names = []
    limited = False
    try:
        with os.scandir(folder) as directory:
            for index, entry in enumerate(islice(directory, MAX_SEQUENCE_ENTRIES + 1)):
                if index == MAX_SEQUENCE_ENTRIES:
                    limited = True
                    break
                if (Path(entry.name).suffix.lower() in SEQUENCE_EXTENSIONS and visible_entry(entry)
                        and entry.is_file(follow_symlinks=False)):
                    names.append(entry.name)
        sequences = {}
        for _label, sequence in sequence_groups(names):
            for _number, name in sequence:
                sequences[name] = sequence
        return sequences, limited
    finally:
        SEQUENCE_READS.release()


def sequence_manifest(root, relative):
    path = library_path(root, relative)
    if next(frame_candidates(path.name), None) is None or not path.is_file():
        raise RequestError(404, "sequence_unavailable")
    folder = path.parent
    sequences, limited = scan_sequences(folder, folder.stat().st_mtime_ns, int(time.monotonic() // 20))
    sequence = sequences.get(path.name)
    if not sequence:
        raise RequestError(404, "sequence_unavailable")
    numbers = [number for number, _name in sequence]
    gaps = {after - before for before, after in zip(numbers, numbers[1:])}
    stride = gaps.pop() if len(gaps) == 1 else 1
    return {
        "frames": [{"name": name, "number": number} for number, name in sequence],
        "missing": (numbers[-1] - numbers[0]) // stride + 1 - len(numbers),
        "limited": limited,
    }


def featured_fit(image):
    if getattr(image, "is_animated", False):
        return 0
    width, height = image.size
    if image.getexif().get(274) in (5, 6, 7, 8):
        width, height = height, width
    if width < 960 or height < 360:
        return 0
    ratio = width / height
    if not 1.45 <= ratio <= 7:
        return 0
    if "A" in image.getbands() or "transparency" in image.info:
        if image.convert("RGBA").getchannel("A").getextrema()[0] < 255:
            return 0
    return 2 if 2 <= ratio <= 4.75 else 1


def read_preview(root, relative, size, *, inspect=False, minimum_fit=0):
    path = library_path(root, relative)
    extension = path.suffix.lower()
    if not path.is_file():
        raise RequestError(404, "preview_unavailable")
    if minimum_fit and extension not in KINDS["image"]:
        raise RequestError(404, "preview_unavailable")
    if extension in KINDS["video"]:
        status, poster = request_preview(preview_sidecar(root, relative, ".mp4") or path, "poster", wait=0 if inspect else 3)
        if status != "ready":
            raise RequestError(503 if status in {"queued", "busy"} else 422, "preview_unavailable")
        result = poster.read_bytes(), "image/jpeg"
        return (*result, 0) if inspect else result
    if extension not in PREVIEW_EXTENSIONS:
        raise RequestError(404, "preview_unavailable")
    info = path.stat()
    cache_key = (str(path), info.st_size, info.st_mtime_ns, size, inspect, minimum_fit)
    cached = preview_cache_get(cache_key, inspect)
    if cached is not None:
        return cached
    if not PREVIEW_READS.acquire(timeout=20):
        raise RequestError(503, "preview_unavailable")
    try:
        source_path = path
        thumbnail = None
        max_side = {"large": 1920, "frame": 720, "hover": 320, "tile": 240}.get(size, 500)
        if extension in PSD_EXTENSIONS | VECTOR_EXTENSIONS:
            source_path = preview_sidecar(root, relative, ".png") or path
        if source_path == path:
            info = path.stat()
            if extension in PSD_EXTENSIONS and (size == "thumb" or info.st_size > MAX_PREVIEW_BYTES):
                thumbnail = psd_thumbnail(path, info.st_size)
            elif extension == ".svg":
                content = svg_image(path)
                if content is None:
                    raise RequestError(422, "preview_unavailable")
                result = content, "image/svg+xml", 0
                preview_cache_put(cache_key, result)
                return result if inspect else result[:2]
            elif extension in VECTOR_EXTENSIONS and info.st_size <= MAX_PREVIEW_BYTES:
                thumbnail = document_bitmap(path, extension, info, max_side)
        if thumbnail is None and (source_path.stat().st_size > MAX_PREVIEW_BYTES
                                  or (source_path == path and extension in VECTOR_EXTENSIONS)):
            raise RequestError(422, "preview_unavailable")
        formats = (["PNG", "TIFF"] if thumbnail else ["PNG"]) if extension in VECTOR_EXTENSIONS else None
        with (BytesIO(thumbnail) if thumbnail else source_path.open("rb")) as source, Image.open(source, formats=formats) as image:
            if image.width * image.height > Image.MAX_IMAGE_PIXELS:
                raise RequestError(422, "preview_unavailable")
            fit = featured_fit(image) if (inspect or minimum_fit) and extension in KINDS["image"] else 0
            if fit < minimum_fit:
                raise RequestError(404, "preview_unavailable")
            image.thumbnail((max_side, max_side))
            frame = ImageOps.exif_transpose(image)
            output = BytesIO()
            if "A" in frame.getbands() or "transparency" in frame.info:
                frame.convert("RGBA").save(output, format="WEBP", quality=85, method=2)
                media_type = "image/webp"
            else:
                frame.convert("RGB").save(output, format="JPEG", quality=88 if size == "large" else 80)
                media_type = "image/jpeg"
            result = output.getvalue(), media_type, fit
            preview_cache_put(cache_key, result)
            return result if inspect else result[:2]
    except (Image.DecompressionBombError, Image.DecompressionBombWarning, UnidentifiedImageError,
            EOFError, ValueError, SyntaxError, struct.error) as error:
        raise RequestError(422, "preview_unavailable") from error
    finally:
        PREVIEW_READS.release()


def recommendation_candidates(root, attempts):
    folders = [""]
    still_groups, video_groups = {}, {}
    early = min(4, attempts)
    early_count = 0
    remaining = 4000
    for _ in range(24):
        if not folders or remaining <= 0:
            break
        folder = folders.pop()
        prefix = folder + "/" if folder else ""
        nested = []
        try:
            with os.scandir(library_path(root, folder)) as entries:
                for entry in islice(entries, min(remaining, MAX_ENTRIES)):
                    remaining -= 1
                    if not visible_entry(entry):
                        continue
                    path = prefix + entry.name
                    if entry.is_dir(follow_symlinks=False):
                        nested.append(path)
                    elif entry.is_file(follow_symlinks=False):
                        extension = Path(entry.name).suffix.lower()
                        candidate = (path, entry.name, extension)
                        if extension in PREVIEW_EXTENSIONS:
                            if early_count < early:
                                early_count += 1
                                yield candidate
                            else:
                                still_groups.setdefault(folder, []).append(candidate)
                        elif extension in KINDS["video"]:
                            video_groups.setdefault(folder, []).append(candidate)
        except (OSError, RequestError, ValueError, RuntimeError):
            continue
        shuffle(nested)
        folders[0:0] = nested

    remaining_attempts = attempts - early_count
    videos = mix(video_groups.values(), min(4, remaining_attempts))
    yield from videos
    yield from mix(still_groups.values(), remaining_attempts - len(videos))


def sample_library(item, limit, featured_target):
    try:
        root = library_root(item["directory"], item["share"])
    except (OSError, RequestError, ValueError, RuntimeError):
        return

    seen_frames = set()
    sampled = 0
    featured_found = preferred_found = 0
    for path, name, extension in recommendation_candidates(root, max(32, 2 * limit)):
        frame = next(frame_candidates(name), None)
        sequence = (path.rpartition("/")[0], frame[0]) if frame else None
        if sequence and sequence in seen_frames:
            continue
        minimum_fit = 0
        if sampled >= limit:
            minimum_fit = 2 if featured_found >= featured_target else 1
        try:
            _, media_type, fit = read_preview(root, path, "thumb", inspect=True, minimum_fit=minimum_fit)
        except (OSError, RequestError, ValueError, RuntimeError):
            continue
        if sequence:
            seen_frames.add(sequence)
        yield path, name, extension, fit, media_type in {"image/webp", "image/svg+xml"}
        sampled += 1
        featured_found += bool(fit)
        preferred_found += fit == 2
        if sampled >= limit and preferred_found >= featured_target:
            break


def recommendation_board(navigation, counts):
    featured_count, recommended_count = counts["featured"], counts["recommended"]
    if not (featured_count or recommended_count):
        return {"featured": [], "items": [], "pending": False}
    sample_limit = max(18, featured_count + recommended_count)
    featured_target = featured_count * 2
    sources, details = {}, {}
    for item in navigation:
        if item["type"] != "library":
            continue
        mount = os.environ.get(share_variable(item["share"]))
        if mount:
            library = describe_library(item)
            key = (library["key"], mount, sample_limit, featured_target)
            details[key] = library
            sources[key] = lambda item=item: sample_library(item, sample_limit, featured_target)

    groups, pending = recommendations(sources)
    hero_groups, thumbnail_groups = [], []
    for key, sample in groups.items():
        library = details[key]
        hero, thumbnails = [], []
        for path, name, extension, fit, alpha in sample:
            item = {**asset_row(path, name, extension), "library": library, "preserveAlpha": alpha}
            thumbnails.append(item)
            if fit:
                hero.append((fit, item))
        hero_groups.append(hero)
        thumbnail_groups.append(thumbnails)

    featured = [item for _, item in mix(hero_groups, featured_count, priority=lambda entry: entry[0])]
    featured_ids = {(item["library"]["id"], item["id"]) for item in featured}
    other_groups = [[item for item in group if (item["library"]["id"], item["id"]) not in featured_ids]
                    for group in thumbnail_groups]
    items = mix(other_groups, recommended_count) if recommended_count else []
    return {"featured": featured, "items": items, "pending": pending}


def page_number(params, field="page"):
    page = params.get(field, "1")
    if not re.fullmatch(r"[1-9]\d{0,3}", page):
        raise RequestError(400, "invalid_page")
    return int(page)


def can_manage(user, settings):
    return user["can_edit"] and (user["owner"] or allowed(user, settings["admins"]))


def normalize_email_list(emails):
    if not isinstance(emails, list) or any(
        not isinstance(email, str) or not EMAIL.fullmatch(email.strip().lower()) for email in emails
    ):
        raise RequestError(400, "invalid_email")
    return sorted({email.strip().lower() for email in emails})


def selected_library(navigation, identifier):
    return next((item for item in navigation
                 if item["type"] == "library" and (identifier is None or item["id"] == identifier)), None)


def network_location(value):
    if value.startswith("\\\\"):
        host, separator, relative = value.lstrip("\\").replace("\\", "/").partition("/")
    elif value.lower().startswith("smb://"):
        url = urlsplit(value)
        if url.query or url.fragment:
            raise RequestError(400, "invalid_share_address")
        host, separator, relative = url.netloc, "/", unquote(url.path.lstrip("/"))
    else:
        raise RequestError(400, "invalid_share_address")
    if not separator or not relative.strip("/") or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]*", host):
        raise RequestError(400, "invalid_share_address")
    try:
        return {"host": host, "parts": relative_parts(relative.rstrip("/"))}
    except RequestError as error:
        raise RequestError(400, "invalid_share_address") from error


def normalize_share_addresses(value):
    if not isinstance(value, dict):
        raise RequestError(400, "invalid_share_address")
    result = {}
    for share, address in value.items():
        if share not in SHARE_IDS or not isinstance(address, str):
            raise RequestError(400, "invalid_share_address")
        address = address.strip()
        if address:
            location = network_location(address)
            address = "\\\\" + "\\".join([location["host"], *location["parts"]])
        result[share] = address
    return result


def resolve_share_directory(address, addresses):
    address = address.strip()
    if address.startswith('"') and address.endswith('"'):
        address = address[1:-1].strip()
    location = network_location(address)
    parts = location["parts"]
    folded = [part.casefold() for part in parts]
    matches = []
    for share in SHARE_IDS:
        configured = addresses.get(share) or DEFAULT_SHARE_ADDRESSES.get(share)
        if not configured:
            continue
        root = network_location(configured)
        prefix = [part.casefold() for part in root["parts"]]
        if location["host"].casefold() == root["host"].casefold() and folded[:len(prefix)] == prefix:
            matches.append((len(prefix), share))
    if not matches:
        raise RequestError(404, "share_address_unmapped")
    depth, share = max(matches, key=lambda match: match[0])
    folder = "/".join(parts[depth:])
    status = directory_status(share, folder)
    return {"status": status, "share": share, "directory": folder, "label": parts[-1]}


def describe_library(item, addresses=None):
    if item is None:
        return None
    details = library_details(item["directory"], item["share"])
    if item["id"] != DEFAULT_LIBRARY_ID:
        key = f'{item["id"]}:{details["key"]}'
        details["key"] = hashlib.sha256(key.encode()).hexdigest()
    details["id"] = item["id"]
    details["name"] = item["label"]
    address = addresses.get(item["share"]) if addresses is not None else None
    if address:
        location = network_location(address)
        location["parts"].extend(relative_parts(item["directory"]))
        details["networkLocation"] = location
    return details


def public_navigation(navigation):
    return [{key: item[key] for key in ("id", "type", "parent", "label")} for item in navigation]


def navigation_name_groups(items):
    groups = {}
    for item in items:
        key = (item["parent"], normalize("NFKC", item["label"]).strip().lower())
        groups.setdefault(key, set()).add(item["id"])
    return groups


def validate_navigation(raw_items, previous):
    if not isinstance(raw_items, list):
        raise RequestError(400, "invalid_navigation")
    items, children, copies = {}, {}, {}
    prior_items = {item["id"]: item for item in previous}
    for raw in raw_items:
        if not isinstance(raw, dict):
            raise RequestError(400, "invalid_navigation")
        identifier, kind, parent, label = (raw.get(key) for key in ("id", "type", "parent", "label"))
        if (not isinstance(identifier, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", identifier)
                or identifier in items or kind not in ("category", "library")
                or (parent is not None and not isinstance(parent, str))
                or not isinstance(label, str) or not label.strip()):
            raise RequestError(400, "invalid_navigation")
        item = {"id": identifier, "type": kind, "parent": parent, "label": label.strip()}
        if "copyOf" in raw and identifier not in prior_items:
            source = raw["copyOf"]
            if not isinstance(source, str) or prior_items.get(source, {}).get("type") != kind:
                raise RequestError(400, "navigation_copy_source_missing")
            copies[identifier] = source
        if kind == "library":
            share, relative = raw.get("share"), raw.get("directory")
            if not isinstance(share, str) or not isinstance(relative, str):
                raise RequestError(400, "library_source_required")
            item.update(share=share, directory=relative)
        items[identifier] = item
        children.setdefault(parent, []).append(item)

    for parent in children:
        if parent is not None and items.get(parent, {}).get("type") != "category":
            raise RequestError(400, "invalid_navigation")

    ordered = []
    pending = list(reversed(children.get(None, [])))
    while pending:
        item = pending.pop()
        ordered.append(item)
        pending.extend(reversed(children.get(item["id"], [])))
    if len(ordered) != len(items):
        raise RequestError(400, "invalid_navigation")

    prior_names = navigation_name_groups(previous)
    for key, identifiers in navigation_name_groups(ordered).items():
        if len(identifiers) > 1 and not identifiers.issubset(prior_names.get(key, set())):
            raise RequestError(400, "duplicate_navigation_label")

    prior_paths = {item["id"]: (item["share"], item["directory"])
                   for item in previous if item["type"] == "library"}
    roots = {}
    for item in ordered:
        if item["type"] != "library":
            continue
        share, relative = item["share"], item["directory"]
        if prior_paths.get(item["id"]) == (share, relative):
            continue
        if share not in roots:
            roots[share] = share_root(share)
        try:
            folder = library_path(roots[share], relative)
        except FileNotFoundError as error:
            raise RequestError(404, "not_found") from error
        if not folder.is_dir():
            raise RequestError(404, "not_found")
    return ordered, copies


def settings_people():
    return directory_people(DIRECTORY_IDS, EMAIL.fullmatch)


def normalize_view_access(raw, previous, navigation, copies):
    if not isinstance(raw, dict) or not isinstance(raw.get("rules"), dict):
        raise RequestError(400, "invalid_view_access")
    new_departments = set()

    def normalize_departments(value, previous_value):
        if not isinstance(value, list) or any(not isinstance(key, str) for key in value):
            raise RequestError(400, "invalid_view_access")
        keys = set(value)
        new_departments.update(keys.difference(previous_value))
        return sorted(keys)

    departments = normalize_departments(raw.get("departments"), previous["departments"])
    rules = {}
    for item in navigation:
        identifier = item["id"]
        if identifier not in raw["rules"]:
            copied_rule = previous["rules"].get(copies.get(identifier))
            if copied_rule is not None:
                rules[identifier] = copied_rule
            continue
        rule = raw["rules"][identifier]
        if not isinstance(rule, dict):
            raise RequestError(400, "invalid_view_access")
        previous_rule = previous["rules"].get(identifier, {})
        rules[identifier] = {
            "viewers": normalize_email_list(rule.get("viewers")),
            "departments": normalize_departments(rule.get("departments"), previous_rule.get("departments", [])),
        }

    if new_departments:
        known = {
            key
            for person in settings_people()["people"]
            for placement in person["placements"]
            for key in department_keys(placement["source"], placement["department"])
        }
        if not new_departments.issubset(known):
            raise RequestError(400, "unknown_view_department")
    return {"departments": departments, "rules": rules}


def zip_label(label):
    return re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", label).strip(" .") or "素材库"


def folder_entries(root, relative):
    pending = [relative]
    while pending:
        path = pending.pop()
        yield path, True
        with os.scandir(library_path(root, path)) as entries:
            for entry in entries:
                if not visible_entry(entry):
                    continue
                child = path + "/" + entry.name
                if entry.is_dir(follow_symlinks=False):
                    pending.append(child)
                elif entry.is_file(follow_symlinks=False):
                    yield child, False


def unique_zip_name(name, used, *, directory):
    stem, extension = (name, "") if directory else os.path.splitext(name)
    candidate = name
    suffix = 2
    while candidate.casefold() in used:
        candidate = f"{stem} ({suffix}){extension}"
        suffix += 1
    used.add(candidate.casefold())
    return candidate


def resolve_download_items(items, libraries, invalid_code):
    if not isinstance(items, list) or not items:
        raise RequestError(400, invalid_code)
    roots, selected = {}, []
    for item in items:
        if not isinstance(item, dict):
            raise RequestError(400, invalid_code)
        identifier, key, path, kind = (item.get(field) for field in ("libraryId", "library", "path", "kind"))
        if not all(isinstance(value, str) for value in (identifier, key, path, kind)) or not path:
            raise RequestError(400, invalid_code)
        library = libraries.get(identifier)
        if library is None:
            raise RequestError(403, "access_denied")
        if describe_library(library)["key"] != key:
            raise RequestError(409, "library_changed")
        if identifier not in roots:
            roots[identifier] = library_root(library["directory"], library["share"])
        root = roots[identifier]
        collection_path_parts(path)
        entry = library_path(root, path)
        if entry.is_dir():
            group = "folder"
        elif entry.is_file():
            group = "sequence" if kind == "sequence" else asset_kind(entry.suffix.lower())
        else:
            raise RequestError(404, "not_found")
        selected.append((root, path, group))
    return list(dict.fromkeys(selected))


def archive_item_name(path, group):
    filename = path.rsplit("/", 1)[-1]
    return zip_label(Path(filename).stem if group == "sequence" else filename)


def write_download_archive(output, selected, *, categorized):
    names_by_group = {}
    with zipfile.ZipFile(output, mode="w", compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
        for root, path, group in selected:
            folder = path.rpartition("/")[0]
            name = archive_item_name(path, group)
            if categorized:
                name = unique_zip_name(name, names_by_group.setdefault(group, set()), directory=group in {"folder", "sequence"})
            destination = f"{ZIP_GROUPS[group]}/{name}" if categorized else name
            if group == "folder":
                entries = ((source, destination + source[len(path):], is_directory)
                           for source, is_directory in folder_entries(root, path))
            elif group == "sequence":
                source_prefix = folder + "/" if folder else ""
                entries = ((source_prefix + frame["name"], destination + "/" + frame["name"], False)
                           for frame in sequence_manifest(root, path)["frames"])
            else:
                entries = [(path, destination, False)]
            for source, target, is_directory in entries:
                if is_directory:
                    archive.writestr(target + "/", b"")
                else:
                    archive.write(library_path(root, source), target)


def collection_library(raw, libraries):
    identifier, key = raw.get("libraryId"), raw.get("libraryKey")
    if not all(isinstance(value, str) and value for value in (identifier, key)):
        raise RequestError(400, "invalid_collection_request")
    library = libraries.get(identifier)
    if library is None:
        raise RequestError(403, "access_denied")
    if describe_library(library)["key"] != key:
        raise RequestError(409, "library_changed")
    return library


def collection_path_parts(path):
    parts = relative_parts(path)
    if any(part.startswith(".") or part.casefold() in IGNORED_SHARE_NAMES for part in parts):
        raise RequestError(404, "not_found")
    return parts


def collection_entry(raw, libraries, *, allow_folder, legacy=False):
    if not isinstance(raw, dict) or not isinstance(raw.get("asset"), dict):
        raise RequestError(400, "invalid_collection_request")
    incoming = raw["asset"]
    path = incoming.get("path")
    if not isinstance(path, str) or not path:
        raise RequestError(400, "invalid_collection_request")
    library = collection_library(raw, libraries)
    identifier, key = library["id"], raw["libraryKey"]
    parts = collection_path_parts(path)
    filename = parts[-1]
    if legacy:
        folder = incoming.get("kind") == "folder"
    else:
        root = library_root(library["directory"], library["share"])
        source = library_path(root, path)
        folder = source.is_dir()
        if not folder and not source.is_file():
            raise RequestError(404, "not_found")
    if folder and not allow_folder:
        raise RequestError(400, "folder_cannot_be_favorited")
    asset = asset_row(path, filename, "" if folder else Path(filename).suffix.lower(), folder=folder)
    frame_count = incoming.get("frameCount")
    if not folder and type(frame_count) is int and frame_count >= 3 and next(frame_candidates(filename), None):
        asset["frameCount"] = frame_count
        label = incoming.get("sequenceName")
        if isinstance(label, str) and label.strip():
            asset["sequenceName"] = label.strip()[:180]
    group_id = raw.get("groupId") if legacy and isinstance(raw.get("groupId"), str) else ""
    return {
        "id": json.dumps([identifier, key, path], ensure_ascii=False, separators=(",", ":")),
        "libraryId": identifier, "libraryKey": key, "asset": asset, "groupId": group_id,
    }


def prepare_collection_operation(data, libraries):
    if not isinstance(data, dict) or not isinstance(data.get("action"), str):
        raise RequestError(400, "invalid_collection_request")
    action = data["action"]
    if action in {"favorite_add", "cart_add"}:
        return {**data, "entry": collection_entry(data.get("entry"), libraries, allow_folder=action == "cart_add")}
    if action in {"favorite_add_many", "cart_add_many"}:
        entries = data.get("entries")
        if not isinstance(entries, list) or not entries:
            raise RequestError(400, "invalid_collection_request")
        return {**data, "entries": [
            collection_entry(entry, libraries, allow_folder=action == "cart_add_many") for entry in entries
        ]}
    if action == "sequence_folder_set":
        path, enabled = data.get("path"), data.get("enabled")
        if not isinstance(path, str) or type(enabled) is not bool:
            raise RequestError(400, "invalid_collection_request")
        library = collection_library(data, libraries)
        collection_path_parts(path)
        root = library_root(library["directory"], library["share"])
        if not library_path(root, path).is_dir():
            raise RequestError(404, "not_found")
        if "framePath" in data:
            frame = data["framePath"]
            if not isinstance(frame, str) or not frame or not enabled or frame.rpartition("/")[0] != path:
                raise RequestError(400, "invalid_collection_request")
            collection_path_parts(frame)
            sequence_manifest(root, frame)
        folder_id = json.dumps([library["id"], data["libraryKey"], path], ensure_ascii=False, separators=(",", ":"))
        return {**data, "folderId": folder_id}
    if action != "import":
        return data

    groups = data.get("groups")
    if not isinstance(groups, list) or any(not isinstance(group, dict) for group in groups):
        raise RequestError(400, "invalid_collection_request")
    result = {**data}
    for field in ("favorites", "items"):
        if not isinstance(data.get(field), list):
            raise RequestError(400, "invalid_collection_request")
        entries = []
        for value in data[field]:
            try:
                entries.append(collection_entry(value, libraries, allow_folder=field == "items", legacy=True))
            except RequestError:
                continue
        result[field] = entries
    return result


class Handler(BaseHTTPRequestHandler):
    def log_request(self, code="-", size="-"):
        path = self.path.partition("?")[0]
        self.log_message("%s %s %s", self.command, path, code)

    def reply(self, status, body, content_type, cache="no-store", *, csp=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        if csp:
            self.send_header("Content-Security-Policy", csp)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json_reply(self, status, payload):
        self.reply(status, json.dumps(payload, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def require_user(self):
        user = current_user(self.headers)
        if user is None:
            raise RequestError(401, "login_required")
        return user

    def require_manager(self, user, settings):
        if not can_manage(user, settings):
            raise RequestError(403, "access_denied")

    def read_api(self, path, params):
        user = self.require_user()
        if path == "/api/collections":
            self.json_reply(200, {**load_collections(user["email"]), "canEdit": user["can_edit"]})
            return
        settings = load_settings()
        if path.startswith("/api/settings"):
            self.require_manager(user, settings)
            if path == "/api/settings":
                self.json_reply(200, settings)
                return
            if path == "/api/settings/people":
                self.json_reply(200, settings_people())
                return
            if path == "/api/settings/shares":
                self.json_reply(200, {"items": [share_status(share) for share in SHARE_IDS]})
                return
            if path == "/api/settings/share-directory":
                self.json_reply(200, resolve_share_directory(params.get("address", ""), settings["shareAddresses"]))
                return
            if path == "/api/settings/directory-status":
                status = directory_status(params.get("share"), params.get("folder", ""))
                self.json_reply(200, {"status": status})
                return
            if path == "/api/settings/folders":
                share = params.get("share")
                if share is None:
                    share = settings["share"]
                result = list_assets(share_root(share), params.get("folder", ""), "", "folder", "asc", page_number(params))
                self.json_reply(200, result)
                return
            raise RequestError(404, "not_found")

        navigation, permitted = visible_navigation(user, settings, DIRECTORY_IDS)
        identifier = params.get("libraryId")
        active = selected_library(navigation, identifier)
        if path == "/api/session":
            if params.get("view") == "navigation":
                active = None
            elif permitted and active is None and params.get("view") != "library":
                active = selected_library(navigation, None)
            self.json_reply(200, {
                "canManage": can_manage(user, settings), "canManageAdmins": user["owner"] and user["can_edit"],
                "canView": permitted, "accent": settings["accent"],
                "build": BUILD_ID,
                "account": {"name": user["name"], "email": user["email"], "avatar": user.get("avatar", ""), "build": BUILD_ID},
                "branding": settings["branding"] if permitted else None,
                "homeSlogans": settings["homeSlogans"] if permitted else [],
                "homeRecommendations": settings["homeRecommendations"] if permitted else None,
                "viewer": hashlib.sha256(user["email"].encode()).hexdigest() if permitted else None,
                "library": describe_library(active, settings["shareAddresses"]) if permitted else None,
                "libraries": [describe_library(item, settings["shareAddresses"]) for item in navigation if item["type"] == "library"],
                "navigation": public_navigation(navigation) if permitted else [],
                "fileFormats": describe_formats(KNOWN_EXTENSIONS) if permitted else [],
                "ignoredShareNames": IGNORED_SHARE_NAMES,
            })
            return
        if not permitted:
            raise RequestError(403, "access_denied")
        if path == "/api/recommendations":
            self.json_reply(200, recommendation_board(navigation, settings["homeRecommendations"]))
            return
        if path == "/api/slogan-font":
            identity = params.get("id")
            in_use = any(item["font"] and item["font"]["id"] == identity for item in settings["homeSlogans"])
            in_catalog = can_manage(user, settings) and any(font["id"] == identity for font in settings["homeSloganFonts"])
            if not (in_use or in_catalog):
                raise RequestError(404, "not_found")
            media = load_slogan_font(identity)
            if not media:
                raise RequestError(404, "not_found")
            mime, content = media
            self.reply(200, content, mime, "private, max-age=3600")
            return
        if path == "/api/branding":
            slot = params.get("slot")
            asset = settings["branding"].get(slot) if slot in BRANDING_LIMITS else None
            if not asset or asset["id"] != params.get("id"):
                raise RequestError(404, "not_found")
            if asset.get("kind") == "video":
                if not MEDIA_READS.acquire(blocking=False):
                    raise RequestError(503, "preview_busy")
                try:
                    media = load_branding_media(slot, asset["id"])
                    if not media:
                        raise RequestError(404, "not_found")
                    mime, content = media
                    self.send_media(BytesIO(content), len(content), mime, cache="private, max-age=3600")
                finally:
                    MEDIA_READS.release()
            else:
                media = load_branding_media(slot, asset["id"])
                if not media:
                    raise RequestError(404, "not_found")
                mime, content = media
                self.reply(200, content, mime, "private, max-age=3600")
            return
        if path not in {"/api/assets", "/api/browse", "/api/folders", "/api/search", "/api/preview", "/api/model", "/api/model-thumbnail", "/api/model-resource",
                        "/api/media", "/api/text-preview", "/api/sequence", "/api/folder-cover", "/api/light-preview",
                        "/api/postscript-preview-source"}:
            raise RequestError(404, "not_found")
        if active is None:
            if identifier is not None:
                if selected_library(settings["navigation"], identifier) is not None:
                    raise RequestError(403, "access_denied")
                raise RequestError(409, "library_changed")
            raise RequestError(404, "no_library")
        details = describe_library(active)
        key = params.get("library", library_details(DEFAULT_DIRECTORY)["key"])
        if key != details["key"]:
            raise RequestError(409, "library_changed")
        query = params.get("q", "")[:160].strip()
        format_filter = params.get("format", "all")
        if path == "/api/search":
            scope = params.get("scope")
            if scope not in {"descendants", "library", "all"} or (not query and format_filter == "all"):
                raise RequestError(400, "invalid_search")
            folder = params.get("folder", "") if scope == "descendants" else ""
            relative_parts(folder)
            libraries = [active] if scope != "all" else [
                item for item in navigation if item["type"] == "library"
            ]
            self.json_reply(200, search_libraries(
                libraries, query, format_filter, params.get("sort"), page_number(params), folder=folder,
            ))
            return

        root = library_root(active["directory"], active["share"])
        if path == "/api/model-resource":
            # Resolve both paths through the selected, authorized library, including for search and collections.
            model = library_path(root, params.get("model", ""))
            resource = library_path(root, params.get("path", ""))
            mime = MODEL_RESOURCES.get(resource.suffix.lower())
            if not mime or model.suffix.lower() not in MODEL_EXTENSIONS or not model.is_file() or not resource.is_file():
                raise RequestError(404, "model_resource_unavailable")
            self.send_media_file(resource, mime, wait=5)
            return
        if path == "/api/folders":
            self.json_reply(200, list_folders(root, params.get("folder", ""), params.get("focus", ""), page_number(params)))
            return
        if path == "/api/folder-cover":
            self.json_reply(200, folder_cover(root, params.get("path", ""), inspect_sequence=params.get("sequence") == "1"))
            return
        if path == "/api/light-preview":
            source, profile = light_preview_source(root, params.get("path", ""))
            status, _ = request_preview(source, profile)
            self.json_reply(200, {"status": status, "maxSeconds": PREVIEW_SECONDS})
            return
        if path == "/api/browse":
            self.json_reply(200, browse_assets(
                root, params.get("folder", ""), query, format_filter, params.get("sort"),
                page_number(params), page_number(params, "folderPage"), params.get("includeFolders") != "0",
                params.get("groupSequences") == "1", params.get("focus"),
            ))
            return
        if path in {"/api/preview", "/api/model", "/api/model-thumbnail", "/api/media", "/api/text-preview", "/api/sequence", "/api/postscript-preview-source"}:
            relative = params.get("path", "")
            if path == "/api/model":
                model_path = library_path(root, relative)
                media_type = MODEL_TYPES.get(model_path.suffix.lower())
                if not model_path.is_file() or not media_type:
                    raise RequestError(404, "model_unavailable")
                self.send_media_file(model_path, media_type, wait=5)
            elif path == "/api/model-thumbnail":
                thumbnail = model_thumbnail_path(root, relative)
                if not thumbnail.is_file():
                    self.reply(204, b"", "image/png")
                    return
                self.send_media_file(thumbnail, "image/png", wait=3)
            elif path == "/api/preview":
                size = params.get("size", "thumb")
                if size == "feature":
                    preview, media_type = read_preview(root, relative, "large", minimum_fit=1)
                else:
                    preview, media_type = read_preview(root, relative, size)
                self.reply(200, preview, media_type, csp=SVG_CSP if media_type == "image/svg+xml" else None)
            elif path == "/api/postscript-preview-source":
                source = library_path(root, relative)
                if not source.is_file() or source.suffix.lower() not in EPS_EXTENSIONS | {".ai"}:
                    raise RequestError(404, "preview_unavailable")
                if not PREVIEW_READS.acquire(timeout=3):
                    raise RequestError(503, "preview_busy")
                try:
                    content = postscript_source(source)
                    if content is None:
                        raise RequestError(422, "preview_unavailable")
                    self.reply(200, content, "application/octet-stream")
                finally:
                    PREVIEW_READS.release()
            elif path == "/api/media":
                self.stream_media(root, relative, light=params.get("mode") == "light")
            elif path == "/api/sequence":
                self.json_reply(200, sequence_manifest(root, relative))
            else:
                text_path = library_path(root, relative)
                encoding = params.get("encoding", "auto")
                if text_path.suffix.lower() not in TEXT_EXTENSIONS or not text_path.is_file():
                    raise RequestError(415, "text_unavailable")
                if encoding not in {"auto", "utf-8-sig", "utf-16", "gb18030"}:
                    raise RequestError(400, "invalid_encoding")
                try:
                    content = text_preview(text_path, encoding)
                except ValueError as error:
                    raise RequestError(422, "invalid_encoding") from error
                self.json_reply(200, content)
            return
        result = list_assets(root, params.get("folder", ""), params.get("q", "")[:160],
                             params.get("kind", "all"), params.get("sort"), page_number(params))
        result["viewer"] = hashlib.sha256(user["email"].encode()).hexdigest()
        self.json_reply(200, result)

    def stream_media(self, root, relative, *, light=False):
        if light:
            source, profile = light_preview_source(root, relative)
            path, _ = cached_preview(source, profile)
            if not path.is_file():
                raise RequestError(404, "preview_unavailable")
            self.send_media_file(path, "video/mp4" if profile == "video" else "audio/mp4")
            return

        path = library_path(root, relative)
        extension = path.suffix.lower()
        is_gif = extension == ".gif"
        if not path.is_file():
            raise RequestError(404, "not_found")
        if extension in KINDS["video"]:
            path = preview_sidecar(root, relative, ".mp4") or path
            media_type = VIDEO_TYPES.get(path.suffix.lower())
        else:
            media_type = "image/gif" if is_gif else AUDIO_TYPES.get(extension)
        if not media_type:
            raise RequestError(415, "media_unavailable")
        self.send_media_file(path, media_type, is_gif=is_gif)

    def send_media_file(self, path, media_type, *, is_gif=False, cache="no-store", wait=0):
        if not MEDIA_READS.acquire(timeout=wait):
            raise RequestError(503, "preview_busy")

        try:
            with path.open("rb") as source:
                length = os.fstat(source.fileno()).st_size
                if is_gif and not is_previewable_gif(source, length):
                    raise RequestError(422, "preview_unavailable")
                self.send_media(source, length, media_type, cache=cache)
        finally:
            MEDIA_READS.release()

    def send_media(self, source, length, media_type, *, cache="no-store"):
        requested = self.headers.get("Range") if self.command == "GET" else None
        if requested is not None:
            interval = byte_range(requested, length)
            if interval is None:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{length}")
                self.send_header("Content-Length", "0")
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                return
            start, end = interval
        else:
            start, end = 0, length - 1
        remaining = end - start + 1
        if self.command != "HEAD":
            source.seek(start)
        self.send_response(206 if requested is not None else 200)
        self.send_header("Content-Type", media_type)
        self.send_header("Content-Length", str(remaining))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        if requested is not None:
            self.send_header("Content-Range", f"bytes {start}-{end}/{length}")
        self.end_headers()
        if self.command != "HEAD":
            try:
                while remaining:
                    chunk = source.read(min(128 * 1024, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except OSError:
                # The media response is already in flight.
                self.close_connection = True

    def save_collections(self):
        user = self.require_user()
        if not user["can_edit"]:
            raise RequestError(403, "collection_read_only")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_SETTINGS_BODY:
                raise ValueError("Invalid operation length")
            data = json.loads(self.rfile.read(length))
        except (UnicodeError, ValueError) as error:
            raise RequestError(400, "invalid_collection_request") from error
        if not isinstance(data, dict):
            raise RequestError(400, "invalid_collection_request")
        settings = load_settings()
        navigation, _permitted = visible_navigation(user, settings, DIRECTORY_IDS)
        libraries = {item["id"]: item for item in navigation if item["type"] == "library"}
        available = {identifier: describe_library(item)["key"] for identifier, item in libraries.items()}

        def apply(state):
            operation = prepare_collection_operation(data, libraries)
            apply_operation(state, operation, available)

        result = change_collections(user["email"], data.get("operationId"), apply)
        self.json_reply(200, {**result, "canEdit": True})

    def save_model_thumbnail(self, request):
        user = self.require_user()
        if not user["can_edit"]:
            raise RequestError(403, "access_denied")
        navigation, permitted = visible_navigation(user, load_settings(), DIRECTORY_IDS)
        if not permitted:
            raise RequestError(403, "access_denied")
        params = parse_qs(request.query, keep_blank_values=True, max_num_fields=4)
        if params.get("cacheVersion") != [str(MODEL_CACHE_VERSION)]:
            raise RequestError(409, "stale_thumbnail_version")
        try:
            identifier = params["libraryId"][0]
            library_key = params["library"][0]
            relative = params["path"][0]
        except (KeyError, IndexError) as error:
            raise RequestError(400, "invalid_model_thumbnail") from error
        library = next((item for item in navigation if item["id"] == identifier), None)
        if library is None or library["type"] != "library" or describe_library(library)["key"] != library_key:
            raise RequestError(409, "library_changed")
        root = library_root(library["directory"], library["share"])
        target = model_thumbnail_path(root, relative)
        if self.headers.get_content_type() != "image/png":
            raise RequestError(415, "invalid_model_thumbnail")
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError as error:
            raise RequestError(400, "invalid_model_thumbnail") from error
        if not 0 < length <= MODEL_THUMBNAIL_MAX_BYTES:
            raise RequestError(413, "invalid_model_thumbnail")
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise RequestError(400, "invalid_model_thumbnail")
        try:
            with Image.open(BytesIO(raw)) as image:
                if image.format != "PNG" or not 0 < image.width <= 2048 or not 0 < image.height <= 2048:
                    raise ValueError("invalid model thumbnail")
                image.load()
                if not image.getbbox():
                    raise ValueError("empty snapshot")
        except (OSError, ValueError, SyntaxError, Image.DecompressionBombError,
                Image.DecompressionBombWarning) as error:
            raise RequestError(422, "invalid_model_thumbnail") from error
        MODEL_THUMBNAIL_DIR.mkdir(parents=True, exist_ok=True)
        # Multiple clients can render the same cache miss. Avoid replacing a file
        # another client has just published or is still reading on Windows.
        with _model_write_lock:
            try:
                identical = target.is_file() and target.read_bytes() == raw
                if not identical:
                    temporary = None
                    try:
                        with tempfile.NamedTemporaryFile(dir=MODEL_THUMBNAIL_DIR, suffix=".part", delete=False) as output:
                            temporary = Path(output.name)
                            output.write(raw)
                        for attempt in range(4):
                            try:
                                os.replace(temporary, target)
                                temporary = None
                                break
                            except PermissionError:
                                if attempt == 3:
                                    raise
                                time.sleep(.025 * (attempt + 1))
                    finally:
                        if temporary is not None:
                            temporary.unlink(missing_ok=True)
            except OSError as error:
                raise RequestError(503, "thumbnail_write_unavailable") from error
        trim_model_thumbnails()
        self.json_reply(200, {"ok": True})

    def read_download_form(self, invalid_code):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MAX_SETTINGS_BODY:
                raise ValueError("Invalid download form length")
            return parse_qs(self.rfile.read(length).decode("utf-8"), keep_blank_values=True, max_num_fields=2)
        except (UnicodeError, ValueError) as error:
            raise RequestError(400, invalid_code) from error

    def download_assets(self, *, cart=False):
        user = self.require_user()
        navigation, permitted = visible_navigation(user, load_settings(), DIRECTORY_IDS)
        if not permitted:
            raise RequestError(403, "access_denied")
        invalid_code = "invalid_cart" if cart else "invalid_download"
        fields = self.read_download_form(invalid_code)
        libraries = {item["id"]: item for item in navigation if item["type"] == "library"}
        if not cart:
            try:
                items = json.loads(fields["items"][0])
            except (KeyError, ValueError) as error:
                raise RequestError(400, invalid_code) from error
            self.send_download(items, libraries, invalid_code=invalid_code)
            return

        if "cartId" in fields:
            carts = load_collections(user["email"])["carts"]
            cart = named_item(carts, fields["cartId"][0], "cart_missing")
            available = {identifier: describe_library(library)["key"] for identifier, library in libraries.items()}
            entries = cart["items"]
            if "selectedIds" in fields:
                try:
                    requested = json.loads(fields["selectedIds"][0])
                    if not isinstance(requested, list) or not requested or any(not isinstance(value, str) for value in requested):
                        raise ValueError("Invalid selected items")
                except ValueError as error:
                    raise RequestError(400, "invalid_cart") from error
                selected = set(requested)
                entries = [entry for entry in entries if entry["id"] in selected]
                if len(entries) != len(selected):
                    raise RequestError(409, "cart_items_changed")
                if any(available.get(entry["libraryId"]) != entry["libraryKey"] for entry in entries):
                    raise RequestError(403, "access_denied")
            items = [{
                "libraryId": entry["libraryId"], "library": entry["libraryKey"], "path": entry["asset"]["path"],
                "kind": "sequence" if entry["asset"].get("frameCount") else entry["asset"]["kind"],
            } for entry in entries if available.get(entry["libraryId"]) == entry["libraryKey"]]
        else:
            try:
                items = json.loads(fields["items"][0])
            except (KeyError, ValueError) as error:
                raise RequestError(400, "invalid_cart") from error

        self.send_download(items, libraries, invalid_code=invalid_code, cart=True)

    def send_download(self, items, libraries, *, invalid_code, cart=False):
        if not DOWNLOADS.acquire(blocking=False):
            raise RequestError(503, "download_busy")
        try:
            selected = resolve_download_items(items, libraries, invalid_code)
            root, path, group = selected[0]
            single = len(selected) == 1 and not cart
            if single and group not in {"folder", "sequence"}:
                source_path = library_path(root, path)
                with source_path.open("rb") as source:
                    length = os.fstat(source.fileno()).st_size
                    self.send_attachment(source, length, source_path.name, "application/octet-stream")
                return

            if cart:
                filename = "BOLE ASSETS购物车.zip"
            elif single:
                filename = archive_item_name(path, group) + ".zip"
            else:
                filename = "BOLE ASSETS素材.zip"
            with tempfile.TemporaryFile() as output:
                write_download_archive(output, selected, categorized=not single)
                length = output.tell()
                output.seek(0)
                self.send_attachment(output, length, filename, "application/zip")
        finally:
            DOWNLOADS.release()

    def send_attachment(self, source, length, filename, content_type):
        fallback = re.sub(r"[^a-zA-Z0-9._-]", "_", filename)
        encoded = quote(filename, safe="")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Disposition", f"attachment; filename={fallback}; filename*=UTF-8''{encoded}")
        self.send_header("Content-Length", str(length))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            shutil.copyfileobj(source, self.wfile, 128 * 1024)
        except OSError:
            self.close_connection = True

    def stage_settings_upload(self, request, purpose):
        user = self.require_user()
        self.require_manager(user, load_settings())
        error_prefix = "slogan" if purpose == "font" else "branding"
        invalid_code = settings_uploads.ERROR_CODES[purpose]["invalid"]
        if self.headers.get_content_type() != "application/octet-stream":
            raise RequestError(415, invalid_code)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > settings_uploads.CHUNK_BYTES:
                raise RequestError(413, error_prefix + "_upload_chunk_size")
            params = parse_qs(request.query, max_num_fields=3)
            identifier = params["id"][0]
            total, offset = int(params["size"][0]), int(params["offset"][0])
            if length <= 0:
                raise ValueError("Missing upload body")
        except (KeyError, ValueError) as error:
            raise RequestError(400, invalid_code) from error

        chunk = self.rfile.read(length)
        if len(chunk) != length:
            raise RequestError(400, settings_uploads.ERROR_CODES[purpose]["incomplete"])
        try:
            received = settings_uploads.receive(user["email"], purpose, identifier, total, offset, chunk)
        except OSError as error:
            raise RequestError(503, error_prefix + "_upload_unavailable") from error
        self.json_reply(200, {"received": received})

    def save_settings(self):
        user = self.require_user()
        current = load_settings()
        self.require_manager(user, current)
        if self.headers.get_content_type() != "application/json":
            raise RequestError(415, "invalid_settings")
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > MAX_SETTINGS_BODY + MAX_ENCODED_FONT_UPLOAD_BYTES:
                raise RequestError(413, "settings_upload_size")
            if length <= 0:
                raise ValueError("Invalid body length")
            payload = json.loads(self.rfile.read(length))
        except (UnicodeError, ValueError) as error:
            raise RequestError(400, "invalid_settings") from error
        if not isinstance(payload, dict):
            raise RequestError(400, "invalid_settings")

        revision = payload.get("revision")
        if not isinstance(payload.get("viewers"), list) or type(revision) is not int:
            raise RequestError(400, "invalid_settings")
        if revision != current["revision"]:
            raise RequestError(409, "settings_changed")
        viewers = normalize_email_list(payload["viewers"])
        admins = normalize_email_list(payload.get("admins", current["admins"]))
        if admins != current["admins"] and not user["owner"]:
            raise RequestError(403, "admin_list_locked")
        accent = payload.get("accent", current["accent"])
        if not isinstance(accent, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", accent):
            raise RequestError(400, "invalid_accent")
        previous = current["navigation"]
        if "navigation" in payload:
            submitted = payload["navigation"]
        else:
            # A tab opened before the update can still edit the original single library.
            if len(previous) != 1 or previous[0]["id"] != DEFAULT_LIBRARY_ID or previous[0]["type"] != "library":
                raise RequestError(409, "settings_changed")
            share = payload.get("share", current["share"])
            relative = payload.get("directory", current["directory"])
            if not isinstance(share, str) or not isinstance(relative, str):
                raise RequestError(400, "invalid_settings")
            submitted = [legacy_library(share, relative)]
            if (share, relative) == (current["share"], current["directory"]):
                submitted[0]["label"] = previous[0]["label"]
        navigation, copies = validate_navigation(submitted, previous)
        view_access = normalize_view_access(
            payload.get("viewAccess", current["viewAccess"]), current["viewAccess"], navigation, copies,
        )
        share_addresses = normalize_share_addresses(payload.get("shareAddresses", current["shareAddresses"]))
        home_recommendations = payload.get("homeRecommendations", current["homeRecommendations"])
        if (not isinstance(home_recommendations, dict)
                or home_recommendations.keys() - {"tileSize", "visibleCount"} != MAX_COUNTS.keys()
                or any(type(home_recommendations[key]) is not int or not 0 <= home_recommendations[key] <= limit
                       for key, limit in MAX_COUNTS.items())):
            raise RequestError(400, "invalid_recommendation_counts")
        tile_size = home_recommendations.get("tileSize", current["homeRecommendations"]["tileSize"])
        if tile_size not in TILE_SIZES:
            raise RequestError(400, "invalid_recommendation_size")
        visible_count = home_recommendations.get("visibleCount", current["homeRecommendations"]["visibleCount"])
        if type(visible_count) is not int or not 1 <= visible_count <= MAX_COUNTS["recommended"]:
            raise RequestError(400, "invalid_recommendation_visible_count")
        home_recommendations = {**home_recommendations, "tileSize": tile_size, "visibleCount": visible_count}
        staged_uploads = set()

        def load_staged(purpose, identifier):
            raw = settings_uploads.read(user["email"], purpose, identifier)
            staged_uploads.add((purpose, identifier))
            return raw

        try:
            branding, media = validate_branding(
                payload.get("branding", current["branding"]), current["branding"], payload.get("brandingUploads", {}),
                load_staged=lambda identifier: load_staged("branding", identifier),
            )
        except BrandingError as error:
            raise RequestError(413 if str(error) == "branding_upload_size" else 400, str(error)) from error
        try:
            slogans, catalog, fonts = validate_slogan_settings(
                payload.get("homeSlogans", current["homeSlogans"]), current["homeSloganFonts"], payload.get("homeSloganFonts"),
                payload.get("sloganFontUploads", {}), load_staged=lambda identifier: load_staged("font", identifier),
            )
        except SloganError as error:
            code = str(error)
            raise RequestError(413 if code in {"slogan_font_size", "slogan_font_batch_size"} else 400, code) from error
        saved = store_settings(navigation, viewers, accent.lower(), revision, admins=admins,
                               branding=branding, branding_media=media, view_access=view_access,
                               share_addresses=share_addresses, home_slogans=slogans,
                               slogan_font_catalog=catalog, slogan_fonts=fonts, home_recommendations=home_recommendations)
        if saved is None:
            raise RequestError(409, "settings_changed")
        settings_uploads.discard(user["email"], staged_uploads)
        self.json_reply(200, saved)

    def read_static(self, path):
        if path == "/version.json":
            self.json_reply(200, {"build": BUILD_ID})
            return
        if path == "/":
            self.reply(200, (APP_ROOT / "index.html").read_bytes(), "text/html; charset=utf-8")
            return
        if path in {"/favicon.ico", "/favicon.png"}:
            asset = APP_ROOT / path.lstrip("/")
            content_type = "image/x-icon" if path.endswith(".ico") else "image/png"
            self.reply(200, asset.read_bytes(), content_type, "no-cache")
            return
        if re.fullmatch(r"/assets/[a-zA-Z0-9][a-zA-Z0-9_.-]*", path):
            asset = APP_ROOT / path.lstrip("/")
            content_type = mimetypes.guess_type(asset.name)[0] or "application/octet-stream"
            self.reply(200, asset.read_bytes(), content_type, "public, max-age=31536000, immutable")
            return
        raise RequestError(404, "not_found")

    def do_GET(self):
        try:
            request = urlsplit(self.path)
            path = request_path(request.path)
            if path.startswith("/api/"):
                parsed = parse_qs(request.query, keep_blank_values=True, max_num_fields=12)
                params = {key: values[0] for key, values in parsed.items() if values[0] or key == "format"}
                self.read_api(path, params)
            else:
                self.read_static(path)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except RequestError as error:
            self.json_reply(error.status, {"error": error.code})
        except FileNotFoundError:
            self.json_reply(404, {"error": "not_found"})
        except (ValueError, RuntimeError):
            self.json_reply(400, {"error": "invalid_path"})
        except sqlite3.Error:
            self.json_reply(503, {"error": "settings_unavailable"})
        except OSError:
            self.json_reply(503, {"error": "share_unavailable"})

    def do_POST(self):
        try:
            request = urlsplit(self.path)
            path = request_path(request.path)
            if path == "/api/collections":
                self.save_collections()
            elif path == "/api/model-thumbnail":
                self.save_model_thumbnail(request)
            elif path in {"/api/asset-download", "/api/cart-download"}:
                self.download_assets(cart=path == "/api/cart-download")
            elif path == "/api/settings/slogan-font-upload":
                self.stage_settings_upload(request, "font")
            elif path == "/api/settings/branding-upload":
                self.stage_settings_upload(request, "branding")
            else:
                raise RequestError(404, "not_found")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (RequestError, CollectionError, settings_uploads.UploadError) as error:
            self.json_reply(error.status, {"error": error.code})
        except FileNotFoundError:
            self.json_reply(404, {"error": "not_found"})
        except sqlite3.Error:
            self.json_reply(503, {"error": "collections_unavailable"})
        except (OSError, RuntimeError, zipfile.LargeZipFile):
            self.json_reply(503, {"error": "download_unavailable"})

    def do_PUT(self):
        try:
            if request_path(urlsplit(self.path).path) != "/api/settings":
                raise RequestError(404, "not_found")
            self.save_settings()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (RequestError, settings_uploads.UploadError) as error:
            self.json_reply(error.status, {"error": error.code})
        except (ValueError, RuntimeError):
            self.json_reply(400, {"error": "invalid_path"})
        except (OSError, sqlite3.Error):
            self.json_reply(503, {"error": "settings_unavailable"})

    def do_HEAD(self):
        self.do_GET()


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8000"))), Handler).serve_forever()
