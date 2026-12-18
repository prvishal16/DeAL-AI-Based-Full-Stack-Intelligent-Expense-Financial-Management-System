from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import uuid4

import bcrypt
import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import ExpiredSignatureError, InvalidTokenError

from .config import settings

bearer = HTTPBearer(auto_error=False)
ALGORITHM = "HS256"
BCRYPT_ROUNDS = settings.bcrypt_rounds


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(rounds=BCRYPT_ROUNDS)).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _create_token(subject: str, token_type: str, secret: str, ttl_seconds: float, extra: dict[str, Any] | None = None) -> str:
    now = _now()
    payload: dict[str, Any] = {
        "sub": subject,
        "jti": str(uuid4()),
        "type": token_type,
        "iss": settings.jwt_issuer,
        "aud": settings.jwt_audience,
        "iat": now,
        "nbf": now,
        "exp": now + timedelta(seconds=ttl_seconds),
    }
    if extra:
        payload.update(extra)
    return jwt.encode(payload, secret, algorithm=ALGORITHM)


def create_access_token(user: dict[str, Any]) -> str:
    return _create_token(
        str(user["_id"]),
        "access",
        settings.jwt_access_secret,
        settings.access_token_ttl_seconds,
        {"email": user.get("email", ""), "name": user.get("name", "")},
    )


def create_refresh_token(user: dict[str, Any]) -> str:
    return _create_token(
        str(user["_id"]),
        "refresh",
        settings.jwt_refresh_secret,
        settings.refresh_token_ttl_seconds,
    )


def decode_token(token: str, token_type: str) -> dict[str, Any]:
    secret = settings.jwt_access_secret if token_type == "access" else settings.jwt_refresh_secret
    try:
        payload = jwt.decode(
            token,
            secret,
            algorithms=[ALGORITHM],
            issuer=settings.jwt_issuer,
            audience=settings.jwt_audience,
            options={"require": ["exp", "iat", "nbf"]},
        )
    except ExpiredSignatureError as error:
        from .errors import auth_expired

        raise auth_expired() from error
    except InvalidTokenError as error:
        from .errors import auth_invalid

        raise auth_invalid() from error
    if payload.get("type") != token_type or not payload.get("sub"):
        from .errors import auth_invalid

        raise auth_invalid()
    return payload


async def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        from .errors import auth_required

        raise auth_required()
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
            "createdAt": user.get("createdAt").isoformat() if isinstance(user.get("createdAt"), datetime) else user.get("createdAt") or datetime.now(timezone.utc).isoformat(),
        },
        "accessToken": create_access_token(user),
        "refreshToken": create_refresh_token(user),
        "expiresIn": int(settings.access_token_ttl_seconds),
    }
