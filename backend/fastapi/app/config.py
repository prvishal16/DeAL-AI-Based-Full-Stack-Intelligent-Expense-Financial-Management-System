from __future__ import annotations

import math
import os
import re
from dataclasses import dataclass, field
from typing import Any, Callable, Mapping

DEFAULT_ACCESS_SECRET = "dev-access-secret-change-me"
DEFAULT_REFRESH_SECRET = "dev-refresh-secret-change-me"
DEFAULT_STRIPE_API_VERSION = "2026-12-16.endive"

PLAN_MEMBERSHIPS = ("pro", "plus")
PLAN_INTERVALS = {"MONTHLY": "monthly", "YEARLY": "yearly"}
PLAN_CURRENCIES = ("eur", "usd", "inr")
MAIL_PROVIDERS = ("none", "console", "smtp", "resend", "sendgrid")


class ConfigError(RuntimeError):
    pass


@dataclass
class RateLimitConfig:
    auth_max: float = 40
    auth_window_ms: float = 15 * 60 * 1000
    api_max: float = 300
    api_window_ms: float = 60 * 1000
    login_max_failures: float = 5
    login_lock_base_seconds: float = 30
    login_window_ms: float = 15 * 60 * 1000


@dataclass
class Config:
    node_env: str = "development"
    is_production: bool = False
    port: int = 8000
    version: str = "2.0.0"
    mongodb_uri: str = ""
    jwt_access_secret: str = DEFAULT_ACCESS_SECRET
    jwt_refresh_secret: str = DEFAULT_REFRESH_SECRET
    access_token_ttl_seconds: float = 900
    refresh_token_ttl_seconds: float = 7 * 86400
    jwt_issuer: str = "deal-api"
    jwt_audience: str = "deal-app"
    frontend_origins: list[str] = field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173"])
    cookie_domain: str | None = None
    stripe_secret_key: str = ""
    stripe_webhook_secret: str = ""
    stripe_api_version: str = DEFAULT_STRIPE_API_VERSION
    stripe_prices: dict[str, str] = field(default_factory=dict)
    stripe_automatic_tax: bool = False
    stripe_tax_id_collection: bool = False
    stripe_payment_method_types: list[str] = field(default_factory=list)
    past_due_grace_days: float = 3
    enforce_plans: bool = False
    admin_emails: set[str] = field(default_factory=set)
    comp_plans: dict[str, str] = field(default_factory=dict)
    mail_provider: str = "none"
    mail_from: str = "DeAl <no-reply@deal.local>"
    smtp_url: str = ""
    resend_api_key: str = ""
    sendgrid_api_key: str = ""
    google_client_id: str = ""
    rate_limit: RateLimitConfig = field(default_factory=RateLimitConfig)
    bcrypt_rounds: int = 12
    realtime_max_connections: int = 5
    realtime_ticket_ttl_seconds: float = 60
    metrics_token: str = ""
    alert_webhook_url: str = ""
    record_billing_in_ledger: bool = False


def plan_key(membership: str, interval_name: str, currency: str) -> str:
    return f"{membership}_{interval_name.lower()}_{currency.lower()}"


def _trim(env: Mapping[str, str], key: str) -> str:
    value = env.get(key)
    return value.strip() if isinstance(value, str) else ""


def _number(value: Any) -> float:
    if isinstance(value, bool):
        return 1.0 if value else 0.0
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip()
    if not text:
        return 0.0
    if re.fullmatch(r"[+-]?0[xX][0-9a-fA-F]+", text):
        return float(int(text, 16))
    if re.fullmatch(r"[+-]?0[bB][01]+", text):
        return float(int(text, 2))
    if re.fullmatch(r"[+-]?0[oO][0-7]+", text):
        return float(int(text, 8))
    if text in ("Infinity", "+Infinity"):
        return math.inf
    if text == "-Infinity":
        return -math.inf
    try:
        return float(text)
    except ValueError:
        return math.nan


def _number_env(env: Mapping[str, str], key: str, fallback: float) -> float:
    raw = env.get(key)
    if raw is None or str(raw).strip() == "":
        return fallback
    parsed = _number(raw)
    return parsed if math.isfinite(parsed) else fallback


def _bool_env(env: Mapping[str, str], key: str, fallback: bool = False) -> bool:
    raw = env.get(key)
    if raw is None or str(raw).strip() == "":
        return fallback
    return str(raw).strip().lower() in ("1", "true", "yes", "on")


def _csv(value: str | None) -> list[str]:
    return [item.strip() for item in (value or "").split(",") if item.strip()]


def _js_round(value: float) -> int:
    return int(math.floor(value + 0.5))


