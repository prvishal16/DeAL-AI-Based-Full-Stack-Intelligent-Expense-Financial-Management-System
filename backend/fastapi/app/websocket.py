from __future__ import annotations

from collections import defaultdict
from typing import Any

from fastapi import WebSocket


class ConnectionManager:
    def __init__(self) -> None:
        self.active: dict[str, set[WebSocket]] = defaultdict(set)

    async def connect(self, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active[user_id].add(websocket)

    def disconnect(self, user_id: str, websocket: WebSocket) -> None:
        connections = self.active.get(user_id)
        if not connections:
            return
        connections.discard(websocket)
        if not connections:
            self.active.pop(user_id, None)

    async def send_to_user(self, user_id: str, event: str, data: Any) -> None:
        for websocket in list(self.active.get(user_id, set())):
            try:
                await websocket.send_json({"event": event, "data": data})
            except Exception:
                self.disconnect(user_id, websocket)


manager = ConnectionManager()
