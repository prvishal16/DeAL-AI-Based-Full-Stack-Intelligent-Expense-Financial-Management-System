from __future__ import annotations

from typing import Optional

from motor.motor_asyncio import AsyncIOMotorClient, AsyncIOMotorDatabase

from .config import settings

client: Optional[AsyncIOMotorClient] = None


def connect() -> None:
    global client
    if not settings.mongodb_uri:
        return
    client = AsyncIOMotorClient(
        settings.mongodb_uri,
        serverSelectionTimeoutMS=8000,
        maxPoolSize=10,
    )


def disconnect() -> None:
    global client
    if client is not None:
        client.close()
        client = None


def database() -> AsyncIOMotorDatabase:
    if client is None:
        raise RuntimeError("MongoDB is not configured")
    try:
        return client.get_default_database()
    except Exception:
        return client["deal"]


async def ensure_indexes() -> None:
    if client is None:
        return
    db = database()
    for name in ("transactions", "categories", "accounts", "budgets", "projects", "recurring", "loans"):
        await db[name].create_index([("userId", 1), ("id", 1)], unique=True)
        await db[name].create_index([("userId", 1), ("updatedAt", -1)])
    await db.transactions.create_index([("userId", 1), ("importHash", 1)])
    await db.transactions.create_index([("userId", 1), ("date", -1)])
    await db.settings.create_index([("userId", 1)], unique=True)
    await db.users.create_index([("email", 1)], unique=True)


async def database_state() -> str:
    if client is None:
        return "disconnected"
    try:
        await client.admin.command("ping")
        return "connected"
    except Exception:
        return "disconnected"
