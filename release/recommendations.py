from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from logging import getLogger
from random import shuffle
from threading import Lock
from time import monotonic


REFRESH_SECONDS = 300
EMPTY_RETRY_SECONDS = 45
MAX_QUEUE = 16
MAX_CATALOGS = 128
DEFAULT_SETTINGS = {"featured": 6, "recommended": 24, "visibleCount": 8, "tileSize": "medium"}
MAX_COUNTS = {"featured": 12, "recommended": 48}
TILE_SIZES = ("small", "medium", "large")
_workers = ThreadPoolExecutor(max_workers=2, thread_name_prefix="asset-recommendations")
_lock = Lock()
_jobs = {}
_catalogs = OrderedDict()
_logger = getLogger(__name__)


def collect_sample(load, partial):
    for item in load():
        with _lock:
            partial.append(item)
    return tuple(partial)


def recommendations(sources):
    now = monotonic()
    groups = {}
    pending = False
    with _lock:
        for key, (job, partial) in list(_jobs.items()):
            if job.done():
                del _jobs[key]
                try:
                    items = job.result()
                except Exception:
                    _logger.exception("Could not finish sampling recommendations")
                    items = _catalogs.get(key, (0, ()))[1] or tuple(partial)
                _catalogs[key] = (now, items)
                _catalogs.move_to_end(key)
        while len(_catalogs) > MAX_CATALOGS:
            _catalogs.popitem(last=False)

        for key, load in sources.items():
            checked, items = _catalogs.get(key, (0, ()))
            if key in _catalogs:
                _catalogs.move_to_end(key)
            interval = REFRESH_SECONDS if items else EMPTY_RETRY_SECONDS
            if key not in _catalogs or now - checked >= interval:
                if key not in _jobs and len(_jobs) < MAX_QUEUE:
                    partial = []
                    _jobs[key] = (_workers.submit(collect_sample, load, partial), partial)
                pending = True
            if not items and key in _jobs:
                items = tuple(_jobs[key][1])
            if items:
                groups[key] = items
    return groups, pending


def mix(groups, limit, *, priority=None):
    groups = [list(items) for items in groups if items]
    shuffle(groups)
    for items in groups:
        shuffle(items)
        if priority is not None:
            items.sort(key=priority)
    result = []
    while groups and len(result) < limit:
        for items in groups:
            result.append(items.pop())
            if len(result) == limit:
                break
        groups = [items for items in groups if items]
    return result
