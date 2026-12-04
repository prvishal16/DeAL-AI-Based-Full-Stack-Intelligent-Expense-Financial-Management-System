from __future__ import annotations

from typing import Any

import stripe
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from motor.motor_asyncio import AsyncIOMotorDatabase

from ..config import allowed_origins, settings
from ..database import database
from ..schemas import CheckoutRequest, IntentRequest, PortalRequest
from ..security import current_user
from ..services.sync_service import utc_now

router = APIRouter(prefix="/api/payments", tags=["payments"])

if settings.stripe_secret_key:
    stripe.api_key = settings.stripe_secret_key

PLAN_PRICES: dict[str, dict[str, Any]] = {
    "pro_monthly_inr": {
        "amountMinor": 49_900,
        "currency": "inr",
        "mode": "subscription",
        "label": "DeAl Pro",
        "name": "Pro",
        "interval": "month",
        "membership": "pro",
        "description": "Cloud sync, priority sync and email support.",
        "features": ["Cloud sync on every device", "Priority sync queue", "Receipt OCR and smart categories", "Email support"],
        "public": True,
    },
    "pro_monthly_usd": {
        "amountMinor": 600,
        "currency": "usd",
        "mode": "subscription",
        "label": "DeAl Pro",
        "name": "Pro",
        "interval": "month",
        "membership": "pro",
        "description": "Cloud sync, priority sync and email support.",
        "features": ["Cloud sync on every device", "Priority sync queue", "Receipt OCR and smart categories", "Email support"],
        "public": True,
    },
    "plus_monthly_inr": {
        "amountMinor": 99_900,
        "currency": "inr",
        "mode": "subscription",
        "label": "DeAl Plus",
        "name": "Plus",
        "interval": "month",
        "membership": "plus",
        "description": "Everything in Pro plus advanced analytics and household sharing.",
        "features": ["Everything in Pro", "Advanced analytics and forecasts", "Household sharing", "Priority support"],
        "recommended": True,
        "public": True,
    },
    "plus_monthly_usd": {
        "amountMinor": 1_200,
        "currency": "usd",
        "mode": "subscription",
        "label": "DeAl Plus",
        "name": "Plus",
        "interval": "month",
        "membership": "plus",
        "description": "Everything in Pro plus advanced analytics and household sharing.",
        "features": ["Everything in Pro", "Advanced analytics and forecasts", "Household sharing", "Priority support"],
        "recommended": True,
        "public": True,
    },
    "supporter_monthly": {
        "amountMinor": 500,
        "currency": "eur",
        "mode": "subscription",
        "label": "DeAl Supporter",
        "name": "Supporter",
        "interval": "month",
        "membership": "supporter",
        "description": "Legacy supporter membership.",
        "features": [],
    },
    "pro_monthly": {
        "amountMinor": 1_500,
        "currency": "eur",
        "mode": "subscription",
        "label": "DeAl Pro",
        "name": "Pro",
        "interval": "month",
        "membership": "pro",
        "description": "Legacy Pro membership.",
        "features": [],
    },
    "lifetime": {
        "amountMinor": 7_900,
        "currency": "eur",
        "mode": "payment",
        "label": "DeAl Lifetime",
        "name": "Lifetime",
        "membership": "lifetime",
        "description": "Legacy lifetime membership.",
        "features": [],
    },
    "one_time_5": {
        "amountMinor": 500,
        "currency": "eur",
        "mode": "payment",
        "label": "DeAl one-time support",
        "name": "Support",
        "membership": "supporter",
        "description": "Legacy one-time support payment.",
        "features": [],
    },
}

FREE_FEATURES = ["All expense features", "Offline IndexedDB storage", "Browser receipt OCR"]


def normalize_currency(value: str | None) -> str:
    currency = (value or "inr").strip().lower()
    return currency if currency in {"inr", "usd", "eur"} else "inr"


def plan_catalog(currency: str) -> list[dict[str, Any]]:
    plans = [
        {
            "key": "free",
            "name": "Free",
            "label": "DeAl Free",
            "amountMinor": 0,
            "currency": currency,
            "interval": "month",
            "membership": "free",
            "description": "Every core feature, fully offline.",
            "features": FREE_FEATURES,
        }
    ]
    for key, plan in PLAN_PRICES.items():
        if not plan.get("public") or plan["currency"] != currency:
            continue
        plans.append({
            "key": key,
            "name": plan["name"],
            "label": plan["label"],
            "amountMinor": plan["amountMinor"],
            "currency": plan["currency"],
            "interval": plan.get("interval", "month") if plan["mode"] == "subscription" else "once",
            "membership": plan["membership"],
            "description": plan["description"],
            "features": plan["features"],
            **({"recommended": True} if plan.get("recommended") else {}),
        })
    return plans


