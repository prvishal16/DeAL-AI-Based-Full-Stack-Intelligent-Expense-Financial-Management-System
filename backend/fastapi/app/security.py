from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt

from .config import settings

bearer = HTTPBearer(auto_error=False)
ALGORITHM = "HS256"
BCRYPT_ROUNDS = 12


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def _create_token(subject: str, token_type: str, secret: str, expires_delta: timedelta, extra: dict[str, Any] | None = None) -> str:
    payload: dict[str, Any] = {
        "sub": subject,
        "type": token_type,
        "exp": datetime.now(timezone.utc) + expires_delta,
        "iat": datetime.now(timezone.utc),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, secret, algorithm=ALGORITHM)


def create_access_token(user: dict[str, Any]) -> str:
    return _create_token(
        str(user["_id"]),
        "access",
        settings.jwt_access_secret,
        timedelta(minutes=settings.jwt_access_expires_minutes),
        {"email": user.get("email", ""), "name": user.get("name", "")},
    )


def create_refresh_token(user: dict[str, Any]) -> str:
    return _create_token(
        str(user["_id"]),
        "refresh",
        settings.jwt_refresh_secret,
        timedelta(days=settings.jwt_refresh_expires_days),
    )


def decode_token(token: str, token_type: str) -> dict[str, Any]:
    secret = settings.jwt_access_secret if token_type == "access" else settings.jwt_refresh_secret
    try:
        payload = jwt.decode(token, secret, algorithms=[ALGORITHM])
    except JWTError as error:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired or invalid") from error
    if payload.get("type") != token_type or not payload.get("sub"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")
    return payload


async def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
    payload = decode_token(credentials.credentials, "access")
    return {
        "id": str(payload["sub"]),
        "email": payload.get("email", ""),
        "name": payload.get("name", ""),
    }


def token_payload(user: dict[str, Any]) -> dict[str, Any]:
    return {
        "user": {
            "id": str(user["_id"]),
            "email": user.get("email", ""),
            "name": user.get("name", ""),
            "plan": user.get("plan", "free"),
            "createdAt": user.get("createdAt").isoformat() if user.get("createdAt") else datetime.now(timezone.utc).isoformat(),
        },
        "accessToken": create_access_token(user),
        "refreshToken": create_refresh_token(user),
        "expiresIn": settings.jwt_access_expires_minutes * 60,
    }
