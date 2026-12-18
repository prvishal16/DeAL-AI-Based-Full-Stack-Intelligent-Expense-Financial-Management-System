from __future__ import annotations

import math
import re
from typing import Any, Iterable, Mapping

from .errors import ERROR_CODES, ApiError

MISSING = object()
MAX_DOCUMENT_BYTES = 64 * 1024
MAX_SAFE_INTEGER = 9007199254740991

SYNC_ENTITIES = (
    "transaction",
    "category",
    "account",
    "budget",
    "project",
    "recurring",
    "loan",
    "settings",
)
SYNC_ACTIONS = ("create", "update", "delete", "upsert")
SERVER_MANAGED_KEYS = ("userId", "_id", "__v", "entity", "deleted", "rev", "serverUpdatedAt")

Issue = dict[str, str]


def js_len(value: str) -> int:
    return len(value.encode("utf-16-le")) // 2


def received_type(value: Any) -> str:
    if value is MISSING:
        return "undefined"
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    return type(value).__name__


def child_path(base: str, key: str) -> str:
    return f"{base}.{key}" if base else key


class Field:
    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        raise NotImplementedError


class StringField(Field):
    def __init__(
        self,
        min_len: int | None = None,
        max_len: int | None = None,
        pattern: str | None = None,
        pattern_message: str | None = None,
    ) -> None:
        self.min_len = min_len
        self.max_len = max_len
        self.pattern = pattern
        self.pattern_message = pattern_message

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is MISSING or not isinstance(value, str):
            issues.append(
                {"path": path, "message": f"Invalid input: expected string, received {received_type(value)}"}
            )
            return False, None
        length = js_len(value)
        if self.min_len is not None and length < self.min_len:
            issues.append(
                {"path": path, "message": f"Too small: expected string to have >={self.min_len} characters"}
            )
            return False, None
        if self.max_len is not None and length > self.max_len:
            issues.append({"path": path, "message": f"Too big: expected string to have <={self.max_len} characters"})
            return False, None
        if self.pattern is not None and re.fullmatch(self.pattern, value) is None:
            message = self.pattern_message or f"Invalid string: must match pattern /{self.pattern}/"
            issues.append({"path": path, "message": message})
            return False, None
        return True, value


class IntField(Field):
    def __init__(
        self,
        positive: bool = False,
        nonnegative: bool = False,
        min_value: int | None = None,
        max_value: int | None = None,
    ) -> None:
        self.positive = positive
        self.nonnegative = nonnegative
        self.min_value = min_value
        self.max_value = max_value

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            issues.append({"path": path, "message": f"Invalid input: expected int, received {received_type(value)}"})
            return False, None
        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            label = "NaN" if math.isnan(value) else ("Infinity" if value > 0 else "-Infinity")
            issues.append({"path": path, "message": f"Invalid input: expected int, received {label}"})
            return False, None
        if isinstance(value, float) and not value.is_integer():
            issues.append({"path": path, "message": "Invalid input: expected int, received number"})
            return False, None
        number = int(value)
        if abs(number) > MAX_SAFE_INTEGER:
            issues.append({"path": path, "message": "Invalid input: expected int, received number"})
            return False, None
        lower = self.min_value
        if self.positive:
            lower = 1 if lower is None else max(lower, 1)
        if self.nonnegative:
            lower = 0 if lower is None else max(lower, 0)
        if lower is not None and number < lower:
            operator = ">" if (self.positive and lower == 1 and self.min_value is None) else ">="
            issues.append({"path": path, "message": f"Too small: expected number to be {operator}{lower}"})
            return False, None
        upper = MAX_SAFE_INTEGER if self.max_value is None else min(self.max_value, MAX_SAFE_INTEGER)
        if number > upper:
            issues.append({"path": path, "message": f"Too big: expected number to be <={upper}"})
            return False, None
        return True, number


class NumberField(Field):
    def __init__(self, finite: bool = True) -> None:
        self.finite = finite

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            issues.append({"path": path, "message": f"Invalid input: expected number, received {received_type(value)}"})
            return False, None
        if isinstance(value, float) and (math.isnan(value) or math.isinf(value)):
            if not self.finite:
                return True, value
            label = "NaN" if math.isnan(value) else ("Infinity" if value > 0 else "-Infinity")
            issues.append({"path": path, "message": f"Invalid input: expected number, received {label}"})
            return False, None
        return True, value


class BoolField(Field):
    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if not isinstance(value, bool):
            issues.append({"path": path, "message": f"Invalid input: expected boolean, received {received_type(value)}"})
            return False, None
        return True, value


