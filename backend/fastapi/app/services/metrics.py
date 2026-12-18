from __future__ import annotations

import time
from typing import Any


class Metrics:
    def __init__(self) -> None:
        self.started_at = time.time()
        self.requests = 0
        self.errors = 0
        self.webhook_events = 0
        self.webhook_failures = 0
        self.latency_count = 0
        self.latency_sum_ms = 0.0
        self.latency_max_ms = 0.0
        self.status_counts: dict[str, int] = {}

    def record_request(self, status: int, duration_ms: float) -> None:
        self.requests += 1
        self.latency_count += 1
        self.latency_sum_ms += duration_ms
        if duration_ms > self.latency_max_ms:
            self.latency_max_ms = duration_ms
        key = f"{int(status // 100)}xx"
        self.status_counts[key] = self.status_counts.get(key, 0) + 1
        if status >= 500:
            self.errors += 1

    def snapshot(self) -> dict[str, Any]:
        average = round((self.latency_sum_ms / self.latency_count) * 100) / 100 if self.latency_count else 0
        return {
            "requests": self.requests,
            "errors": self.errors,
            "statusCounts": dict(self.status_counts),
            "latencyMs": {
                "count": self.latency_count,
                "avg": average,
                "max": round(self.latency_max_ms * 100) / 100,
            },
            "webhookEvents": self.webhook_events,
            "webhookFailures": self.webhook_failures,
            "uptimeSeconds": int(round(time.time() - self.started_at)),
        }


def create_metrics() -> Metrics:
    return Metrics()
