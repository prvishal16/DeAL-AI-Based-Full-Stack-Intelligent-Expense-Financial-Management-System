from __future__ import annotations

import io
import os
import re
import time
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from motor.motor_asyncio import AsyncIOMotorDatabase
from pydantic import BaseModel, Field

from ..database import database
from ..security import current_user

router = APIRouter(prefix="/ml", tags=["ml"])

MODEL_ROOT = Path(__file__).resolve().parents[2] / "models"
DEFAULT_OCR_MODEL = MODEL_ROOT / "receipt_ocr.onnx"

KEYWORD_CATEGORIES: dict[str, tuple[str, ...]] = {
    "Groceries": ("grocery", "supermarket", "mart", "vegetable", "fruit", "milk", "bread"),
    "Dining": ("restaurant", "cafe", "coffee", "pizza", "burger", "food", "dine", "swiggy", "zomato"),
    "Transport": ("fuel", "petrol", "diesel", "uber", "ola", "taxi", "metro", "bus", "parking"),
    "Shopping": ("amazon", "flipkart", "mall", "store", "shop", "clothing", "electronics"),
    "Utilities": ("electricity", "water", "gas", "internet", "broadband", "mobile", "recharge"),
    "Health": ("pharmacy", "hospital", "clinic", "doctor", "medical", "medicine"),
    "Entertainment": ("netflix", "spotify", "movie", "cinema", "game", "subscription"),
    "Travel": ("hotel", "flight", "train", "ticket", "booking", "airbnb"),
    "Education": ("school", "college", "course", "tuition", "book", "udemy"),
}


def db() -> AsyncIOMotorDatabase:
    try:
        return database()
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail="Cloud database is not configured.") from error


def _normalize(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def _keyword_score(text: str, keywords: list[str]) -> float:
    tokens = set(_normalize(text).split())
    score = 0.0
    for keyword in keywords:
        normalized = _normalize(keyword)
        if not normalized:
            continue
        if normalized in text:
            score += 2.0
        elif set(normalized.split()) & tokens:
            score += 1.0
    return score


class CategorizeRequest(BaseModel):
    merchant: str = ""
    description: str = ""
    amount: float | None = None
    categories: list[dict[str, Any]] = Field(default_factory=list)


@router.get("/health")
async def ml_health() -> dict[str, Any]:
    return {
        "service": "DeAl ML",
        "runtime": "python",
        "ocrModel": str(DEFAULT_OCR_MODEL),
        "ocrModelAvailable": DEFAULT_OCR_MODEL.is_file(),
        "endpoints": ["/ml/ocr/inference", "/ml/categorize", "/ml/analytics"],
    }


@router.get("/ocr/status")
async def ocr_status() -> dict[str, Any]:
    try:
        import onnxruntime  # noqa: F401

        runtime = "available"
    except Exception:
        runtime = "missing"
    try:
        import PIL  # noqa: F401

        image_runtime = "available"
    except Exception:
        image_runtime = "missing"
    return {
        "model": str(DEFAULT_OCR_MODEL),
        "available": DEFAULT_OCR_MODEL.is_file(),
        "onnxruntime": runtime,
        "pillow": image_runtime,
    }


def _load_session() -> Any:
    try:
        import onnxruntime as ort
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail="ONNX runtime is not installed. Install onnxruntime or use the browser scanner.",
        ) from error
    path = Path(os.environ.get("OCR_MODEL_PATH", DEFAULT_OCR_MODEL))
    if not path.is_file():
        raise HTTPException(
            status_code=503,
            detail="No OCR model is installed. Add models/receipt_ocr.onnx or use the browser scanner.",
        )
    try:
        return ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    except Exception as error:
        raise HTTPException(status_code=503, detail=f"OCR model could not be loaded: {error}") from error


