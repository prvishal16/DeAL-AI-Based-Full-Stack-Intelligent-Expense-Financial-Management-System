# Architecture and sync protocol

## Topology

```text
┌──────────────────────────── Browser (PWA) ────────────────────────────┐
│ React UI → Dexie/IndexedDB (source of truth offline)                  │
│   ├─ useCloudSync → cloudClient (fetch + JWT refresh)                 │
│   ├─ syncQueue (Dexie, offline changes)                               │
│   ├─ syncEngine (hooks, LWW merge, snapshot)                          │
│   └─ ocrPipeline (canvas → TF.js EAST → Tesseract.js)                │
└───────────────┬───────────────────────────────┬───────────────────────┘
                │ HTTPS REST + WS               │ optional
                ▼                               ▼
     backend/node (Express)          backend/fastapi (FastAPI)
     Socket.io /api/sync             WebSocket /ws /api/sync
                └──────────── MongoDB Atlas ────────────┘
                          users, transactions, categories,
                          accounts, budgets, projects,
                          recurring, loans, settings, sync_state
```

## Local-first data model

Dexie database `kassenklar` stores transactions, categories, accounts, budgets,
projects, recurring items, loans, settings, documents, audit entries and related
tables. Version 4 adds `syncQueue` keyed by `key` with indexes on entity, entity id,
synced flag and timestamp.

The UI reads/writes through `src/lib/db.ts` and `src/lib/actions.ts`. Cloud sync is
additive: no local feature depends on the network.

## Cloud opt-in and auto-detection

- `configuredApiUrl()` reads `VITE_API_URL`, then a runtime override stored in
  localStorage from Settings, then a same-origin `/api` fallback.
- `detectBackend()` probes `GET <api>/health` with a timeout and classifies
  `runtime`/`framework` as Node or FastAPI; it also reads service/version.
- Cloud auth lives in its own storage key (`deal-cloud-session`) and Settings panel.
  Local local-auth tests remain network-free because automatic cloud linking only runs
  when `VITE_API_URL` is explicitly present.
- Access tokens are refreshed 45 seconds before expiry. A 401 triggers one retry after
  refresh; repeated failure clears the cloud session and falls back to local mode.

## Sync queue

Dexie table hooks (`creating`, `updating`, `deleting`) enqueue changes for eight
entities: transaction, category, account, budget, project, recurring, loan, settings.
Queueing only starts when `VITE_API_URL` or a saved backend URL exists, so local-only
use stays network-free. Each queue row stores entity, entity id, action, payload,
timestamp, updatedAt, synced, attempts and lastError. Sync-suppression prevents loops
while remote records are applied locally.

`syncWithCloud` is single-flight:

1. Push pending rows in pages of 100 (up to 12 rounds).
2. Each page is sent to `POST /api/sync/batch` as up to 500 changes.
3. The server responds with canonical records; they are merged locally and the queue
   rows are marked synced.
4. Pull `GET /api/sync/export` and merge every entity (initial snapshot included).
5. Store last sync time, counts, conflicts and error in localStorage metadata and
   dispatch a `deal-cloud-sync` event for the UI.

Failed pages keep their queue rows with an incremented attempt count; the next sync
retries. No change is lost by closing the app.

## Conflict policy

- Every record carries an ISO `updatedAt`.
- Server compares incoming and stored timestamps: newer wins; if the stored record is
  newer, the server returns it as a conflict and the client overwrites the local copy.
- Deletes are tombstones: `deletedAt` plus a fresh `updatedAt`. Tombstones are applied
  client-side only when they are not older than the local record.
- Transactions without an `importHash` receive a deterministic FNV-1a hash of type,
  date, amount, account and normalized merchant/description. If another live transaction
  shares the hash, the incoming entity id becomes a tombstone pointing at the existing
  record, preventing duplicate cloud writes after offline import/receipt scans.
- Payload keys beginning with `$`, containing `.`, or named `__proto__`, `constructor`
  or `prototype` are stripped server-side.

## REST and realtime contract

- Auth: register/login/refresh/me/logout. Response `{ user, accessToken, refreshToken,
  expiresIn }`.
- Lists return `{ items, total?, page?, pages?, limit? }`.
- Sync batch returns `{ applied, deleted, conflicts, records, serverTime }`; every
  record includes `entity` (singular).
- Export returns transactions, categories, accounts, budgets, projects, recurring,
  loans, settings and `serverTime`.
- Stripe: `create-intent`, `create-checkout-session`, `portal`, signed `webhook`.
- Node emits Socket.io events to room `user:<id>`: `transaction:created`,
  `transaction:updated`, `sync:complete`. FastAPI sends the same events as
  `{ event, data }` frames over `/ws?token=...`.
- Realtime is a freshness hint only; scheduled/online/manual sync remains authoritative.

## OCR pipeline

`src/components/ReceiptScanner.tsx` → `src/lib/ocrPipeline.ts`:

1. Validate file type and 15 MB limit.
2. Decode image; cap long edge.
3. Canvas preprocessing: grayscale, percentile contrast stretch, adaptive threshold,
   median denoise, skew estimation/deskew.
4. Optional TF.js EAST graph model at `/models/east/model.json`; scores are resized and
   thresholded into connected components/lines. Model and tensors are disposed.
5. Fallback: horizontal projection profiles and valley detection to find text lines.
6. Tesseract.js worker with local `workerPath`, `corePath`, `langPath`; runs whole page
   and cropped lines, choosing the higher-confidence parse.
7. `receiptParser` extracts merchant/date/total/currency/items; category suggestion uses
   the user's merchant rules and categories.
8. The user edits and saves; `saveDocument` + `saveTransaction` write locally and the
   sync hooks queue them.

Images never leave the browser. OCR assets are precached by the PWA.

## FastAPI ML routes

- `GET /ml/health` and `GET /ml/ocr/status` report runtime/model availability.
- `POST /ml/ocr/inference` (JWT) accepts an image and runs a generic ONNX graph from
  `models/receipt_ocr.onnx` or `OCR_MODEL_PATH`. It returns raw tensors and a clear 503
  when no model/runtime exists; the browser scanner remains the structured OCR path.
- `POST /ml/categorize` scores merchant/description text against user categories and a
  built-in keyword map; it returns a confidence and alternatives.
- `GET /ml/analytics` (JWT) aggregates totals, monthly series, top categories, savings
  rate and a current-month projection from synced transactions.

## Backend implementations

Both expose identical paths and field names so the frontend can switch without a
build-time choice.

- Node: `src/app.ts`, controllers/services, Mongoose models with compound unique
  indexes `{userId,id}`, soft deletes, sync service, Stripe raw-body webhook mounted
  before JSON parsing, Socket.io JWT handshake.
- FastAPI: `app/main.py`, APIRouter modules, Motor collections, lifespan index setup,
  Pydantic sync schemas, raw Stripe webhook, `/ws` and `/ml/ws` JWT query auth, an
  in-process connection manager, and `/ml/*` routes for optional ONNX OCR, heuristic
  categorization and authenticated analytics. `shared/types.ts` documents the
  cross-stack DTOs. The top-level Plan page is visual-only and never creates a charge.

For multiple FastAPI workers, Socket.io/WebSocket fan-out needs a shared broker; the
REST sync remains correct because all state is in MongoDB. The Node implementation can
add the Socket.io Redis adapter for the same scale-out.