def _parse_duration_seconds(env: Mapping[str, str], days_key: str, raw_key: str, default_days: float) -> float:
    days = _trim(env, days_key)
    if days:
        return max(1, _js_round(_number_env(env, days_key, default_days) * 86400))
    raw = _trim(env, raw_key)
    if raw:
        match = re.fullmatch(r"(\d+)\s*([smhd]?)", raw, re.IGNORECASE)
        if match:
            value = float(match.group(1))
            unit = match.group(2).lower()
            if unit == "s":
                return value
            if unit == "m":
                return value * 60
            if unit == "h":
                return value * 3600
            return value * 86400
    return default_days * 86400


def _parse_access_seconds(env: Mapping[str, str]) -> float:
    minutes = _trim(env, "JWT_ACCESS_EXPIRES_MINUTES")
    if minutes:
        return max(1, _js_round(_number_env(env, "JWT_ACCESS_EXPIRES_MINUTES", 15) * 60))
    raw = _trim(env, "JWT_ACCESS_EXPIRES")
    if raw:
        match = re.fullmatch(r"(\d+)\s*([smhd]?)", raw, re.IGNORECASE)
        if match:
            value = float(match.group(1))
            unit = match.group(2).lower()
            if unit == "s":
                return value
            if unit == "d":
                return value * 86400
            if unit == "h":
                return value * 3600
            return value * 60
    return 15 * 60


def _parse_refresh_seconds(env: Mapping[str, str]) -> float:
    return _parse_duration_seconds(env, "JWT_REFRESH_EXPIRES_DAYS", "JWT_REFRESH_EXPIRES", 7)


def _parse_comp_plans(raw: str | None, admin_emails: set[str]) -> dict[str, str]:
    plans: dict[str, str] = {email: "plus" for email in admin_emails}
    for entry in _csv(raw):
        parts = [part.strip().lower() for part in entry.split(":")]
        email = parts[0] if parts else ""
        plan = parts[1] if len(parts) > 1 else ""
        if email and plan in ("pro", "plus"):
            plans[email] = plan
    return plans


def load_config(env: Mapping[str, str] | None = None, silent: bool = False) -> Config:
    source: Mapping[str, str] = os.environ if env is None else env
    node_env = _trim(source, "NODE_ENV") or "development"
    is_production = node_env == "production"

    jwt_access_secret = _trim(source, "JWT_ACCESS_SECRET") or ("" if is_production else DEFAULT_ACCESS_SECRET)
    jwt_refresh_secret = _trim(source, "JWT_REFRESH_SECRET") or ("" if is_production else DEFAULT_REFRESH_SECRET)

    mail_provider_raw = _trim(source, "MAIL_PROVIDER").lower() or "none"
    mail_provider = mail_provider_raw if mail_provider_raw in MAIL_PROVIDERS else "none"

    frontend_raw = source.get("FRONTEND_URL") or "http://localhost:5173"
    frontend_origins = [origin[:-1] if origin.endswith("/") else origin for origin in _csv(frontend_raw)]
    if not is_production:
        for origin in ("http://localhost:5173", "http://127.0.0.1:5173"):
            if origin not in frontend_origins:
                frontend_origins.append(origin)
    deduped_origins: list[str] = []
    for origin in frontend_origins:
        if origin not in deduped_origins:
            deduped_origins.append(origin)

    admin_emails = {email.lower() for email in _csv(source.get("ADMIN_EMAILS"))}
    comp_plans = _parse_comp_plans(source.get("COMP_PLANS"), admin_emails)

    stripe_prices: dict[str, str] = {}
    for membership in PLAN_MEMBERSHIPS:
        for interval_upper, interval_name in PLAN_INTERVALS.items():
            for currency in PLAN_CURRENCIES:
                key = f"STRIPE_PRICE_{membership.upper()}_{interval_upper}_{currency.upper()}"
                price_id = _trim(source, key)
                if price_id:
                    stripe_prices[plan_key(membership, interval_name, currency)] = price_id

    config = Config(
        node_env=node_env,
        is_production=is_production,
        port=int(_number_env(source, "PORT", 8000)),
        version=_trim(source, "APP_VERSION") or "2.0.0",
        mongodb_uri=_trim(source, "MONGODB_URI"),
        jwt_access_secret=jwt_access_secret,
        jwt_refresh_secret=jwt_refresh_secret,
        access_token_ttl_seconds=_parse_access_seconds(source),
        refresh_token_ttl_seconds=_parse_refresh_seconds(source),
        jwt_issuer=_trim(source, "JWT_ISSUER") or "deal-api",
        jwt_audience=_trim(source, "JWT_AUDIENCE") or "deal-app",
        frontend_origins=deduped_origins,
        cookie_domain=_trim(source, "COOKIE_DOMAIN") or None,
        stripe_secret_key=_trim(source, "STRIPE_SECRET_KEY"),
        stripe_webhook_secret=_trim(source, "STRIPE_WEBHOOK_SECRET"),
        stripe_api_version=_trim(source, "STRIPE_API_VERSION") or DEFAULT_STRIPE_API_VERSION,
        stripe_prices=stripe_prices,
        stripe_automatic_tax=_bool_env(source, "STRIPE_AUTOMATIC_TAX"),
        stripe_tax_id_collection=_bool_env(source, "STRIPE_TAX_ID_COLLECTION"),
        stripe_payment_method_types=_csv(source.get("STRIPE_PAYMENT_METHOD_TYPES")),
        past_due_grace_days=_number_env(source, "PAST_DUE_GRACE_DAYS", 3),
        enforce_plans=_bool_env(source, "ENFORCE_PLANS"),
        admin_emails=admin_emails,
        comp_plans=comp_plans,
        mail_provider=mail_provider,
        mail_from=_trim(source, "MAIL_FROM") or "DeAl <no-reply@deal.local>",
        smtp_url=_trim(source, "SMTP_URL"),
        resend_api_key=_trim(source, "RESEND_API_KEY"),
        sendgrid_api_key=_trim(source, "SENDGRID_API_KEY"),
        google_client_id=_trim(source, "GOOGLE_CLIENT_ID"),
        rate_limit=RateLimitConfig(
            auth_max=_number_env(source, "RATE_LIMIT_AUTH_MAX", 40),
            auth_window_ms=_number_env(source, "RATE_LIMIT_AUTH_WINDOW_MS", 15 * 60 * 1000),
            api_max=_number_env(source, "RATE_LIMIT_API_MAX", 300),
            api_window_ms=_number_env(source, "RATE_LIMIT_API_WINDOW_MS", 60 * 1000),
            login_max_failures=_number_env(source, "LOGIN_MAX_FAILURES", 5),
            login_lock_base_seconds=_number_env(source, "LOGIN_LOCK_BASE_SECONDS", 30),
            login_window_ms=_number_env(source, "LOGIN_WINDOW_MS", 15 * 60 * 1000),
        ),
        bcrypt_rounds=min(
            15,
            max(4, _js_round(_number_env(source, "BCRYPT_ROUNDS", 4 if node_env == "test" else 12))),
        ),
        realtime_max_connections=int(_number_env(source, "REALTIME_MAX_CONNECTIONS", 5)),
        realtime_ticket_ttl_seconds=_number_env(source, "REALTIME_TICKET_TTL_SECONDS", 60),
        metrics_token=_trim(source, "METRICS_TOKEN"),
        alert_webhook_url=_trim(source, "ALERT_WEBHOOK_URL"),
        record_billing_in_ledger=_bool_env(source, "RECORD_BILLING_IN_LEDGER"),
    )

    validate_config(config, (lambda _message: None) if silent else (lambda message: print(message)))
    return config