def _preprocess(image_bytes: bytes, input_shape: list[Any]) -> Any:
    try:
        import numpy as np
        from PIL import Image
    except Exception as error:
        raise HTTPException(
            status_code=503,
            detail="Pillow and numpy are required for server OCR inference.",
        ) from error
    try:
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    except Exception as error:
        raise HTTPException(status_code=400, detail="Upload a valid image file.") from error

    height = input_shape[-2] if len(input_shape) >= 2 and isinstance(input_shape[-2], int) else 640
    width = input_shape[-1] if len(input_shape) >= 2 and isinstance(input_shape[-1], int) else 640
    if len(input_shape) == 4 and input_shape[-1] in (1, 3):
        height = input_shape[1] if isinstance(input_shape[1], int) else 640
        width = input_shape[2] if isinstance(input_shape[2], int) else 640
    elif len(input_shape) == 4 and input_shape[1] == 1:
        height = input_shape[2] if isinstance(input_shape[2], int) else 640
        width = input_shape[3] if isinstance(input_shape[3], int) else 640
    if len(input_shape) == 4 and input_shape[1] == 1:
        image = image.convert("L")
    resized = image.resize((width, height))
    array = np.asarray(resized, dtype=np.float32) / 255.0

    if len(input_shape) == 4 and input_shape[1] == 3:
        array = np.transpose(array, (2, 0, 1))
    elif len(input_shape) == 4 and input_shape[3] == 3:
        pass
    if array.ndim == 2:
        array = np.expand_dims(array, axis=0)
    if array.ndim == 3:
        array = np.expand_dims(array, axis=0)
    return array, width, height


@router.post("/ocr/inference")
async def ocr_inference(
    file: UploadFile = File(...),
    user: dict = Depends(current_user),
) -> dict[str, Any]:
    del user
    if file.content_type and not file.content_type.startswith("image/"):
        raise HTTPException(status_code=400, detail="Upload an image file.")
    image_bytes = await file.read()
    if not image_bytes:
        raise HTTPException(status_code=400, detail="The uploaded image is empty.")
    if len(image_bytes) > 12 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Images are limited to 12 MB.")

    session = _load_session()
    input_meta = session.get_inputs()[0]
    array, width, height = _preprocess(image_bytes, list(input_meta.shape))
    started = time.perf_counter()
    try:
        outputs = session.run(None, {input_meta.name: array})
    except Exception as error:
        raise HTTPException(status_code=500, detail=f"OCR inference failed: {error}") from error
    latency_ms = round((time.perf_counter() - started) * 1000, 2)

    summaries = []
    for meta, output in zip(session.get_outputs(), outputs):
        flat = output.reshape(-1) if hasattr(output, "reshape") else output
        summaries.append({
            "name": meta.name,
            "shape": list(output.shape) if hasattr(output, "shape") else [],
            "dtype": str(output.dtype) if hasattr(output, "dtype") else "unknown",
            "preview": [float(value) for value in flat[:32]] if hasattr(flat, "__len__") else [],
        })

    return {
        "model": Path(os.environ.get("OCR_MODEL_PATH", DEFAULT_OCR_MODEL)).name,
        "image": {"width": width, "height": height},
        "latencyMs": latency_ms,
        "outputs": summaries,
        "note": "Raw model outputs are returned. Map this endpoint to your receipt parser or use the browser scanner for structured text.",
    }


