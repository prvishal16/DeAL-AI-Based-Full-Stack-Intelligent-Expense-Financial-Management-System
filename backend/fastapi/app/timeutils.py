from __future__ import annotations

import re
from datetime import datetime, timedelta, timezone
from typing import Any

EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def ensure_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def truncate_ms(value: datetime) -> datetime:
    return ensure_utc(value).replace(microsecond=(value.microsecond // 1000) * 1000)


def iso(value: datetime) -> str:
    dt = ensure_utc(value)
    return (
        f"{dt.year:04d}-{dt.month:02d}-{dt.day:02d}T"
        f"{dt.hour:02d}:{dt.minute:02d}:{dt.second:02d}.{dt.microsecond // 1000:03d}Z"
    )


def to_ms(value: datetime) -> int:
    delta = ensure_utc(value) - EPOCH
    return delta.days * 86_400_000 + delta.seconds * 1000 + delta.microseconds // 1000


def iso_from_ms(ms: float | int) -> str:
    total = int(ms)
    seconds, milli = divmod(total, 1000)
    dt = EPOCH + timedelta(seconds=seconds, milliseconds=milli)
    return iso(dt)


def parse_js_ms(value: Any, fallback: int) -> int:
    if not isinstance(value, str) or not value:
        return fallback
    text = value.strip()
    if not text:
        return fallback
    try:
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            dt = datetime.fromisoformat(text).replace(tzinfo=timezone.utc)
        else:
            normalized = text
            if normalized.endswith(("Z", "z")):
                normalized = normalized[:-1] + "+00:00"
            dt = datetime.fromisoformat(normalized)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            dt = dt.astimezone(timezone.utc)
        delta = dt - EPOCH
        return delta.days * 86_400_000 + delta.seconds * 1000 + delta.microseconds // 1000
    except (ValueError, OverflowError):
        return fallback


def from_unix_seconds(seconds: float | int) -> datetime:
    return datetime.fromtimestamp(seconds, tz=timezone.utc)


def iso_or_none(value: Any) -> str | None:
    if isinstance(value, datetime):
        return iso(value)
    return None