def validate_config(config: Config, warn: Callable[[str], None] = print) -> None:
    def fail(message: str) -> None:
        raise ConfigError(f"[deal-api] configuration error: {message}")

    if config.is_production:
        if not config.mongodb_uri:
            fail("MONGODB_URI is required in production.")
        if not config.jwt_access_secret or config.jwt_access_secret == DEFAULT_ACCESS_SECRET:
            fail("JWT_ACCESS_SECRET must be set in production.")
        if not config.jwt_refresh_secret or config.jwt_refresh_secret == DEFAULT_REFRESH_SECRET:
            fail("JWT_REFRESH_SECRET must be set in production.")
        if len(config.jwt_access_secret.encode("utf-8")) < 32:
            fail("JWT_ACCESS_SECRET must be at least 32 bytes in production.")
        if len(config.jwt_refresh_secret.encode("utf-8")) < 32:
            fail("JWT_REFRESH_SECRET must be at least 32 bytes in production.")
        if config.jwt_access_secret == config.jwt_refresh_secret:
            fail("JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be different.")

    if config.stripe_secret_key.startswith("sk_live_") and not config.is_production:
        fail("A live Stripe key (sk_live_) is refused outside NODE_ENV=production.")
    if config.stripe_secret_key.startswith("sk_test_") and config.is_production:
        warn("[deal-api] Stripe is running with a TEST key in production.")
    if config.stripe_secret_key and not config.stripe_webhook_secret:
        fail("STRIPE_WEBHOOK_SECRET is required when Stripe payments are enabled.")
    if not config.stripe_secret_key:
        warn("[deal-api] STRIPE_SECRET_KEY is empty. Payment endpoints return 503 PAYMENTS_NOT_CONFIGURED.")
    if not config.mongodb_uri and not config.is_production:
        warn("[deal-api] MONGODB_URI is empty. Database endpoints will fail until it is configured.")


def stripe_mode(config: Config) -> str:
    if not config.stripe_secret_key:
        return "none"
    return "live" if config.stripe_secret_key.startswith("sk_live_") else "test"


settings: Config | None = None


def get_config() -> Config:
    global settings
    if settings is None:
        settings = load_config()
    return settings


def allowed_origins() -> list[str]:
    return get_config().frontend_origins


settings = load_config()
