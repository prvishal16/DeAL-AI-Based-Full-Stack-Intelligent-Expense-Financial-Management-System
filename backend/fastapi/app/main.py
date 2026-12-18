from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import AsyncIterator

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import PyMongoError

from .config import allowed_origins, settings
from .database import connect, database_state, disconnect, ensure_indexes
from .errors import ApiError, envelope
from .middleware import RequestIDMiddleware, metrics
from .routers import auth, ml, payments, sync, transactions
from .routers.resources import make_resource_router
from .security import decode_token
from .websocket import manager


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    connect()
    if not settings.mongodb_uri:
        print("[deal-api] MONGODB_URI is empty. Database endpoints return 503.")
    else:
        try:
            await ensure_indexes()
        except PyMongoError as error:
            print(f"[deal-api] index setup failed: {error}")
    yield
    disconnect()


app = FastAPI(
    title="DeAl expense tracker API",
    version="2.0.0",
    description="Dual-mode expense tracker cloud API with JWT, MongoDB, Stripe and WebSocket sync.",
    lifespan=lifespan,
)

app.add_middleware(RequestIDMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins(),
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "Accept", "stripe-signature"],
)


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    return response


@app.exception_handler(PyMongoError)
async def mongo_error(_request, _error: PyMongoError) -> JSONResponse:
    return JSONResponse(status_code=503, content={"detail": "The cloud database is unavailable."})


@app.exception_handler(ApiError)
async def api_error_handler(_request, error: ApiError) -> JSONResponse:
    return JSONResponse(
        status_code=error.status,
        content={"error": {"code": error.code, "message": error.message, "requestId": ""}},
    )


async def health_payload() -> dict:
    try:
        state = await asyncio.wait_for(database_state(), timeout=1.2)
    except Exception:
        state = "disconnected"
    return {
        "status": "ok",
        "service": "deal-expense-api",
        "runtime": "python",
        "framework": "fastapi",
        "version": app.version,
        "database": state,
        "time": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/health")
@app.get("/api/health")
async def health() -> dict:
    return await health_payload()


@app.get("/")
async def root() -> dict:
    return {
        "service": "DeAl expense tracker API",
        "runtime": "python",
        "docs": "/docs",
        "websocket": "/ws?token=<accessToken>",
    }


@app.get("/ready")
async def ready() -> dict:
    state = await database_state()
    return {"status": "ready" if state == "connected" else "not_ready", "database": state}


@app.get("/metrics")
async def metrics_endpoint() -> dict:
    return metrics.snapshot()


app.include_router(auth.router)
app.include_router(transactions.router)
app.include_router(make_resource_router("categories", "categories"))
app.include_router(make_resource_router("accounts", "accounts"))
app.include_router(make_resource_router("budgets", "budgets"))
app.include_router(make_resource_router("projects", "projects"))
app.include_router(make_resource_router("recurring", "recurring"))
app.include_router(make_resource_router("loans", "loans"))
app.include_router(sync.router)
app.include_router(payments.router)
app.include_router(ml.router)


@app.websocket("/ml/ws")
@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = Query(default="")) -> None:
    header = websocket.headers.get("authorization", "")
    if not token and header.lower().startswith("bearer "):
        token = header[7:]
    try:
        claims = decode_token(token, "access")
    except Exception:
        await websocket.close(code=4401)
        return
    user_id = str(claims["sub"])
    await manager.connect(user_id, websocket)
    try:
        await websocket.send_json({
            "event": "connected",
            "data": {"userId": user_id, "at": datetime.now(timezone.utc).isoformat()},
        })
        while True:
            message = await websocket.receive_text()
            if message.strip().lower() == "ping":
                await websocket.send_json({"event": "pong", "data": {}})
    except WebSocketDisconnect:
        manager.disconnect(user_id, websocket)
    except Exception:
        manager.disconnect(user_id, websocket)