def payment_methods(currency: str) -> list[dict[str, Any]]:
    inr = currency == "inr"
    return [
        {
            "id": "card",
            "label": "Cards",
            "description": "Visa, Mastercard, American Express and RuPay.",
            "enabled": True,
        },
        {
            "id": "upi",
            "label": "UPI",
            "description": "Pay from any UPI app with an INR checkout.",
            "enabled": inr,
            **({} if inr else {"note": "UPI is available for INR plans only."}),
        },
        {
            "id": "netbanking",
            "label": "Net banking",
            "description": "Use your bank account with an INR checkout.",
            "enabled": inr,
            **({} if inr else {"note": "Net banking is available for INR plans only."}),
        },
        {
            "id": "crypto",
            "label": "Crypto / NFT",
            "description": "Requires a separate crypto settlement provider.",
            "enabled": False,
            "note": "Stripe cannot settle NFT or crypto payments. Configure a dedicated processor before enabling this method.",
        },
    ]


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


def require_stripe() -> None:
    if not settings.stripe_secret_key:
        raise HTTPException(status_code=503, detail="Payments are not configured on this server.")


def base_plan(plan_key: str) -> str:
    key = plan_key.strip().lower()
    if key.startswith("supporter"):
        return "supporter"
    if key.startswith("plus"):
        return "plus"
    if key.startswith("pro"):
        return "pro"
    if key == "lifetime":
        return "lifetime"
    return ""


def object_id(value: str) -> ObjectId:
    try:
        return ObjectId(value)
    except (InvalidId, TypeError) as error:
        raise HTTPException(status_code=400, detail="Invalid account identifier.") from error


def safe_redirect(value: str | None, fallback: str) -> str:
    if not value:
        return fallback
    try:
        from urllib.parse import urlparse

        parsed = urlparse(value)
        origin = f"{parsed.scheme}://{parsed.netloc}"
        if origin in allowed_origins():
            return value
    except ValueError:
        return fallback
    return fallback


async def customer_for(user_id: str) -> str:
    require_stripe()
    user = await db().users.find_one({"_id": object_id(user_id)})
    if not user:
        raise HTTPException(status_code=404, detail="Account not found.")
    if user.get("stripeCustomerId"):
        return str(user["stripeCustomerId"])
    customer = await run_in_threadpool(
        stripe.Customer.create,
        email=user.get("email", ""),
        name=user.get("name", ""),
        metadata={"userId": user_id},
    )
    await db().users.update_one({"_id": user["_id"]}, {"$set": {"stripeCustomerId": customer.id}})
    return customer.id


async def record_billing_transaction(
    user_id: str,
    amount_minor: int,
    description: str,
    event_id: str,
    currency: str = "eur",
) -> None:
    now = utc_now()
    code = currency.upper()
    await db().transactions.update_one(
        {"userId": user_id, "id": f"stripe-{event_id}"},
        {"$set": {
            "id": f"stripe-{event_id}",
            "userId": user_id,
            "date": now[:10],
            "type": "expense",
            "amountMinor": amount_minor,
            "baseAmountMinor": amount_minor,
            "currency": code,
            "baseCurrency": code,
            "accountId": "stripe",
            "description": description,
            "notes": "Stripe billing event",
            "tags": ["billing", "stripe"],
            "source": "manual",
            "excludedFromReports": True,
            "createdAt": now,
            "updatedAt": now,
            "deletedAt": None,
        }},
        upsert=True,
    )


@router.get("/plans")
async def list_plans(currency: str = "inr") -> dict:
    code = normalize_currency(currency)
    return {"currency": code, "plans": plan_catalog(code)}


@router.get("/methods")
async def list_methods(currency: str = "inr") -> dict:
    code = normalize_currency(currency)
    return {"currency": code, "methods": payment_methods(code)}


@router.post("/create-intent")
async def create_intent(payload: IntentRequest, user: dict = Depends(current_user)) -> dict:
    require_stripe()
    amount = payload.amountMinor
    if amount < 50 or amount > 500_000:
        raise HTTPException(status_code=400, detail="amountMinor must be between 50 and 500000.")
    customer = await customer_for(user["id"])
    intent = await run_in_threadpool(
        stripe.PaymentIntent.create,
        amount=amount,
        currency=payload.currency.lower(),
        customer=customer,
        automatic_payment_methods={"enabled": True},
        metadata={"userId": user["id"]},
    )
    return {
        "clientSecret": intent.client_secret,
        "paymentIntentId": intent.id,
        "amount": amount,
        "currency": payload.currency.lower(),
    }


