from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_ml_health_lists_routes() -> None:
    response = client.get("/ml/health")
    assert response.status_code == 200
    body = response.json()
    assert body["service"] == "DeAl ML"
    assert "/ml/analytics" in body["endpoints"]


def test_ocr_status_reports_runtime() -> None:
    response = client.get("/ml/ocr/status")
    assert response.status_code == 200
    body = response.json()
    assert body["onnxruntime"] in {"available", "missing"}
    assert body["pillow"] in {"available", "missing"}


def test_categorize_matches_builtin_keywords() -> None:
    response = client.post(
        "/ml/categorize",
        json={"merchant": "Swiggy", "description": "dinner order"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["categoryName"] == "Dining"
    assert body["source"] == "heuristic"


def test_categorize_prefers_user_categories() -> None:
    response = client.post(
        "/ml/categorize",
        json={
            "merchant": "Acme Cloud",
            "description": "monthly server invoice",
            "categories": [
                {"id": "cat-cloud", "name": "Cloud hosting", "keywords": ["server", "invoice"]},
                {"id": "cat-food", "name": "Dining", "keywords": ["restaurant"]},
            ],
        },
    )
    assert response.status_code == 200
    assert response.json()["categoryId"] == "cat-cloud"


def test_analytics_requires_auth() -> None:
    assert client.get("/ml/analytics").status_code == 401


def test_ocr_inference_requires_auth() -> None:
    response = client.post("/ml/ocr/inference", files={"file": ("receipt.png", b"not-an-image", "image/png")})
    assert response.status_code == 401
