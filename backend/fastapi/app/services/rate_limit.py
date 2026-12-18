from __future__ import annotations

import hashlib
import math
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from ..errors import ApiError, ERROR_CODES, rate_limited
from ..timeutils import ensure_utc, to_ms

MAX_LOCK_EXPONENT = 6
MAX_LOCK_SECONDS = 15 * 60


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


@dataclass
class LockoutPolicy:
    max_failures: int
    base_seconds: float
    window_ms: float


@dataclass
class FailureResult:
    failures: int
    locked: bool
    retry_after_seconds: float


async def assert_not_locked(db: Any, key: str, now: datetime) -> None:
    record = await db.auththrottles.find_one({"key": key})
    locked_until = record.get("lockedUntil") if record else None
    if isinstance(locked_until, datetime) and to_ms(locked_until) > to_ms(now):
        retry_after = max(1, math.ceil((to_ms(locked_until) - to_ms(now)) / 1000))
        raise rate_limited("Too many attempts. Try again later.", {"retryAfterSeconds": retry_after})


async def record_failure(db: Any, key: str, policy: LockoutPolicy, now: datetime) -> FailureResult:
    existing = await db.auththrottles.find_one({"key": key})
    failures = 1
    first_failure_at = now
    if existing and isinstance(existing.get("firstFailureAt"), datetime):
        first = ensure_utc(existing["firstFailureAt"])
        if to_ms(now) - to_ms(first) <= policy.window_ms:
            failures = int(existing.get("failures", 0)) + 1
            first_failure_at = first
    locked_until: datetime | None = None
    retry_after = 0.0
    if failures >= policy.max_failures:
        exponent = min(failures - policy.max_failures, MAX_LOCK_EXPONENT)
        lock_seconds = min(MAX_LOCK_SECONDS, policy.base_seconds * (2**exponent))
        locked_until = now + timedelta(seconds=lock_seconds)
        retry_after = lock_seconds
    await db.auththrottles.update_one(
        {"key": key},
        {"$set": {"failures": failures, "firstFailureAt": first_failure_at, "lastFailureAt": now, "lockedUntil": locked_until}},
        upsert=True,
    )
    return FailureResult(failures=failures, locked=locked_until is not None, retry_after_seconds=retry_after)


async def clear_failures(db: Any, key: str) -> None:
    await db.auththrottles.delete_one({"key": key})


async def throttle_locked(db: Any, key: str, now: datetime) -> float:
    record = await db.auththrottles.find_one({"key": key})
    locked_until = record.get("lockedUntil") if record else None
    if isinstance(locked_until, datetime) and to_ms(locked_until) > to_ms(now):
        return max(1, math.ceil((to_ms(locked_until) - to_ms(now)) / 1000))
    return 0


@dataclass
class LimitResult:
    allowed: bool
    remaining: int
    retry_after_seconds: float


@dataclass
class _Bucket:
    count: int
    reset_at: float


class FixedWindowLimiter:
    def __init__(self, max_requests: float, window_ms: float) -> None:
        self.max = max_requests
        self.window_ms = window_ms
        self.buckets: dict[str, _Bucket] = {}

    def consume(self, key: str, now_ms: float | None = None) -> LimitResult:
        current_ms = time.time() * 1000 if now_ms is None else now_ms
        if len(self.buckets) > 5000:
            for entry_key, bucket in list(self.buckets.items()):
                if bucket.reset_at <= current_ms:
                    del self.buckets[entry_key]
        current = self.buckets.get(key)
        if current is None or current.reset_at <= current_ms:
            self.buckets[key] = _Bucket(count=1, reset_at=current_ms + self.window_ms)
            return LimitResult(allowed=True, remaining=max(0, int(self.max) - 1), retry_after_seconds=0)
        if current.count >= self.max:
            return LimitResult(
                allowed=False,
                remaining=0,
                retry_after_seconds=max(1, math.ceil((current.reset_at - current_ms) / 1000)),
            )
        current.count += 1
        return LimitResult(
            allowed=True,
            remaining=max(0, int(self.max - current.count)),
            retry_after_seconds=0,
        )

    def peek(self, key: str, now_ms: float | None = None) -> _Bucket | None:
        current_ms = time.time() * 1000 if now_ms is None else now_ms
        bucket = self.buckets.get(key)
        if bucket is None or bucket.reset_at <= current_ms:
            return None
        return bucket

    def reset(self) -> None:
        self.buckets.clear()


def limit_error(message: str, result: LimitResult) -> dict[str, Any]:
    return {"message": message, "result": result, "code": ERROR_CODES.RATE_LIMITED}