class EnumField(Field):
    def __init__(self, values: Iterable[str]) -> None:
        self.values = tuple(values)

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if not isinstance(value, str) or value not in self.values:
            options = "|".join(f'"{item}"' for item in self.values)
            issues.append({"path": path, "message": f"Invalid option: expected one of {options}"})
            return False, None
        return True, value


class LiteralField(Field):
    def __init__(self, literal: str) -> None:
        self.literal = literal

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if not isinstance(value, str) or value != self.literal:
            issues.append({"path": path, "message": f'Invalid input: expected "{self.literal}"'})
            return False, None
        return True, value


class NullableField(Field):
    def __init__(self, inner: Field) -> None:
        self.inner = inner

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is None:
            return True, None
        return self.inner.parse(value, path, issues)


class OptionalField(Field):
    def __init__(self, inner: Field) -> None:
        self.inner = inner

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is MISSING:
            return True, MISSING
        return self.inner.parse(value, path, issues)


class ArrayField(Field):
    def __init__(self, inner: Field, min_len: int | None = None, max_len: int | None = None) -> None:
        self.inner = inner
        self.min_len = min_len
        self.max_len = max_len

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is MISSING or not isinstance(value, list):
            issues.append({"path": path, "message": f"Invalid input: expected array, received {received_type(value)}"})
            return False, None
        if self.min_len is not None and len(value) < self.min_len:
            issues.append({"path": path, "message": f"Too small: expected array to have >={self.min_len} items"})
            return False, None
        if self.max_len is not None and len(value) > self.max_len:
            issues.append({"path": path, "message": f"Too big: expected array to have <={self.max_len} items"})
            return False, None
        output: list[Any] = []
        ok = True
        for index, item in enumerate(value):
            item_ok, parsed = self.inner.parse(item, child_path(path, str(index)), issues)
            if not item_ok:
                ok = False
            else:
                output.append(parsed)
        return ok, output


class RecordField(Field):
    """Schema for objects with arbitrary keys and values."""

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is MISSING or not isinstance(value, dict):
            issues.append({"path": path, "message": f"Invalid input: expected record, received {received_type(value)}"})
            return False, None
        return True, dict(value)


class StrictObject(Field):
    def __init__(self, fields: Mapping[str, Field]) -> None:
        self.fields = dict(fields)

    def parse(self, value: Any, path: str, issues: list[Issue]) -> tuple[bool, Any]:
        if value is MISSING or not isinstance(value, dict):
            issues.append({"path": path, "message": f"Invalid input: expected object, received {received_type(value)}"})
            return False, None
        ok = True
        output: dict[str, Any] = {}
        for key, field in self.fields.items():
            field_value = value[key] if key in value else MISSING
            field_ok, parsed = field.parse(field_value, child_path(path, key), issues)
            if not field_ok:
                ok = False
            elif parsed is not MISSING:
                output[key] = parsed
        for key in value:
            if key not in self.fields:
                ok = False
                issues.append({"path": child_path(path, key), "message": f'Unrecognized key: "{key}"'})
        return ok, output


def optional(field: Field) -> OptionalField:
    return OptionalField(field)


def strict_object(fields: Mapping[str, Field]) -> StrictObject:
    return StrictObject(fields)


def parse_with(schema: Field, value: Any) -> tuple[bool, Any, list[Issue]]:
    issues: list[Issue] = []
    ok, parsed = schema.parse(value, "", issues)
    return ok, parsed, issues[:20]


ZOD_UNDEFINED = object()


def parse_strict(schema: Field, raw: Any, message: str = "Validation failed.") -> Any:
    value = {} if raw is None else raw
    ok, parsed, issues = parse_with(schema, value)
    if not ok:
        raise ApiError(400, ERROR_CODES.VALIDATION_FAILED, message, {"issues": issues})
    return parsed


iso_date = StringField(min_len=1, max_len=40)
short_text = StringField(max_len=200)
medium_text = StringField(max_len=1000)
long_text = StringField(max_len=5000)
id_string = StringField(min_len=1, max_len=120)
currency_code = StringField(pattern="[A-Za-z]{3}", pattern_message="Expected a 3-letter currency code.")
safe_int = IntField()
safe_positive_int = IntField(positive=True)
non_negative_int = IntField(nonnegative=True)

split_schema = strict_object(
    {
        "id": id_string,
        "categoryId": id_string,
        "amountMinor": safe_int,
        "note": optional(StringField(max_len=500)),
    }
)

