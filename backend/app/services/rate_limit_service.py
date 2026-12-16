from collections import deque
from collections.abc import Callable
from datetime import date, datetime, timezone
import math
import threading
import time

from fastapi import HTTPException, Request
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import UserDailyUsage, utcnow


class SlidingWindowLimiter:
    """Thread-safe in-memory sliding-window rate limiter keyed by client IP/bucket."""

    def __init__(self, clock: Callable[[], float] | None = None) -> None:
        self._clock = clock or time.monotonic
        self._lock = threading.Lock()
        self._events: dict[str, deque[float]] = {}

    def check_and_hit(self, key: str, limit: int, window_seconds: int = 60) -> int | None:
        """Record a hit if under limit; return retry_after_seconds (>=1) if exceeded."""
        if limit <= 0:
            return None
        now = self._clock()
        cutoff = now - window_seconds
        with self._lock:
            q = self._events.get(key)
            if q is None:
                q = deque()
                self._events[key] = q
            while q and q[0] <= cutoff:
                q.popleft()
            if len(q) >= limit:
                retry_after = max(1, math.ceil((q[0] + window_seconds) - now))
                return retry_after
            q.append(now)
            # Opportunistic cleanup to keep memory bounded under high IP churn
            if len(self._events) > 2000:
                stale_keys = [k for k, dq in self._events.items() if not dq or dq[-1] <= cutoff]
                for sk in stale_keys:
                    self._events.pop(sk, None)
            return None

    def reset(self) -> None:
        with self._lock:
            self._events.clear()


auth_rate_limiter = SlidingWindowLimiter()


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for") or request.headers.get("X-Forwarded-For")
    if forwarded:
        first = forwarded.split(",", 1)[0].strip()
        if first:
            return first
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


def enforce_ip_rate_limit(
    request: Request,
    *,
    bucket: str,
    limit: int,
    window_seconds: int = 60,
    limiter: SlidingWindowLimiter = auth_rate_limiter,
    detail: str | None = None,
) -> None:
    if limit <= 0:
        return
    ip = get_client_ip(request)
    retry_after = limiter.check_and_hit(f"{bucket}:{ip}", limit=limit, window_seconds=window_seconds)
    if retry_after is not None:
        msg = detail or f"Bạn thao tác quá nhanh. Vui lòng thử lại sau {retry_after} giây."
        raise HTTPException(
            status_code=429,
            detail=msg,
            headers={"Retry-After": str(retry_after)},
        )


def enforce_pdf_size_limit(size_bytes: int, max_mb: int) -> None:
    if max_mb <= 0:
        return
    max_bytes = max_mb * 1024 * 1024
    if size_bytes > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File PDF vượt quá giới hạn dung lượng {max_mb} MB cho phép.",
        )


def consume_daily_quota(
    db: Session,
    user_id: str,
    metric: str,
    limit: int,
    *,
    usage_date: date | None = None,
    detail: str | None = None,
) -> int:
    """Increment and enforce a per-user daily UTC quota in `user_daily_usage`."""
    if limit <= 0:
        return 0
    day = usage_date or datetime.now(timezone.utc).date()
    is_sqlite = bool(db.bind is not None and db.bind.dialect.name == "sqlite")

    for attempt in range(2):
        try:
            query = db.query(UserDailyUsage).filter(
                UserDailyUsage.user_id == user_id,
                UserDailyUsage.usage_date == day,
                UserDailyUsage.metric == metric,
            )
            if not is_sqlite:
                query = query.with_for_update()
            row = query.first()

            if row is None:
                row = UserDailyUsage(
                    user_id=user_id,
                    usage_date=day,
                    metric=metric,
                    count=1,
                    updated_at=utcnow(),
                )
                db.add(row)
                db.commit()
                return 1

            if int(row.count or 0) >= limit:
                msg = detail or f"Bạn đã đạt giới hạn {limit} lượt/ngày cho tính năng này. Vui lòng thử lại vào ngày mai."
                raise HTTPException(status_code=429, detail=msg)

            row.count = int(row.count or 0) + 1
            row.updated_at = utcnow()
            db.commit()
            return int(row.count)
        except IntegrityError:
            db.rollback()
            if attempt == 1:
                raise
    return 0
