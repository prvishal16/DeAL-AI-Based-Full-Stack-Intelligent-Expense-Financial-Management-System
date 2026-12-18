from __future__ import annotations

import re
import struct
import unicodedata
from typing import Any

STOPWORDS = {
    "und",
    "der",
    "die",
    "das",
    "von",
    "bei",
    "mit",
    "fur",
    "fuer",
    "the",
    "and",
    "payment",
    "zahlung",
    "kartenzahlung",
    "lastschrift",
    "uberweisung",
    "ueberweisung",
    "gutschrift",
    "pos",
    "visa",
    "mastercard",
}

NON_WORD = re.compile(r"[^a-z0-9\u0900-\u097f]+")


def normalize_text(value: str) -> str:
    text = value.lower()
    text = unicodedata.normalize("NFD", text)
    text = re.sub(r"[\u0300-\u036f]", "", text)
    text = text.replace("ß", "ss")
    text = NON_WORD.sub(" ", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


def _hash_string(value: str) -> str:
    units = struct.unpack(f"<{len(value.encode('utf-16-le')) // 2}H", value.encode("utf-16-le"))
    hashed = 2166136261
    for unit in units:
        hashed ^= unit
        hashed = (hashed * 16777619) & 0xFFFFFFFF
    return f"{hashed:08x}"


def _js_string(value: Any) -> str:
    if value is None:
        return ""
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def _bp(value: Any) -> str:
    return "" if value is None else _js_string(value)


def build_import_hash(record: dict[str, Any]) -> str:
    entry_type = "income" if record.get("type") == "refund" else _bp(record.get("type"))
    merchant = record.get("merchant") if isinstance(record.get("merchant"), str) else ""
    description = record.get("description") if isinstance(record.get("description"), str) else ""
    tokens = [
        token
        for token in normalize_text(f"{merchant} {description}").split(" ")
        if len(token) > 2 and token not in STOPWORDS
    ]
    normalized = " ".join(sorted(tokens))
    amount_raw = record.get("amountMinor", 0)
    try:
        amount_number = abs(float(amount_raw if amount_raw is not None else 0))
        amount = str(int(amount_number)) if amount_number.is_integer() else str(amount_number)
    except (TypeError, ValueError):
        amount = "0"
    account_id = _bp(record.get("accountId")).strip()
    date = _bp(record.get("date"))
    return _hash_string("|".join([entry_type, date, amount, account_id, normalized]))
