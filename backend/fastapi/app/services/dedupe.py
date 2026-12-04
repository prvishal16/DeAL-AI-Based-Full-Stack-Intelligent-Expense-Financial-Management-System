import unicodedata
import re

STOPWORDS = {
    "und", "der", "die", "das", "von", "bei", "mit", "fur", "fuer", "the", "and", "payment", "zahlung",
    "kartenzahlung", "lastschrift", "uberweisung", "ueberweisung", "gutschrift", "pos", "visa", "mastercard",
}


def normalize_text(value: str) -> str:
    decomposed = unicodedata.normalize("NFD", value.lower())
    stripped = "".join(char for char in decomposed if unicodedata.category(char) != "Mn")
    stripped = stripped.replace("ß", "ss")
    stripped = re.sub(r"[^a-z0-9\u0900-\u097f]+", " ", stripped)
    return re.sub(r"\s+", " ", stripped).strip()


def hash_string(value: str) -> str:
    result = 2166136261
    for char in value:
        result ^= ord(char)
        result = (result * 16777619) & 0xFFFFFFFF
    return f"{result:08x}"


def build_import_hash(record: dict) -> str:
    entry_type = "income" if record.get("type") == "refund" else str(record.get("type", ""))
    normalized = normalize_text(f"{record.get('merchant', '')} {record.get('description', '')}")
    tokens = sorted(token for token in normalized.split(" ") if len(token) > 2 and token not in STOPWORDS)
    return hash_string("|".join([
        entry_type,
        str(record.get("date", "")),
        str(abs(int(record.get("amountMinor", 0) or 0))),
        str(record.get("accountId", "")).strip(),
        " ".join(tokens),
    ]))