receipt_item_schema = strict_object(
    {
        "id": id_string,
        "description": StringField(max_len=500),
        "originalDescription": optional(StringField(max_len=500)),
        "quantity": optional(NumberField()),
        "unitPriceMinor": optional(safe_int),
        "amountMinor": safe_int,
        "vatRate": optional(NumberField()),
        "vatCode": optional(StringField(max_len=20)),
        "taxClass": optional(StringField(max_len=50)),
        "categoryId": optional(id_string),
        "confidence": optional(NumberField()),
        "kind": optional(EnumField(("product", "discount", "deposit", "fee"))),
        "originalText": optional(StringField(max_len=1000)),
        "sortOrder": optional(NumberField()),
    }
)

_common = {
    "id": optional(id_string),
    "createdAt": optional(iso_date),
    "updatedAt": optional(iso_date),
}

transaction_schema = strict_object(
    {
        **_common,
        "type": EnumField(("expense", "income", "transfer", "refund")),
        "date": iso_date,
        "time": optional(StringField(max_len=20)),
        "month": optional(StringField(max_len=20)),
        "amountMinor": safe_int,
        "currency": optional(currency_code),
        "exchangeRate": optional(NumberField()),
        "baseAmountMinor": optional(safe_int),
        "baseCurrency": optional(currency_code),
        "accountId": optional(id_string),
        "toAccountId": optional(id_string),
        "categoryId": optional(id_string),
        "projectId": optional(id_string),
        "merchant": optional(short_text),
        "merchantRaw": optional(short_text),
        "description": medium_text,
        "originalDateText": optional(StringField(max_len=100)),
        "documentLanguage": optional(StringField(max_len=20)),
        "notes": optional(long_text),
        "tags": optional(ArrayField(StringField(max_len=100), max_len=50)),
        "paymentMethod": optional(StringField(max_len=100)),
        "vatRate": optional(NumberField()),
        "vatAmountMinor": optional(safe_int),
        "splits": optional(ArrayField(split_schema, max_len=50)),
        "items": optional(ArrayField(receipt_item_schema, max_len=500)),
        "documentId": optional(id_string),
        "refundOfId": optional(id_string),
        "recurringId": optional(id_string),
        "loanId": optional(id_string),
        "installmentNumber": optional(NumberField()),
        "excludedFromReports": optional(BoolField()),
        "cleared": optional(BoolField()),
        "source": optional(EnumField(("manual", "receipt", "import", "recurring", "loan"))),
        "payer": optional(short_text),
        "importHash": optional(StringField(max_len=128)),
        "syncedToCloud": optional(BoolField()),
        "cloudId": optional(StringField(max_len=120)),
        "deletedAt": optional(NullableField(StringField(max_len=40))),
    }
)

account_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "type": EnumField(("bank", "cash", "savings", "credit", "investment", "other")),
        "openingBalanceMinor": safe_int,
        "color": StringField(max_len=50),
        "archived": BoolField(),
        "notes": optional(long_text),
    }
)

category_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "type": EnumField(("expense", "income")),
        "group": StringField(max_len=100),
        "icon": StringField(max_len=100),
        "color": StringField(max_len=50),
        "keywords": ArrayField(StringField(max_len=100), max_len=100),
        "archived": BoolField(),
        "isSeed": BoolField(),
    }
)

budget_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "scope": EnumField(("overall", "category")),
        "categoryId": optional(id_string),
        "amountMinor": non_negative_int,
        "period": EnumField(("month", "range")),
        "month": optional(StringField(max_len=20)),
        "startDate": optional(iso_date),
        "endDate": optional(iso_date),
        "rollover": BoolField(),
    }
)

project_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "description": optional(long_text),
        "kind": EnumField(("project", "savings")),
        "targetMinor": non_negative_int,
        "currency": currency_code,
        "color": StringField(max_len=50),
        "status": EnumField(("active", "completed", "archived")),
        "startDate": optional(iso_date),
        "endDate": optional(iso_date),
    }
)

recurring_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "kind": EnumField(("rent", "bill", "subscription", "income", "other")),
        "amountMinor": safe_positive_int,
        "currency": currency_code,
        "exchangeRate": NumberField(),
        "baseAmountMinor": safe_positive_int,
        "categoryId": id_string,
        "accountId": id_string,
        "paymentMethod": optional(StringField(max_len=100)),
        "frequency": EnumField(("weekly", "monthly", "quarterly", "yearly")),
        "interval": IntField(positive=True, max_value=1000),
        "nextDueDate": iso_date,
        "startDate": iso_date,
        "endDate": optional(iso_date),
        "active": BoolField(),
        "autoPost": BoolField(),
        "merchant": optional(short_text),
        "notes": optional(long_text),
        "lastPaidDate": optional(iso_date),
        "lastTransactionId": optional(id_string),
        "snoozedUntil": optional(iso_date),
        "skippedDates": optional(ArrayField(iso_date, max_len=200)),
    }
)

