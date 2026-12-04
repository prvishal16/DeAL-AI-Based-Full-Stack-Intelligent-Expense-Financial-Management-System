from __future__ import annotations

from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, status
from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo import ReturnDocument

from ..database import database
from ..security import current_user
from ..services.sync_service import clean, sanitize, utc_now


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


def make_resource_router(prefix: str, collection_name: str) -> APIRouter:
    router = APIRouter(prefix=f"/api/{prefix}", tags=[prefix])

    @router.get("")
    async def list_records(user: dict = Depends(current_user)) -> dict:
        cursor = db()[collection_name].find({"userId": user["id"], "deletedAt": None}).sort("updatedAt", -1)
        return {"items": [clean(record) async for record in cursor]}

    @router.post("", status_code=status.HTTP_201_CREATED)
    async def create_record(payload: dict[str, Any], user: dict = Depends(current_user)) -> dict:
        now = utc_now()
        record_id = str(payload.get("id") or uuid4())
        body = sanitize(dict(payload))
        body.pop("_id", None)
        body.pop("userId", None)
        body.pop("__v", None)
        body.update({
            "id": record_id,
            "userId": user["id"],
            "createdAt": payload.get("createdAt", now),
            "updatedAt": payload.get("updatedAt", now),
            "deletedAt": None,
        })
        record = await db()[collection_name].find_one_and_update(
            {"userId": user["id"], "id": record_id},
            {"$set": body},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
        return clean(record) or body

    @router.put("/{record_id}")
    @router.patch("/{record_id}")
    async def update_record(record_id: str, payload: dict[str, Any], user: dict = Depends(current_user)) -> dict:
        body = sanitize(dict(payload))
        body.pop("_id", None)
        body.pop("userId", None)
        body.pop("__v", None)
        body.update({"id": record_id, "userId": user["id"], "updatedAt": utc_now(), "deletedAt": None})
        record = await db()[collection_name].find_one_and_update(
            {"userId": user["id"], "id": record_id},
            {"$set": body},
            return_document=ReturnDocument.AFTER,
        )
        if not record:
            raise HTTPException(status_code=404, detail="Record not found.")
        return clean(record) or {}

    @router.delete("/{record_id}", status_code=status.HTTP_204_NO_CONTENT, response_class=Response, response_model=None)
    async def delete_record(record_id: str, user: dict = Depends(current_user)) -> Response:
        now = utc_now()
        record = await db()[collection_name].find_one_and_update(
            {"userId": user["id"], "id": record_id},
            {"$set": {"deletedAt": now, "updatedAt": now}},
            return_document=ReturnDocument.AFTER,
        )
        if not record:
            raise HTTPException(status_code=404, detail="Record not found.")
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    return router
