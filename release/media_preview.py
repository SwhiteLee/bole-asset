import codecs
import re
import shutil
import struct
from functools import lru_cache
from pathlib import Path


TEXT_EXTENSIONS = {".txt", ".md", ".csv", ".tsv", ".json", ".srt", ".vtt", ".ass", ".log"}
# Send the authorized source with its actual MIME type. Let the browser try
# native playback before the viewer falls back to the short FFmpeg transcode.
VIDEO_TYPES = {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
    ".mov": "video/quicktime", ".avi": "video/x-msvideo", ".mkv": "video/x-matroska",
}
AUDIO_TYPES = {
    ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg",
    ".opus": "audio/ogg", ".m4a": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac",
}
MAX_ANIMATED_GIF_BYTES = 16 * 1024 * 1024
MAX_ANIMATED_GIF_PIXELS = 8_000_000
SEQUENCE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".tga", ".bmp", ".avif"}
SEQUENCE_ALIASES = {".jpeg": ".jpg", ".tiff": ".tif"}
FRAME_NUMBER = re.compile(r"[0-9]+")
DATE_NUMBER = re.compile(r"(?:19|20)[0-9]{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12][0-9]|3[01])")
FRAME_TAG = re.compile(r"(?:^|[_.\s-])(?:frame|frm|f)[_.\s-]*$|帧[_.\s-]*$", re.I)
VERSION_TAG = re.compile(r"(?:^|[_.\s-])(?:v|ver|version|rev)[_.\s-]*$|版本[_.\s-]*$", re.I)
PSD_EXTENSIONS = {".psd", ".psb"}
MAX_TEXT_BYTES = 256 * 1024
MAX_TEXT_LINES = 2000
MAX_PSD_THUMBNAIL = 4 * 1024 * 1024


@lru_cache(maxsize=1)
def ffmpeg_executable():
    if executable := shutil.which("ffmpeg"):
        return executable
    try:
        from imageio_ffmpeg import get_ffmpeg_exe

        return get_ffmpeg_exe()
    except (ImportError, RuntimeError, OSError):
        return None



def ffmpeg_input_args(source, demuxer, *, decoder_options=()):
    options = [
        "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-max_alloc", "134217728",
        "-filter_threads", "1", "-threads", "1", "-protocol_whitelist", "file",
        "-probesize", "4000000", "-analyzeduration", "3000000", "-f", demuxer,
    ]
    if demuxer == "mov":
        options += ["-enable_drefs", "0", "-use_absolute_path", "0"]
    return [*options, *decoder_options, "-i", str(source)]


def frame_candidates(name):
    stem, _, suffix = name.rpartition(".")
    extension = "." + suffix.lower()
    if extension not in SEQUENCE_EXTENSIONS:
        return
    extension = SEQUENCE_ALIASES.get(extension, extension)
    for match in FRAME_NUMBER.finditer(stem):
        digits = match.group()
        prefix, suffix = stem[:match.start()], stem[match.end():]
        if len(digits) > 8 or VERSION_TAG.search(prefix):
            continue
        explicit = bool(FRAME_TAG.search(prefix))
        if not explicit and DATE_NUMBER.fullmatch(digits):
            continue
        padded = len(digits) > 1 and digits.startswith("0")
        # Prefer explicit frame markers when a name has both a shot and a frame number.
        priority = 3 if explicit else 2 if padded else 1 if not prefix or not suffix else 0
        parts = (prefix.strip(" ._-()[]（）【】"), suffix.strip(" ._-()[]（）【】"))
        label = " ".join(filter(None, parts)) or "序列帧"
        key = prefix.casefold(), suffix.casefold(), extension
        yield key, (int(digits), name, len(digits)), priority, label


def is_sequence(frames):
    numbers = [number for number, _name, _width in frames]
    if len(numbers) < 3 or len(set(numbers)) != len(numbers):
        return False
    if numbers[-1] - numbers[0] + 1 <= len(numbers) * 2:
        return True
    steps = [after - before for before, after in zip(numbers, numbers[1:])]
    step = min(steps)
    return step <= 12 and all(gap == step for gap in steps)


def sequence_runs(frames):
    if is_sequence(frames):
        yield frames
        return
    start = 0
    for index, (before, after) in enumerate(zip(frames, frames[1:]), 1):
        if after[0] - before[0] > 12:
            run = frames[start:index]
            if is_sequence(run):
                yield run
            start = index
    run = frames[start:]
    if start and is_sequence(run):
        yield run