loan_schema = strict_object(
    {
        **_common,
        "name": StringField(min_len=1, max_len=200),
        "lender": optional(short_text),
        "principalMinor": safe_positive_int,
        "annualRate": NumberField(),
        "termMonths": IntField(positive=True, max_value=1200),
        "startDate": iso_date,
        "monthlyPaymentMinor": optional(safe_int),
        "accountId": id_string,
        "categoryId": id_string,
        "paidInstallments": ArrayField(IntField(nonnegative=True), max_len=2000),
        "includeInNetWorth": BoolField(),
        "archived": BoolField(),
        "notes": optional(long_text),
    }
)

settings_schema = strict_object(
    {
        **_common,
        "id": optional(LiteralField("app")),
        "baseCurrency": currency_code,
        "secondaryCurrency": currency_code,
        "extraCurrencies": ArrayField(currency_code, max_len=20),
        "theme": EnumField(("system", "light", "dark")),
        "tickerDirection": EnumField(("ltr", "rtl", "off")),
        "currencyFormat": EnumField(("locale", "international")),
        "ocrLanguages": ArrayField(StringField(max_len=20), max_len=20),
        "autoDetectDocumentLanguage": BoolField(),
        "dateFormat": EnumField(("locale", "dmy", "mdy", "iso")),
        "weekStartsOn": EnumField(("monday", "sunday")),
        "timeZone": StringField(max_len=100),
        "customPaymentMethods": ArrayField(StringField(max_len=100), max_len=50),
        "hiddenPaymentMethods": ArrayField(StringField(max_len=100), max_len=50),
        "trashRetentionDays": IntField(nonnegative=True, max_value=3650),
        "pinHash": optional(StringField(max_len=500)),
        "pinSalt": optional(StringField(max_len=500)),
        "lastBackupAt": optional(StringField(max_len=40)),
        "backupReminderDays": IntField(nonnegative=True, max_value=3650),
        "onboarded": BoolField(),
        "displayName": optional(short_text),
        "autoPostRecurring": BoolField(),
        "defaultAccountId": optional(id_string),
    }
)

ENTITY_SCHEMAS: dict[str, StrictObject] = {
    "transaction": transaction_schema,
    "category": category_schema,
    "account": account_schema,
    "budget": budget_schema,
    "project": project_schema,
    "recurring": recurring_schema,
    "loan": loan_schema,
    "settings": settings_schema,
}

sync_change_schema = strict_object(
    {
        "entity": EnumField(SYNC_ENTITIES),
        "entityId": id_string,
        "action": EnumField(SYNC_ACTIONS),
        "payload": optional(RecordField()),
        "timestamp": optional(StringField(max_len=40)),
        "updatedAt": optional(StringField(max_len=40)),
        "deletedAt": optional(NullableField(StringField(max_len=40))),
        "baseRev": optional(IntField(nonnegative=True)),
    }
)

sync_batch_schema = strict_object({"changes": ArrayField(sync_change_schema, max_len=500)})

register_schema = strict_object(
    {
        "name": StringField(max_len=300),
        "email": StringField(max_len=400),
        "password": StringField(max_len=400),
    }
)

login_schema = strict_object(
    {
        "email": StringField(min_len=1, max_len=400),
        "password": StringField(min_len=1, max_len=400),
    }
)

token_schema = strict_object({"token": StringField(max_len=400)})
reset_request_schema = strict_object({"email": StringField(max_len=400)})
reset_confirm_schema = strict_object(
    {
        "token": StringField(min_len=1, max_len=400),
        "password": StringField(max_len=400),
    }
)
google_schema = strict_object({"idToken": StringField(min_len=10, max_len=4096)})

checkout_schema = strict_object(
    {
        "plan": StringField(min_len=1, max_len=80),
        "successUrl": optional(StringField(max_len=2048)),
        "cancelUrl": optional(StringField(max_len=2048)),
        "currency": optional(StringField(max_len=10)),
    }
)
confirm_session_schema = strict_object({"sessionId": StringField(min_len=4, max_len=300)})
portal_schema = strict_object({"returnUrl": optional(StringField(max_len=2048))})


def strip_server_managed(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {}
    copy = dict(payload)
    for key in SERVER_MANAGED_KEYS:
        copy.pop(key, None)
    return copy
