import math
import os
import re
import struct
import subprocess
import sys
import xml.etree.ElementTree as ET
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from PIL import Image


VECTOR_EXTENSIONS = {".svg", ".ai", ".eps", ".epsf", ".epsi", ".pdf"}
EPS_EXTENSIONS = {".eps", ".epsf", ".epsi"}
SVG_CSP = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"
MAX_SVG_BYTES = 8 * 1024 * 1024
MAX_PS_BYTES = 24 * 1024 * 1024
MAX_EMBEDDED_BYTES = 8 * 1024 * 1024
EPS_MAGIC = b"\xc5\xd0\xd3\xc6"
EPS_PREVIEW = re.compile(rb"^%%BeginPreview:[ \t]+(\d{1,5})[ \t]+(\d{1,5})[ \t]+([18])[ \t]+(\d{1,6})[ \t]*\r?$", re.M)


def svg_image(path):
    with path.open("rb") as source:
        content = source.read(MAX_SVG_BYTES + 1)
    if len(content) <= MAX_SVG_BYTES:
        try:
            root = ET.fromstring(content)
        except (ET.ParseError, LookupError):
            return None
        if root.tag == "{http://www.w3.org/2000/svg}svg":
            return content
    return None


def eps_bitmap(path, length):
    with path.open("rb") as source:
        header = source.read(30)
        if header.startswith(EPS_MAGIC) and len(header) == 30:
            offset, size = struct.unpack_from("<II", header, 20)
            if 30 <= offset and 8 <= size <= MAX_EMBEDDED_BYTES and offset + size <= length:
                source.seek(offset)
                data = source.read(size)
                if data[:4] in {b"II*\x00", b"MM\x00*"}:
                    return data
            return None
        if not header.startswith(b"%!PS-Adobe-"):
            return None
        source.seek(0)
        block = source.read(MAX_EMBEDDED_BYTES)
    match = EPS_PREVIEW.search(block)
    if not match:
        return None
    width, height, depth, lines = map(int, match.groups())
    if width * height == 0 or width * height > 4_000_000 or lines == 0:
        return None
    preview, end, _rest = block[match.end():].lstrip(b"\r\n").partition(b"%%EndPreview")
    rows = preview.splitlines()
    if not end or len(rows) != lines or any(not row.startswith(b"%") for row in rows):
        return None
    data = bytes.fromhex(b"".join(row[1:] for row in rows).decode("ascii"))
    if len(data) != ((width * depth + 7) // 8) * height:
        return None
    mode = "1" if depth == 1 else "L"
    with Image.frombytes(mode, (width, height), data, "raw", mode + ";I") as image:
        output = BytesIO()
        image.save(output, format="PNG")
        return output.getvalue()


def postscript_source(path):
    with path.open("rb") as source:
        header = source.read(30)
        if header.startswith(EPS_MAGIC) and len(header) == 30:
            offset, length = struct.unpack_from("<II", header, 4)
            if offset < 30 or not 0 < length <= MAX_PS_BYTES or offset + length > os.fstat(source.fileno()).st_size:
                return None
            source.seek(offset)
            content = source.read(length)
        else:
            if os.fstat(source.fileno()).st_size > MAX_PS_BYTES:
                return None
            source.seek(0)
            content = source.read(MAX_PS_BYTES + 1)
        if len(content) <= MAX_PS_BYTES and content.startswith(b"%!PS-Adobe-"):
            return content
    return None


@lru_cache(maxsize=12)
def pdf_bitmap(path, version, max_side):
    try:
        result = subprocess.run(
            [sys.executable, "-B", __file__, str(path), str(max_side)], stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=7,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    data = result.stdout
    if result.returncode == 0 and data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) <= 16 * 1024 * 1024:
        return data
    return None


def document_bitmap(path, extension, info, max_side):
    with path.open("rb") as source:
        header = source.read(1024)
    if extension in {".ai", ".pdf"} and b"%PDF-" in header:
        version = (info.st_size, info.st_mtime_ns, info.st_ctime_ns)
        return pdf_bitmap(path, version, max_side)
    if extension in EPS_EXTENSIONS or extension == ".ai":
        return eps_bitmap(path, info.st_size)
    return None


def render_pdf(path, max_side):
    if sys.platform.startswith("linux"):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (768 * 1024 * 1024,) * 2)
    import pypdfium2 as pdfium

    with pdfium.PdfDocument(path) as document:
        if not len(document):
            return
        page = document[0]
        try:
            if path.suffix.lower() == ".ai":
                text = page.get_textpage()
                try:
                    opening = " ".join(text.get_text_range(0, min(512, text.count_chars())).lower().replace("®", "").split())
                finally:
                    text.close()
                if re.search(r"illustrator file that was saved without (?:the )?pdf content", opening):
                    return
            width, height = page.get_size()
            if not all(math.isfinite(side) and 0 < side <= 1_000_000 for side in (width, height)):
                return
            bitmap = page.render(scale=max_side / max(width, height), fill_color=(0, 0, 0, 0))
            try:
                bitmap.to_pil().save(sys.stdout.buffer, format="PNG")
            finally:
                bitmap.close()
        finally:
            page.close()


if __name__ == "__main__":
    render_pdf(Path(sys.argv[1]), int(sys.argv[2]))
