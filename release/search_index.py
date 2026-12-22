import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass
from itertools import islice
from threading import Lock
from uuid import uuid4

from settings_store import DATA_DIR


DATABASE = DATA_DIR / "asset-search.sqlite3"
REFRESH_SECONDS = 600
RETRY_SECONDS = 45
BATCH_SIZE = 200
_guard = Lock()
_jobs = {}
_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="asset-search")
_initialized = False


@dataclass
class IndexJob:
    generation: str
    indexed_files: int = 0


def connection():
    global _initialized
    with _guard:
        if not _initialized:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            with closing(sqlite3.connect(DATABASE)) as db:
                db.execute("PRAGMA journal_mode=WAL")
                db.executescript("""
                    CREATE TABLE IF NOT EXISTS snapshots (
                        catalog TEXT PRIMARY KEY,
                        generation TEXT,
                        status TEXT NOT NULL,
                        checked REAL NOT NULL
                    );
                    CREATE TABLE IF NOT EXISTS entries (
                        catalog TEXT NOT NULL,
                        generation TEXT NOT NULL,
                        path TEXT NOT NULL,
                        name TEXT NOT NULL,
                        folded TEXT NOT NULL,
                        extension TEXT NOT NULL,
                        PRIMARY KEY (catalog, generation, path)
                    );
                """)
            _initialized = True
    return sqlite3.connect(DATABASE)


def save_snapshot(db, key, generation, status):
    with db:
        db.execute("""
            INSERT INTO snapshots (catalog, generation, status, checked) VALUES (?, ?, ?, ?)
            ON CONFLICT(catalog) DO UPDATE SET generation=excluded.generation,
                status=excluded.status, checked=excluded.checked
        """, (key, generation, status, time.time()))
        if generation is None:
            db.execute("DELETE FROM entries WHERE catalog = ?", (key,))
        else:
            db.execute("DELETE FROM entries WHERE catalog = ? AND generation != ?", (key, generation))


def build_snapshot(key, job, walk):
    generation = job.generation
    try:
        with closing(connection()) as db:
            row = db.execute("SELECT generation FROM snapshots WHERE catalog = ?", (key,)).fetchone()
            with db:
                db.execute("DELETE FROM entries WHERE catalog = ? AND generation != ?",
                           (key, row[0] if row and row[0] else ""))
            status = "ready"
            entries = iter(walk())
            try:
                while batch := list(islice(entries, BATCH_SIZE)):
                    if any(item is None for item in batch):
                        status = "partial"
                    rows = [(key, generation, path, name, name.casefold(), extension)
                            for path, name, extension in (item for item in batch if item is not None)]
                    with db:
                        db.executemany("INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?)", rows)
                    with _guard:
                        job.indexed_files += len(rows)
            except (OSError, RuntimeError, ValueError):
                save_snapshot(db, key, None, "unavailable")
            else:
                save_snapshot(db, key, generation, status)
    finally:
        with _guard:
            _jobs.pop(key, None)


def job_progress(key, walk, should_refresh):
    with _guard:
        job = _jobs.get(key)
        if job is None and should_refresh:
            job = IndexJob(uuid4().hex)
            _jobs[key] = job
            _workers.submit(build_snapshot, key, job, walk)
        return (job.generation, job.indexed_files) if job else (None, 0)


def search(sources, keywords, extensions, exclude_extensions, sort, page, page_size, *, ignored_names=(), folder=""):
    active = []
    indexing = incomplete = indexed_files = 0
    with closing(connection()) as db:
        # Use one snapshot across status, rows and counts while workers publish updates.
        db.execute("BEGIN")
        for key, walk in sources.items():
            record = db.execute(
                "SELECT generation, status, checked FROM snapshots WHERE catalog = ?", (key,)
            ).fetchone()
            expiry = RETRY_SECONDS if record and record[1] != "ready" else REFRESH_SECONDS
            building, file_count = job_progress(key, walk, record is None or time.time() - record[2] >= expiry)
            indexing += bool(building)
            indexed_files += file_count
            incomplete += bool(record and record[1] != "ready")
            if record and record[0]:
                active.append((key, record[0]))
            elif building:
                active.append((key, building))

        if not active:
            return [], [], 0, indexing, incomplete, indexed_files
        values = ", ".join("(?, ?)" for _ in active)
        clauses = " AND ".join("instr(e.folded, ?) > 0" for _ in keywords) or "1"
        base = f"""
            WITH active(catalog, generation) AS (VALUES {values})
            SELECT {{columns}} FROM entries e JOIN active a
                ON e.catalog = a.catalog AND e.generation = a.generation
            WHERE {clauses}
        """
        parameters = [value for pair in active for value in pair] + list(keywords)
        if folder:
            # The upper bound is the next character after the slash in the path prefix.
            base += " AND e.path >= ? AND e.path < ?"
            parameters.extend((folder + "/", folder + "0"))
        # Apply current visibility rules to cached snapshots before counting or paging.
        for name in ignored_names:
            base += " AND instr('/' || lower(e.path) || '/', ?) = 0"
            parameters.append(f"/{name}/")
        formats = [row[0] for row in db.execute(
            base.format(columns="DISTINCT e.extension") + " ORDER BY e.extension", parameters)]
        if extensions:
            operator = "NOT IN" if exclude_extensions else "IN"
            base += f" AND e.extension {operator} ({', '.join('?' for _ in extensions)})"
            parameters.extend(extensions)
        total = db.execute(base.format(columns="COUNT(*)"), parameters).fetchone()[0]
        direction = "DESC" if sort == "desc" else "ASC"
        rows = db.execute(base.format(columns="e.catalog, e.path, e.name, e.extension") +
                          f" ORDER BY e.folded {direction}, e.catalog, e.path LIMIT ? OFFSET ?",
                          [*parameters, page_size, (page - 1) * page_size]).fetchall()
    return rows, formats, total, indexing, incomplete, indexed_files
