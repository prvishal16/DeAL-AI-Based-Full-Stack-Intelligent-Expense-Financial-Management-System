from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

SyncEntity = Literal["transaction", "category", "account", "budget", "project", "recurring", "loan", "settings"]
SyncAction = Literal["create", "update", "delete", "upsert"]


class RegisterRequest(BaseModel):
    name: str | None = None
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


class RefreshRequest(BaseModel):
    refreshToken: str | None = None


class SyncChange(BaseModel):
    entity: SyncEntity
    entityId: str
    action: SyncAction
    payload: dict[str, Any] = Field(default_factory=dict)
    timestamp: str | None = None
    updatedAt: str | None = None


class SyncBatchRequest(BaseModel):
    changes: list[SyncChange] = Field(default_factory=list)


class IntentRequest(BaseModel):
    amountMinor: int = 500
    currency: str = "eur"


class CheckoutRequest(BaseModel):
    plan: str
    successUrl: str | None = None
    cancelUrl: str | None = None


class PortalRequest(BaseModel):
    returnUrl: str | None = None