def sequence_groups(names):
    candidates = {}
    for name in names:
        for key, frame, priority, label in frame_candidates(name):
            candidates.setdefault(key, []).append((frame, priority, label))

    ranked = []
    for group in candidates.values():
        if len(group) < 3:
            continue
        frames = sorted(frame for frame, _priority, _label in group)
        priority = max(value for _frame, value, _label in group)
        label = min(group, key=lambda item: item[0])[2]
        width_groups = {}
        if len({frame[0] for frame in frames}) != len(frames):
            # Exports can share a name template while using different zero-padding widths.
            for frame in frames:
                width_groups.setdefault(frame[2], []).append(frame)
        for same_width in width_groups.values() if width_groups else [frames]:
            for sequence in sequence_runs(same_width):
                ranked.append((priority, len(sequence), label, sequence))

    claimed = set()
    ranked.sort(key=lambda item: (-item[0], -item[1], item[2], item[3][0]))
    for _priority, _count, label, frames in ranked:
        available = [frame for frame in frames if frame[1] not in claimed]
        if is_sequence(available):
            claimed.update(name for _number, name, _width in available)
            yield label, [(number, name) for number, name, _width in available]


def group_sequence_rows(rows, focus=None):
    by_name = {row["name"]: row for row in rows}
    hidden = set()
    for label, frames in sequence_groups(by_name):
        first = frames[0][1]
        by_name[first].update(sequenceName=label, frameCount=len(frames))
        members = {name for _number, name in frames[1:]}
        hidden.update(members)
        if focus in members:
            focus = first
    return [row for row in rows if row["name"] not in hidden], focus


def text_preview(path, requested):
    with path.open("rb") as source:
        data = source.read(MAX_TEXT_BYTES + 1)
    truncated = len(data) > MAX_TEXT_BYTES
    data = data[:MAX_TEXT_BYTES]
    encodings = [requested]
    if requested == "auto":
        if data.startswith((codecs.BOM_UTF32_LE, codecs.BOM_UTF32_BE)):
            encodings = ["utf-32"]
        elif data.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            encodings = ["utf-16"]
        else:
            encodings = ["utf-8-sig", "gb18030"]
    for encoding in encodings:
        try:
            text = codecs.getincrementaldecoder(encoding)().decode(data, final=not truncated)
            if "\x00" not in text:
                break
        except UnicodeError:
            continue
    else:
        raise ValueError("Unsupported text encoding")
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n", MAX_TEXT_LINES)
    return {
        "text": "\n".join(lines[:MAX_TEXT_LINES]),
        "encoding": encoding.removesuffix("-sig"),
        "truncated": truncated or len(lines) > MAX_TEXT_LINES,
    }


def is_previewable_gif(source, length):
    if not 10 <= length <= MAX_ANIMATED_GIF_BYTES:
        return False
    header = source.read(10)
    if header[:6] not in {b"GIF87a", b"GIF89a"} or len(header) != 10:
        return False
    width, height = struct.unpack("<HH", header[6:])
    return 0 < width * height <= MAX_ANIMATED_GIF_PIXELS


def byte_range(header, length):
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header.strip())
    if not match or not length:
        return None
    first, last = match.groups()
    if not first:
        if not last or int(last) == 0:
            return None
        return max(0, length - int(last)), length - 1
    start = int(first)
    end = min(int(last), length - 1) if last else length - 1
    return (start, end) if start <= end else None


def psd_thumbnail(path, file_size):
    # Image resource 1036 contains a 28-byte header followed by an RGB JPEG.
    with path.open("rb") as source:
        header = source.read(26)
        if len(header) != 26 or header[:6] not in {b"8BPS\x00\x01", b"8BPS\x00\x02"}:
            return None
        color_length = source.read(4)
        if len(color_length) != 4:
            return None
        color_bytes = int.from_bytes(color_length, "big")
        if source.tell() + color_bytes + 4 > file_size:
            return None
        source.seek(color_bytes, 1)
        resource_length = source.read(4)
        if len(resource_length) != 4:
            return None
        end = source.tell() + int.from_bytes(resource_length, "big")
        if end > file_size:
            return None

        for _ in range(512):
            if source.tell() + 12 > end:
                return None
            signature, identifier, name_length = struct.unpack(">4sHB", source.read(7))
            if signature != b"8BIM":
                return None
            source.seek(name_length + (1 + name_length) % 2, 1)
            raw_size = source.read(4)
            if len(raw_size) != 4:
                return None
            size = int.from_bytes(raw_size, "big")
            next_resource = source.tell() + size + size % 2
            if next_resource > end:
                return None
            if identifier == 1036 and 28 < size <= MAX_PSD_THUMBNAIL:
                thumbnail = source.read(size)
                encoded_size = int.from_bytes(thumbnail[20:24], "big")
                if thumbnail[:4] == b"\x00\x00\x00\x01" and 0 < encoded_size <= len(thumbnail) - 28:
                    return thumbnail[28:28 + encoded_size]
            source.seek(next_resource)
    return None
