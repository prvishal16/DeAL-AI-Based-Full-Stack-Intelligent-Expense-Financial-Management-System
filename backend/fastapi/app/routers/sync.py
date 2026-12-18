from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pymongo import ReturnDocument
from ..database import database
from ..schemas import SyncBatchRequest
from ..security import current_user
from ..services.sync_service import apply_batch, export_data, sync_status
from ..websocket import manager

router = APIRouter(prefix="/api/sync", tags=["sync"])


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


@router.post("/batch")
async def batch(payload: SyncBatchRequest, user: dict = Depends(current_user)) -> dict:
    if len(payload.changes) > 500:
        raise HTTPException(status_code=413, detail="Sync batches are limited to 500 changes.")
    result = await apply_batch(db(), user["id"], payload.changes)
    for outcome in result["outcomes"]:
        if outcome["entity"] != "transaction" or not outcome["record"]:
            continue
        event = "transaction:created" if outcome["created"] else "transaction:updated"
        await manager.send_to_user(user["id"], event, outcome["record"])
    await manager.send_to_user(user["id"], "sync:complete", {
        "applied": result["applied"],
        "deleted": result["deleted"],
        "conflicts": result["conflicts"],
        "serverTime": result["serverTime"],
    })
    return {
        "applied": result["applied"],
        "deleted": result["deleted"],
        "conflicts": result["conflicts"],
        "records": result["records"],
        "serverTime": result["serverTime"],
    }


@router.get("/export")
async def export_all(user: dict = Depends(current_user)) -> dict:
    return await export_data(db(), user["id"])


@router.get("/status")
async def status(user: dict = Depends(current_user)) -> dict:
    return await sync_status(db(), user["id"])
