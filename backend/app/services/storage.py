"""File storage: Vercel Blob (private store) when BLOB_READ_WRITE_TOKEN is set, local disk otherwise.

Stored paths are opaque strings saved in documents.storage_path:
  "blob:<pathname>"  -> object in the private Vercel Blob store
  "<relative path>"  -> file under settings.upload_path (local development)
  "chunks:<n>:<chunk size>:<base>" -> a large file stored as n pieces "<base>.partNNNNN" (each piece is
                         itself one of the forms above). Vercel Functions only accept 4.5 MB request bodies,
                         so big uploads (videos, brochures) arrive and are kept in pieces, then streamed back.
"""
import logging
import os
import re
from collections.abc import Iterator

from ..config import settings

log = logging.getLogger("crm.storage")
BLOB_PREFIX = "blob:"
CHUNKS_PREFIX = "chunks:"
CHUNK_SIZE = 4 * 1024 * 1024  # stays under the 4.5 MB request body limit


def blob_enabled() -> bool:
    return bool(os.getenv("BLOB_READ_WRITE_TOKEN") or os.getenv("VERCEL_BLOB_READ_WRITE_TOKEN"))


def save_bytes(rel_path: str, data: bytes, content_type: str | None = None) -> str:
    rel_path = rel_path.replace("\\", "/").lstrip("/")
    if blob_enabled():
        from vercel.blob import put
        res = put(rel_path, data, access="private", content_type=content_type or "application/octet-stream",
                  add_random_suffix=False, overwrite=True)
        return BLOB_PREFIX + res.pathname
    dest = settings.upload_path / rel_path
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(data)
    return rel_path


def part_path(base: str, index: int) -> str:
    return f"{base}.part{index:05d}"


def save_part(base: str, index: int, data: bytes) -> str:
    """Store one piece of a chunked upload; returns the stored form of the piece."""
    return save_bytes(part_path(base, index), data, "application/octet-stream")


def part_sizes(base: str, parts: int) -> dict[int, int]:
    """Sizes of the stored pieces of a chunked upload, by index (missing pieces are absent)."""
    out: dict[int, int] = {}
    if blob_enabled():
        from vercel.blob import list_objects
        prefix, cursor = f"{base}.part", None
        while True:  # one call lists up to 1000 pieces
            res = list_objects(prefix=prefix, limit=1000, cursor=cursor)
            for b in res.blobs:
                m = re.fullmatch(re.escape(prefix) + r"(\d{5})", b.pathname)
                if m:
                    out[int(m[1])] = int(b.size)
            if not res.has_more or not res.cursor:
                break
            cursor = res.cursor
        return out
    for i in range(parts):
        f = settings.upload_path / part_path(base, i)
        if f.is_file():
            out[i] = f.stat().st_size
    return out


def chunked(base: str, parts: int, chunk_size: int = CHUNK_SIZE) -> str:
    return f"{CHUNKS_PREFIX}{parts}:{chunk_size}:{(BLOB_PREFIX if blob_enabled() else '')}{base}"


def _parse_chunked(stored: str) -> tuple[int, int, str]:
    m = re.fullmatch(r"chunks:(\d+):(\d+):(.+)", stored)
    if not m:
        raise ValueError("Bad chunked path")
    return int(m[1]), int(m[2]), m[3]


def iter_bytes(stored: str, start: int = 0, end: int | None = None) -> Iterator[bytes]:
    """Yield bytes [start, end] (inclusive) of a stored file, one piece at a time (keeps memory low)."""
    if stored.startswith(CHUNKS_PREFIX):
        n, size, base = _parse_chunked(stored)
        first = start // size
        for i in range(first, n):
            off = i * size
            if end is not None and off > end:
                break
            data = read_bytes(part_path(base, i))
            lo = max(start - off, 0)
            hi = len(data) if end is None else min(end - off + 1, len(data))
            if lo < hi:
                yield data[lo:hi]
        return
    data = read_bytes(stored)
    yield data[start:None if end is None else end + 1]


def read_bytes(stored: str) -> bytes:
    if stored.startswith(CHUNKS_PREFIX):
        return b"".join(iter_bytes(stored))
    if stored.startswith(BLOB_PREFIX):
        from vercel.blob import get
        return get(stored[len(BLOB_PREFIX):], access="private", use_cache=False).content
    return (settings.upload_path / stored).read_bytes()


def delete(stored: str) -> None:
    try:
        if stored.startswith(BLOB_PREFIX):
            from vercel.blob import delete as blob_delete
            blob_delete(stored[len(BLOB_PREFIX):])
        else:
            (settings.upload_path / stored).unlink(missing_ok=True)
    except Exception as e:  # noqa: BLE001 – cleanup is best effort
        log.warning("Could not delete %s: %s", stored, e)
