from __future__ import annotations

import re
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo import ReturnDocument

from ..database import database
from ..schemas import SyncChange
from ..security import current_user
from ..services.sync_service import apply_change, clean, utc_now
from ..websocket import manager

router = APIRouter(prefix="/api/transactions", tags=["transactions"])


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


@router.get("")
async def list_transactions(
    user: dict = Depends(current_user),
    month: str | None = None,
    entry_type: str | None = Query(default=None, alias="type"),
    categoryId: str | None = None,
    accountId: str | None = None,
    search: str | None = None,
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    page: int = 1,
    limit: int = 100,
    includeDeleted: bool = False,
) -> dict:
    query: dict[str, Any] = {"userId": user["id"]}
    if not includeDeleted:
        query["deletedAt"] = None
    if entry_type:
        query["type"] = entry_type
    if categoryId:
        query["categoryId"] = categoryId
    if accountId:
        query["accountId"] = accountId
    if month:
        query["date"] = {"$regex": f"^{re.escape(month)}"}
    if date_from or date_to:
        date_filter: dict[str, str] = {}
        if date_from:
            date_filter["$gte"] = date_from
        if date_to:
            date_filter["$lte"] = date_to
        query["date"] = date_filter
    if search and search.strip():
        pattern = {"$regex": re.escape(search.strip()), "$options": "i"}
        query["$or"] = [{"description": pattern}, {"merchant": pattern}, {"notes": pattern}]

    page = max(1, page)
    limit = min(500, max(1, limit))
    collection = db().transactions
    total = await collection.count_documents(query)
    cursor = (
        collection.find(query)
        .sort([("date", -1), ("updatedAt", -1)])
        .skip((page - 1) * limit)
        .limit(limit)
    )
    items = [clean(record) async for record in cursor]
    return {
        "items": items,
        "total": total,
        "page": page,
        "pages": max(1, (total + limit - 1) // limit),
        "limit": limit,
    }


@router.get("/{transaction_id}")
async def get_transaction(transaction_id: str, user: dict = Depends(current_user)) -> dict:
    record = await db().transactions.find_one({
        "userId": user["id"],
        "id": transaction_id,
        "deletedAt": None,
    })
    if not record:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    return clean(record) or {}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_transaction(payload: dict[str, Any], user: dict = Depends(current_user)) -> dict:
    if not payload.get("date") or not payload.get("type") or not isinstance(payload.get("amountMinor"), (int, float)):
        raise HTTPException(status_code=400, detail="date, type and amountMinor are required.")
    if not isinstance(payload.get("description"), str) or not payload["description"].strip():
        raise HTTPException(status_code=400, detail="description is required.")
    now = utc_now()
    transaction_id = str(payload.get("id") or uuid4())
    body = {
        **payload,
        "id": transaction_id,
        "baseAmountMinor": payload.get("baseAmountMinor", payload.get("amountMinor")),
        "currency": payload.get("currency", "EUR"),
        "baseCurrency": payload.get("baseCurrency", payload.get("currency", "EUR")),
        "createdAt": payload.get("createdAt", now),
        "updatedAt": payload.get("updatedAt", now),
    }
    change = SyncChange(
        entity="transaction",
        entityId=transaction_id,
        action="create",
        payload=body,
        timestamp=now,
        updatedAt=body["updatedAt"],
    )
    outcome = await apply_change(db(), user["id"], change)
    if outcome["duplicate"]:
        raise HTTPException(
            status_code=409,
            detail={"error": "This transaction already exists in the cloud.", "duplicateOf": (outcome["record"] or {}).get("duplicateOf")},
        )
    if outcome["conflict"]:
        raise HTTPException(status_code=409, detail={"error": "A newer version exists in the cloud.", "transaction": outcome["record"]})
    await manager.send_to_user(user["id"], "transaction:created", outcome["record"])
    return outcome["record"] or {}


@router.put("/{transaction_id}")
@router.patch("/{transaction_id}")
async def update_transaction(transaction_id: str, payload: dict[str, Any], user: dict = Depends(current_user)) -> dict:
    from ..services.sync_service import sanitize

    body = sanitize(dict(payload))
    body.pop("_id", None)
    body.pop("userId", None)
    body.pop("__v", None)
    body.update({"id": transaction_id, "userId": user["id"], "updatedAt": utc_now(), "deletedAt": None})
    record = await db().transactions.find_one_and_update(
        {"userId": user["id"], "id": transaction_id},
        {"$set": body},
        return_document=ReturnDocument.AFTER,
    )
    if not record:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    cleaned = clean(record)
    await manager.send_to_user(user["id"], "transaction:updated", cleaned)
    return cleaned or {}


@router.delete("/{transaction_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response, response_model=None)
async def delete_transaction(transaction_id: str, user: dict = Depends(current_user)) -> Response:
    now = utc_now()
    record = await db().transactions.find_one_and_update(
        {"userId": user["id"], "id": transaction_id},
        {"$set": {"deletedAt": now, "updatedAt": now}},
        return_document=ReturnDocument.AFTER,
    )
    if not record:
        raise HTTPException(status_code=404, detail="Transaction not found.")
    await manager.send_to_user(user["id"], "transaction:updated", clean(record))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