@router.post("/create-checkout-session")
@router.post("/create-checkout")
async def create_checkout(payload: CheckoutRequest, user: dict = Depends(current_user)) -> dict:
    require_stripe()
    plan = PLAN_PRICES.get(payload.plan)
    if not plan:
        raise HTTPException(status_code=400, detail="Unknown plan.")
    customer = await customer_for(user["id"])
    fallback_success = f"{allowed_origins()[0]}/plan?checkout=success"
    success_url = safe_redirect(payload.successUrl, fallback_success)
    cancel_url = safe_redirect(payload.cancelUrl, f"{allowed_origins()[0]}/plan?checkout=cancelled")
    price_data: dict[str, Any] = {
        "currency": plan["currency"],
        "unit_amount": plan["amountMinor"],
        "product_data": {"name": plan["label"]},
    }
    kwargs: dict[str, Any] = {}
    if plan["mode"] == "subscription":
        price_data["recurring"] = {"interval": plan.get("interval", "month")}
        kwargs["subscription_data"] = {"metadata": {"userId": user["id"], "plan": payload.plan}}
    session = await run_in_threadpool(
        stripe.checkout.Session.create,
        customer=customer,
        mode=plan["mode"],
        line_items=[{"price_data": price_data, "quantity": 1}],
        success_url=success_url,
        cancel_url=cancel_url,
        allow_promotion_codes=True,
        metadata={"userId": user["id"], "plan": payload.plan},
        **kwargs,
    )
    return {"url": session.url, "sessionId": session.id}


@router.post("/portal")
async def create_portal(payload: PortalRequest, user: dict = Depends(current_user)) -> dict:
    require_stripe()
    record = await db().users.find_one({"_id": object_id(user["id"])})
    if not record:
        raise HTTPException(status_code=404, detail="Account not found.")
    if not record.get("stripeCustomerId"):
        raise HTTPException(status_code=400, detail="No Stripe customer exists for this account yet.")
    return_url = safe_redirect(payload.returnUrl, f"{allowed_origins()[0]}/plan")
    session = await run_in_threadpool(
        stripe.billing_portal.Session.create,
        customer=record["stripeCustomerId"],
        return_url=return_url,
    )
    return {"url": session.url}


@router.post("/webhook")
async def webhook(request: Request) -> dict:
    require_stripe()
    if not settings.stripe_webhook_secret:
        raise HTTPException(status_code=503, detail="Stripe webhook secret is not configured.")
    payload = await request.body()
    signature = request.headers.get("stripe-signature")
    if not signature:
        raise HTTPException(status_code=400, detail="Missing Stripe signature.")
    try:
        event = await run_in_threadpool(
            stripe.Webhook.construct_event,
            payload,
            signature,
            settings.stripe_webhook_secret,
        )
    except (ValueError, stripe.SignatureVerificationError) as error:
        raise HTTPException(status_code=400, detail=f"Webhook signature verification failed: {error}") from error

    if event["type"] == "checkout.session.completed":
        session = event["data"]["object"]
        metadata = session.get("metadata") or {}
        user_id = metadata.get("userId")
        plan_key = metadata.get("plan", "")
        membership = base_plan(plan_key)
        if user_id:
            if membership:
                await db().users.update_one(
                    {"_id": object_id(user_id)},
                    {"$set": {"plan": membership, "subscriptionStatus": "active"}},
                )
            plan_price = PLAN_PRICES.get(plan_key) or PLAN_PRICES.get(f"{membership}_monthly") or {}
            amount = session.get("amount_total") or plan_price.get("amountMinor", 0)
            label = membership or plan_key or "support"
            await record_billing_transaction(user_id, int(amount), f"DeAl payment — {label}", event["id"])
    elif event["type"] == "invoice.payment_succeeded":
        invoice = event["data"]["object"]
        record = await db().users.find_one({"stripeCustomerId": str(invoice.get("customer", ""))})
        if record:
            await db().users.update_one({"_id": record["_id"]}, {"$set": {"subscriptionStatus": "active"}})
            await record_billing_transaction(str(record["_id"]), int(invoice.get("amount_paid", 0)), "DeAl subscription invoice", event["id"])
    elif event["type"] == "payment_intent.succeeded":
        intent = event["data"]["object"]
        user_id = (intent.get("metadata") or {}).get("userId")
        if user_id:
            await record_billing_transaction(
                user_id,
                int(intent.get("amount_received") or intent.get("amount", 0)),
                "DeAl one-time payment",
                event["id"],
            )
    elif event["type"] == "invoice.payment_failed":
        invoice = event["data"]["object"]
        await db().users.update_one(
            {"stripeCustomerId": str(invoice.get("customer", ""))},
            {"$set": {"subscriptionStatus": "past_due"}},
        )

    return {"received": True}