@router.post("/categorize")
async def categorize(payload: CategorizeRequest) -> dict[str, Any]:
    text = _normalize(f"{payload.merchant} {payload.description}")
    if not text:
        raise HTTPException(status_code=400, detail="Provide a merchant or description.")

    scored: list[tuple[float, str, str]] = []
    for category in payload.categories:
        name = str(category.get("name", "")).strip()
        if not name:
            continue
        keywords = [name]
        raw_keywords = category.get("keywords")
        if isinstance(raw_keywords, list):
            keywords.extend(str(keyword) for keyword in raw_keywords)
        score = _keyword_score(text, keywords)
        if score > 0:
            scored.append((score, str(category.get("id", name)), name))

    if not scored:
        for name, keywords in KEYWORD_CATEGORIES.items():
            score = _keyword_score(text, list(keywords))
            if score > 0:
                scored.append((score, name, name))

    if not scored:
        return {
            "categoryId": None,
            "categoryName": "Uncategorized",
            "confidence": 0.0,
            "alternatives": [],
            "source": "heuristic",
        }

    scored.sort(key=lambda item: item[0], reverse=True)
    best = scored[0]
    total = sum(item[0] for item in scored)
    confidence = round(best[0] / total, 3) if total else 0.0
    return {
        "categoryId": best[1],
        "categoryName": best[2],
        "confidence": confidence,
        "alternatives": [
            {"categoryId": item[1], "categoryName": item[2], "score": round(item[0], 2)}
            for item in scored[1:4]
        ],
        "source": "heuristic",
    }


def _parse_day(value: Any) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value[:10])
    except ValueError:
        return None


@router.get("/analytics")
async def analytics(
    user: dict = Depends(current_user),
    days: int = Query(default=90, ge=7, le=730),
) -> dict[str, Any]:
    end = date.today()
    start = end - timedelta(days=days - 1)
    cursor = db().transactions.find({
        "userId": user["id"],
        "deletedAt": None,
        "date": {"$gte": start.isoformat(), "$lte": end.isoformat()},
    })
    records = [record async for record in cursor]

    categories = {
        str(record.get("id")): str(record.get("name", "Uncategorized"))
        async for record in db().categories.find({"userId": user["id"], "deletedAt": None})
    }

    totals = {"income": 0.0, "expense": 0.0, "net": 0.0, "count": len(records)}
    monthly: dict[str, dict[str, float]] = defaultdict(lambda: {"income": 0.0, "expense": 0.0})
    by_category: dict[str, float] = defaultdict(float)
    current_month = end.strftime("%Y-%m")
    current_month_expense = 0.0

    for record in records:
        day = _parse_day(record.get("date"))
        if day is None:
            continue
        try:
            amount = abs(float(record.get("amount", 0)))
        except (TypeError, ValueError):
            continue
        entry_type = str(record.get("type", "expense"))
        month = day.strftime("%Y-%m")
        if entry_type == "income":
            totals["income"] += amount
            monthly[month]["income"] += amount
        else:
            totals["expense"] += amount
            monthly[month]["expense"] += amount
            category_id = str(record.get("categoryId") or "uncategorized")
            by_category[category_id] += amount
            if month == current_month:
                current_month_expense += amount

    totals["net"] = round(totals["income"] - totals["expense"], 2)
    totals["income"] = round(totals["income"], 2)
    totals["expense"] = round(totals["expense"], 2)
    savings_rate = round((totals["net"] / totals["income"]) * 100, 2) if totals["income"] else 0.0

    month_series = [
        {
            "month": month,
            "income": round(values["income"], 2),
            "expense": round(values["expense"], 2),
            "net": round(values["income"] - values["expense"], 2),
        }
        for month, values in sorted(monthly.items())
    ]
    top_categories = sorted(by_category.items(), key=lambda item: item[1], reverse=True)[:5]
    days_in_month = (end.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    projected_expense = round(
        (current_month_expense / end.day) * days_in_month.day, 2
    ) if current_month_expense else 0.0

    return {
        "rangeDays": days,
        "startDate": start.isoformat(),
        "endDate": end.isoformat(),
        "totals": totals,
        "savingsRate": savings_rate,
        "monthly": month_series,
        "topCategories": [
            {
                "categoryId": category_id,
                "categoryName": categories.get(category_id, "Uncategorized"),
                "amount": round(amount, 2),
            }
            for category_id, amount in top_categories
        ],
        "forecast": {
            "month": current_month,
            "expenseSoFar": round(current_month_expense, 2),
            "projectedExpense": projected_expense,
        },
        "generatedAt": datetime.now(timezone.utc).isoformat(),
    }
