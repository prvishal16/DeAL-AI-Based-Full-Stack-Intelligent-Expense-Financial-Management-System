from __future__ import annotations

import re
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Response, status
from motor.motor_asyncio import AsyncIOMotorDatabase

from ..database import database
from ..schemas import LoginRequest, RefreshRequest, RegisterRequest
from ..security import (
    current_user,
    decode_token,
    hash_password,
    token_payload,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])
COOKIE_NAME = "deal_refresh"
EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


def set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=7 * 24 * 60 * 60,
        httponly=True,
        secure=True,
        samesite="none",
        path="/api/auth",
    )


def normalize_email(email: str) -> str:
    return email.strip().lower()


@router.post("/register", status_code=status.HTTP_201_CREATED)
async def register(payload: RegisterRequest, response: Response) -> dict:
    email = normalize_email(payload.email)
    if not EMAIL_PATTERN.match(email):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    if len(payload.password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")
    if len(payload.password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password must be at most 72 bytes.")
    collection = db().users
    if await collection.find_one({"email": email}):
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    now = datetime.now(timezone.utc)
    name = payload.name.strip() if payload.name and payload.name.strip() else email.split("@")[0]
    document = {
        "email": email,
        "name": name,
        "passwordHash": hash_password(payload.password),
        "plan": "free",
        "createdAt": now,
        "updatedAt": now,
    }
    result = await collection.insert_one(document)
    document["_id"] = result.inserted_id
    tokens = token_payload(document)
    set_refresh_cookie(response, tokens["refreshToken"])
    return tokens


@router.post("/login")
async def login(payload: LoginRequest, response: Response) -> dict:
    email = normalize_email(payload.email)
    user = await db().users.find_one({"email": email})
    if not user or not verify_password(payload.password, user.get("passwordHash", "")):
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    tokens = token_payload(user)
    set_refresh_cookie(response, tokens["refreshToken"])
    return tokens


@router.post("/refresh")
async def refresh(response: Response, payload: RefreshRequest | None = None) -> dict:
    token = payload.refreshToken if payload else None
    if not token:
        raise HTTPException(status_code=401, detail="Missing refresh token.")
    claims = decode_token(token, "refresh")
    try:
        user = await db().users.find_one({"_id": ObjectId(str(claims["sub"]))})
    except (InvalidId, TypeError) as error:
        raise HTTPException(status_code=401, detail="Account no longer exists.") from error
    if not user:
        raise HTTPException(status_code=401, detail="Account no longer exists.")
    tokens = token_payload(user)
    set_refresh_cookie(response, tokens["refreshToken"])
    return tokens


@router.get("/me")
async def me(user: dict = Depends(current_user)) -> dict:
    try:
        record = await db().users.find_one({"_id": ObjectId(user["id"])})
    except (InvalidId, TypeError) as error:
        raise HTTPException(status_code=404, detail="Account not found.") from error
    if not record:
        raise HTTPException(status_code=404, detail="Account not found.")
    return {
        "user": {
            "id": str(record["_id"]),
            "email": record.get("email", ""),
            "name": record.get("name", ""),
            "plan": record.get("plan", "free"),
        },
    }


@router.post("/logout")
async def logout(response: Response) -> dict:
    response.delete_cookie(COOKIE_NAME, path="/api/auth")
    return {"ok": True}
