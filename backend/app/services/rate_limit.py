import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, Request

# shortcut: in-process memory, so limits reset on restart and are per-worker; move to Redis if running >1 worker/instance.
_hits: dict[str, deque[float]] = defaultdict(deque)
_lock = Lock()


def check_rate_limit(key: str, limit: int, window_seconds: int) -> None:
    """Sliding-window limiter. Raises 429 when `key` exceeded `limit` hits in the window."""
    now = time.monotonic()
    with _lock:
        q = _hits[key]
        while q and q[0] <= now - window_seconds:
            q.popleft()
        if len(q) >= limit:
            retry = int(q[0] + window_seconds - now) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Bạn thao tác quá nhanh, vui lòng thử lại sau {retry} giây.",
                headers={"Retry-After": str(retry)},
            )
        q.append(now)


def rate_limit_by_ip(bucket: str, limit: int, window_seconds: int):
    """FastAPI dependency limiting by client IP (real IP needs uvicorn --proxy-headers behind nginx)."""

    def dependency(request: Request) -> None:
        ip = request.client.host if request.client else "unknown"
        check_rate_limit(f"{bucket}:{ip}", limit, window_seconds)

    return dependency


def reset_rate_limits() -> None:
    with _lock:
        _hits.clear()
