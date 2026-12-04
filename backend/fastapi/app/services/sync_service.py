from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from motor.motor_asyncio import AsyncIOMotorDatabase

from ..schemas import SyncChange
from .dedupe import build_import_hash

ENTITIES = ("transaction", "category", "account", "budget", "project", "recurring", "loan", "settings")
COLLECTIONS = {
    "transaction": "transactions",
    "category": "categories",
    "account": "accounts",
    "budget": "budgets",
    "project": "projects",
    "recurring": "recurring",
    "loan": "loans",
    "settings": "settings",
}
EXPORT_KEYS = {
    "transaction": "transactions",
    "category": "categories",
    "account": "accounts",
    "budget": "budgets",
    "project": "projects",
    "recurring": "recurring",
    "loan": "loans",
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def timestamp_ms(value: Any) -> int:
    if not isinstance(value, str):
        return 0
    try:
        return int(datetime.fromisoformat(value.replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return 0


def sanitize(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: sanitize(item)
            for key, item in value.items()
            if isinstance(key, str)
            and not key.startswith("$")
            and "." not in key
            and key not in {"__proto__", "constructor", "prototype"}
        }
    if isinstance(value, list):
        return [sanitize(item) for item in value]
    return value


def clean(record: dict[str, Any] | None) -> dict[str, Any] | None:
    if record is None:
        return None
    copy = dict(record)
    copy.pop("_id", None)
    copy.pop("userId", None)
    copy.pop("__v", None)
    return copy


async def apply_change(db: AsyncIOMotorDatabase, user_id: str, change: SyncChange) -> dict[str, Any]:
    collection = db[COLLECTIONS[change.entity]]
    entity_id = change.entityId
    incoming_time = change.updatedAt or change.timestamp or utc_now()
    outcome: dict[str, Any] = {
        "entity": change.entity,
        "record": None,
        "conflict": False,
        "deleted": False,
        "duplicate": False,
        "created": False,
    }
    if not entity_id:
        outcome["conflict"] = True
        return outcome

    existing = await collection.find_one({"userId": user_id, "id": entity_id})

    if change.action == "delete":
        if existing and timestamp_ms(existing.get("updatedAt")) > timestamp_ms(incoming_time):
            outcome.update(record=clean(existing), conflict=True)
            return outcome
        tombstone = {"id": entity_id, "userId": user_id, "updatedAt": incoming_time, "deletedAt": incoming_time}
        await collection.update_one(
            {"userId": user_id, "id": entity_id},
            {"$set": tombstone},
            upsert=True,
        )
        outcome.update(record=clean(tombstone), deleted=True, created=existing is None)
        return outcome

    payload = sanitize(dict(change.payload or {}))
    payload.pop("_id", None)
    payload.pop("userId", None)
    payload.pop("__v", None)
    incoming_updated = payload.get("updatedAt") if isinstance(payload.get("updatedAt"), str) else incoming_time

    if change.entity == "transaction":
        import_hash = payload.get("importHash")
        if not isinstance(import_hash, str) or not import_hash:
            import_hash = build_import_hash(payload)
        duplicate = await collection.find_one({
            "userId": user_id,
            "importHash": import_hash,
            "id": {"$ne": entity_id},
            "deletedAt": None,
        })
        if duplicate:
            now = utc_now()
            tombstone = {
                "id": entity_id,
                "userId": user_id,
                "updatedAt": now,
                "deletedAt": now,
                "importHash": import_hash,
                "duplicateOf": duplicate.get("id"),
            }
            await collection.update_one(
                {"userId": user_id, "id": entity_id},
                {"$set": tombstone},
                upsert=True,
            )
            outcome.update(record=clean(tombstone), deleted=True, duplicate=True)
            return outcome
        payload["importHash"] = import_hash

    if existing and timestamp_ms(existing.get("updatedAt")) > timestamp_ms(incoming_updated):
        outcome.update(record=clean(existing), conflict=True)
        return outcome

    document = {
        **payload,
        "id": entity_id,
        "userId": user_id,
        "updatedAt": incoming_updated,
        "deletedAt": None,
    }
    await collection.update_one(
        {"userId": user_id, "id": entity_id},
        {"$set": document},
        upsert=True,
    )
    outcome.update(record=clean(document), created=existing is None)
    return outcome


async def apply_batch(db: AsyncIOMotorDatabase, user_id: str, changes: list[SyncChange]) -> dict[str, Any]:
    applied = 0
    deleted = 0
    conflicts = 0
    records: list[dict[str, Any]] = []
    outcomes: list[dict[str, Any]] = []

    for change in changes[:500]:
        outcome = await apply_change(db, user_id, change)
        outcomes.append(outcome)
        if outcome["conflict"]:
            conflicts += 1
        else:
            applied += 1
        if outcome["deleted"]:
            deleted += 1
        if outcome["record"] is not None:
            records.append({**outcome["record"], "entity": change.entity})

    server_time = utc_now()
    await db.sync_state.update_one(
        {"userId": user_id},
        {"$set": {"lastSyncAt": server_time}},
        upsert=True,
    )
    return {
        "applied": applied,
        "deleted": deleted,
        "conflicts": conflicts,
        "records": records,
        "outcomes": outcomes,
        "serverTime": server_time,
    }


async def export_data(db: AsyncIOMotorDatabase, user_id: str) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for entity in ENTITIES:
        collection = db[COLLECTIONS[entity]]
        if entity == "settings":
            record = await collection.find_one({"userId": user_id, "deletedAt": None})
            result["settings"] = clean(record)
        else:
            records = await collection.find({"userId": user_id, "deletedAt": None}).to_list(length=5000)
            result[EXPORT_KEYS[entity]] = [clean(record) for record in records]
    server_time = utc_now()
    await db.sync_state.update_one(
        {"userId": user_id},
        {"$set": {"lastSyncAt": server_time}},
        upsert=True,
    )
    result["serverTime"] = server_time
    return result


async def sync_status(db: AsyncIOMotorDatabase, user_id: str) -> dict[str, Any]:
    counts = {}
    for entity, key in EXPORT_KEYS.items():
        counts[key] = await db[COLLECTIONS[entity]].count_documents({"userId": user_id, "deletedAt": None})
    state = await db.sync_state.find_one({"userId": user_id})
    return {
        "lastSyncAt": state.get("lastSyncAt") if state else None,
        "counts": counts,
        "pending": 0,
        "serverTime": utc_now(),
    }
