# DeAl API — FastAPI backend

FastAPI + Motor + JWT + Stripe + WebSocket implementation of the DeAl cloud API. It is
contract-compatible with `backend/node/`; the frontend can point at either.

## Run locally

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --port 8000
```

Minimum environment: `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.
`FRONTEND_URL` is a comma-separated CORS allow-list. Stripe variables are only needed
for billing endpoints. Set `ENVIRONMENT=production` in production; startup then rejects
missing Mongo or default development JWT secrets.

- Health: `http://localhost:8000/health`
- Interactive docs: `http://localhost:8000/docs`
- Auth: `/api/auth/*`
- Sync: `/api/sync/batch`, `/export`, `/status`
- Transactions and resources match the Node backend.
- Payments: `/api/payments/*`
- ML: `/ml/health`, `/ml/ocr/status`, `POST /ml/ocr/inference`,
  `POST /ml/categorize`, `GET /ml/analytics`
- WebSocket: `/ws?token=<accessToken>` and `/ml/ws?token=<accessToken>`; frames are
  `{ "event": ..., "data": ... }`.

`POST /ml/ocr/inference` is optional. It returns 503 with a clear message until
`onnxruntime` is installed and `models/receipt_ocr.onnx` exists; the browser scanner is
the primary OCR path. See `models/README.md`.

## Layout

```text
app/
  main.py          FastAPI app, CORS, lifespan, health, WebSocket
  config.py        pydantic-settings environment
  database.py      Motor client, indexes
  security.py      bcrypt, JWT, auth dependency
  schemas.py       Pydantic request models
  services/        sync engine and import-hash dedupe
  routers/         auth, transactions, resources, sync, payments, ml
models/            optional ONNX OCR graph
```

`Dockerfile` and `render.yaml` are included. See `docs/DEPLOYMENT.md`.

## Notes

- Unique index `(userId, id)` per synced collection; `settings` is unique per user.
- Deletes are tombstones; last-write-wins uses ISO `updatedAt`.
- Sync payloads strip Mongo operator and prototype-pollution keys.
- Stripe webhooks use the raw request body.
- Access tokens last 15 minutes; refresh tokens 7 days; bcrypt cost 12.
- The WebSocket connection manager is in-process; use a shared broker when scaling to
  multiple workers. REST sync remains authoritative.
- Tests: `pip install -r requirements-dev.txt` then `python -m pytest -q` (6 tests).
