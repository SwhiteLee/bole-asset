import hashlib
import os
import subprocess
import tempfile
import time
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor, TimeoutError
from threading import Lock

from media_preview import ffmpeg_executable, ffmpeg_input_args
from settings_store import DATA_DIR


CACHE_DIR = DATA_DIR / "media-previews"
PREVIEW_SECONDS = 12
CACHE_BYTES = 512 * 1024 * 1024
CACHE_AGE = 7 * 24 * 3600
MAX_OUTPUT_BYTES = 6 * 1024 * 1024
INPUT_FORMATS = {
    ".mp4": "mov", ".m4v": "mov", ".mov": "mov", ".m4a": "mov",
    ".webm": "matroska", ".mkv": "matroska", ".avi": "avi",
    ".mp3": "mp3", ".wav": "wav", ".ogg": "ogg", ".oga": "ogg",
    ".opus": "ogg", ".aac": "aac", ".flac": "flac",
}
OUTPUT_FORMATS = {"poster": ".jpg", "video": ".mp4", "audio": ".m4a"}
POSTER_POOL = ThreadPoolExecutor(max_workers=1, thread_name_prefix="video-poster")
CLIP_POOL = ThreadPoolExecutor(max_workers=1, thread_name_prefix="media-preview")
QUEUE_LIMITS = {"poster": 4, "clip": 8}
_lock = Lock()
_cleanup_lock = Lock()
_jobs = {}
_failures = OrderedDict()
_last_cleanup = 0


def source_version(path):
    info = path.stat()
    return info.st_size, info.st_mtime_ns, info.st_ctime_ns


def cached_preview(path, profile):
    version = source_version(path)
    digest = hashlib.sha256(os.fsencode(str(path)) + repr((version, profile, 1)).encode()).hexdigest()
    return CACHE_DIR / (digest + OUTPUT_FORMATS[profile]), version


def trim_cache():
    global _last_cleanup
    with _cleanup_lock:
        now = time.time()
        if now - _last_cleanup < 300:
            return
        entries = []
        for path in CACHE_DIR.iterdir():
            if path.suffix not in OUTPUT_FORMATS.values() and path.suffix != ".part":
                continue
            try:
                info = path.stat()
                if now - info.st_mtime > (3600 if path.suffix == ".part" else CACHE_AGE):
                    path.unlink()
                elif path.suffix != ".part":
                    entries.append((info.st_mtime, info.st_size, path))
            except OSError:
                continue
        total = sum(size for _timestamp, size, _path in entries)
        for _timestamp, size, path in sorted(entries):
            if total <= CACHE_BYTES:
                break
            try:
                path.unlink()
                total -= size
            except OSError:
                continue
        _last_cleanup = now


def ffmpeg_args(source, profile):
    demuxer = INPUT_FORMATS[source.suffix.lower()]
    options = ffmpeg_input_args(source, demuxer) + ["-map_metadata", "-1", "-map_chapters", "-1", "-sn", "-dn"]
    if profile == "poster":
        return options + [
            "-map", "0:V:0", "-an", "-vf",
            "scale='min(480,iw)':'min(480,ih)':force_original_aspect_ratio=decrease,setsar=1",
            "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "4", "-threads", "1",
            "-update", "1", "-f", "image2",
        ]
    options += ["-t", str(PREVIEW_SECONDS), "-fs", str(MAX_OUTPUT_BYTES)]
    if profile == "video":
        options += [
            "-map", "0:V:0", "-map", "0:a:0?", "-vf",
            "scale='min(480,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:"
            "force_divisible_by=2,setsar=1,fps=15",
            "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p",
            "-crf", "27", "-maxrate", "750k", "-bufsize", "1500k",
        ]
    else:
        options += ["-map", "0:a:0", "-vn"]
    return options + [
        "-c:a", "aac", "-ac", "2", "-ar", "32000", "-b:a", "64k", "-threads", "1",
        "-movflags", "+faststart", "-f", "mp4",
    ]


def generate(source, version, profile, target, executable):
    temp = None
    try:
        if source.resolve(strict=True) != source or source_version(source) != version:
            return False
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        trim_cache()
        with tempfile.NamedTemporaryFile(dir=CACHE_DIR, suffix=".part", delete=False) as handle:
            temp = CACHE_DIR / os.path.basename(handle.name)
        completed = subprocess.run(
            [executable, *ffmpeg_args(source, profile), str(temp.resolve())],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            timeout=12 if profile == "poster" else 25,
        )
        if (completed.returncode or not 0 < temp.stat().st_size <= MAX_OUTPUT_BYTES
                or source_version(source) != version):
            return False
        temp.replace(target)
        return True
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired):
        return False
    finally:
        if temp is not None:
            try:
                temp.unlink(missing_ok=True)
            except OSError:
                pass


def request_preview(source, profile, wait=0):
    target, version = cached_preview(source, profile)
    if target.is_file():
        return "ready", target
    executable = ffmpeg_executable()
    if not executable:
        return "unavailable", None

    bucket = "poster" if profile == "poster" else "clip"
    with _lock:
        if target.is_file():
            return "ready", target
        current = _jobs.get(target)
        if current:
            future = current[1]
        elif _failures.get(target, 0) > time.monotonic():
            return "unavailable", None
        else:
            if sum(job[0] == bucket for job in _jobs.values()) >= QUEUE_LIMITS[bucket]:
                return "busy", None
            pool = POSTER_POOL if bucket == "poster" else CLIP_POOL
            future = pool.submit(generate, source, version, profile, target, executable)
            _jobs[target] = (bucket, future)

    # A completed Future can invoke the callback immediately. Register outside the lock.
    if not current:
        def finished(result):
            with _lock:
                if not result.result():
                    _failures[target] = time.monotonic() + 60
                    _failures.move_to_end(target)
                    if len(_failures) > 256:
                        _failures.popitem(last=False)
                _jobs.pop(target, None)

        future.add_done_callback(finished)
    if wait:
        try:
            if future.result(timeout=wait):
                return "ready", target
            return "unavailable", None
        except TimeoutError:
            pass
    return "queued", None
