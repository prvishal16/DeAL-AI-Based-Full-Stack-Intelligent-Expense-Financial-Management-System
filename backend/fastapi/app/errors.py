from __future__ import annotations

from typing import Any


class ERROR_CODES:
    AUTH_INVALID = "AUTH_INVALID"
    AUTH_EXPIRED = "AUTH_EXPIRED"
    AUTH_REQUIRED = "AUTH_REQUIRED"
    FORBIDDEN = "FORBIDDEN"
    CSRF_FAILED = "CSRF_FAILED"
    RATE_LIMITED = "RATE_LIMITED"
    VALIDATION_FAILED = "VALIDATION_FAILED"
    NOT_FOUND = "NOT_FOUND"
    CONFLICT = "CONFLICT"
    PAYLOAD_TOO_LARGE = "PAYLOAD_TOO_LARGE"
    PLAN_REQUIRED = "PLAN_REQUIRED"
    PAYMENTS_NOT_CONFIGURED = "PAYMENTS_NOT_CONFIGURED"
    ALREADY_SUBSCRIBED = "ALREADY_SUBSCRIBED"
    NO_STRIPE_CUSTOMER = "NO_STRIPE_CUSTOMER"
    PAYMENT_PROVIDER_ERROR = "PAYMENT_PROVIDER_ERROR"
    WEBHOOK_SIGNATURE_INVALID = "WEBHOOK_SIGNATURE_INVALID"
    WEBHOOK_PROCESSING_FAILED = "WEBHOOK_PROCESSING_FAILED"
    MAIL_NOT_CONFIGURED = "MAIL_NOT_CONFIGURED"
    GOOGLE_NOT_CONFIGURED = "GOOGLE_NOT_CONFIGURED"
    SERVICE_UNAVAILABLE = "SERVICE_UNAVAILABLE"
    INTERNAL = "INTERNAL"


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, details: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.details = details


def envelope(code: str, message: str, request_id: str, details: Any = None) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message, "requestId": request_id}
    if details is not None:
        error["details"] = details
    return {"error": error}


def auth_invalid(message: str = "Session expired or invalid.") -> ApiError:
    return ApiError(401, ERROR_CODES.AUTH_INVALID, message)


def auth_expired(message: str = "Session expired or invalid.") -> ApiError:
    return ApiError(401, ERROR_CODES.AUTH_EXPIRED, message)


def auth_required(message: str = "Authentication required.") -> ApiError:
    return ApiError(401, ERROR_CODES.AUTH_REQUIRED, message)


def forbidden(message: str = "You do not have access to this resource.") -> ApiError:
    return ApiError(403, ERROR_CODES.FORBIDDEN, message)


def validation(message: str = "Request validation failed.", details: Any = None) -> ApiError:
    return ApiError(400, ERROR_CODES.VALIDATION_FAILED, message, details)


def not_found(message: str = "Resource not found.") -> ApiError:
    return ApiError(404, ERROR_CODES.NOT_FOUND, message)


def conflict(message: str = "Resource conflict.", details: Any = None) -> ApiError:
    return ApiError(409, ERROR_CODES.CONFLICT, message, details)


def rate_limited(message: str = "Too many requests. Try again later.", details: Any = None) -> ApiError:
    return ApiError(429, ERROR_CODES.RATE_LIMITED, message, details)


def too_large(message: str = "Payload is too large.", details: Any = None) -> ApiError:
    return ApiError(413, ERROR_CODES.PAYLOAD_TOO_LARGE, message, details)


def plan_required(plan: str) -> ApiError:
    return ApiError(
        403,
        ERROR_CODES.PLAN_REQUIRED,
        f"This feature requires the {plan} plan.",
        {"requiredPlan": plan},
    )


def payments_not_configured() -> ApiError:
    return ApiError(503, ERROR_CODES.PAYMENTS_NOT_CONFIGURED, "Payments are not configured on this server.")


def mail_not_configured() -> ApiError:
    return ApiError(503, ERROR_CODES.MAIL_NOT_CONFIGURED, "Email delivery is not configured on this server.")


def google_not_configured() -> ApiError:
    return ApiError(503, ERROR_CODES.GOOGLE_NOT_CONFIGURED, "Google sign-in is not configured on this server.")


def service_unavailable(message: str = "The cloud database is unavailable.") -> ApiError:
    return ApiError(503, ERROR_CODES.SERVICE_UNAVAILABLE, message)


def internal(message: str = "Internal server error.") -> ApiError:
    return ApiError(500, ERROR_CODES.INTERNAL, message)
