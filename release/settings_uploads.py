from dataclasses import dataclass
from os import SEEK_END
from re import fullmatch
from tempfile import TemporaryFile
from threading import Lock
from time import monotonic
from typing import BinaryIO

from header_branding import BRANDING_LIMITS
from home_slogans import MAX_FONT_BYTES, MAX_FONT_UPLOAD_BYTES, MAX_SLOGAN_FONTS


CHUNK_BYTES = 512 * 1024
UPLOAD_TTL = 10 * 60
MAX_PENDING_BYTES = 128 * 1024 * 1024
MAX_PENDING_UPLOADS = 128
MAX_USER_BYTES = 2 * (MAX_FONT_UPLOAD_BYTES + sum(BRANDING_LIMITS.values()))
MAX_USER_UPLOADS = 2 * (MAX_SLOGAN_FONTS + len(BRANDING_LIMITS))
FILE_LIMITS = {"font": MAX_FONT_BYTES, "branding": max(BRANDING_LIMITS.values())}
ERROR_CODES = {
    "font": {
        "invalid": "invalid_slogan_upload", "size": "slogan_font_size",
        "busy": "slogan_upload_busy", "incomplete": "slogan_upload_incomplete",
    },
    "branding": {
        "invalid": "invalid_branding_upload", "size": "branding_upload_size",
        "busy": "branding_upload_busy", "incomplete": "branding_upload_incomplete",
    },
}
_uploads = {}
_lock = Lock()


class UploadError(Exception):
    def __init__(self, purpose, reason):
        self.status = {"invalid": 400, "size": 413, "busy": 503, "incomplete": 409}[reason]
        self.code = ERROR_CODES[purpose][reason]
        super().__init__(self.code)


@dataclass
class Upload:
    file: BinaryIO
    total: int
    touched: float


def upload_key(owner, purpose, identifier):
    if not isinstance(identifier, str) or not fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", identifier):
        raise UploadError(purpose, "invalid")
    return owner, purpose, identifier


def expire(now):
    for key in [key for key, upload in _uploads.items() if now - upload.touched > UPLOAD_TTL]:
        _uploads.pop(key).file.close()


def receive(owner, purpose, identifier, total, offset, chunk):
    key = upload_key(owner, purpose, identifier)
    if not 0 < total <= FILE_LIMITS[purpose]:
        raise UploadError(purpose, "size")
    if not 0 < len(chunk) <= CHUNK_BYTES or not 0 <= offset <= total - len(chunk):
        raise UploadError(purpose, "invalid")

    now = monotonic()
    with _lock:
        expire(now)
        if offset == 0:
            pending = [upload for existing, upload in _uploads.items() if existing != key]
            owned = [upload for existing, upload in _uploads.items() if existing[0] == owner and existing != key]
            if (len(pending) >= MAX_PENDING_UPLOADS or len(owned) >= MAX_USER_UPLOADS
                    or total + sum(upload.total for upload in pending) > MAX_PENDING_BYTES
                    or total + sum(upload.total for upload in owned) > MAX_USER_BYTES):
                raise UploadError(purpose, "busy")
            previous = _uploads.pop(key, None)
            if previous:
                previous.file.close()
            _uploads[key] = Upload(TemporaryFile(), total, now)

        upload = _uploads.get(key)
        if not upload or upload.total != total or upload.file.seek(0, SEEK_END) != offset:
            raise UploadError(purpose, "incomplete")
        upload.file.write(chunk)
        upload.touched = now
        return offset + len(chunk)


def read(owner, purpose, identifier):
    key = upload_key(owner, purpose, identifier)
    now = monotonic()
    with _lock:
        expire(now)
        upload = _uploads.get(key)
        if not upload or upload.file.seek(0, SEEK_END) != upload.total:
            raise UploadError(purpose, "incomplete")
        upload.touched = now
        upload.file.seek(0)
        return upload.file.read()


def discard(owner, uploads):
    with _lock:
        for purpose, identifier in uploads:
            upload = _uploads.pop((owner, purpose, identifier), None)
            if upload:
                upload.file.close()
