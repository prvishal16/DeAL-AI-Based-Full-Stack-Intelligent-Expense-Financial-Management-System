# DeAl — local-first expense tracker with optional cloud sync and on-device receipt OCR

DeAl is a React + TypeScript PWA for private expense tracking. It works fully offline
with IndexedDB/Dexie, and can optionally link to one of two interchangeable cloud APIs
(Node/Express or FastAPI) for MongoDB-backed sync, JWT accounts and Stripe billing.
Receipts are read entirely in the browser with Tesseract.js and TensorFlow.js — no
images leave the device.

## Highlights

- **Local-first by default.** Every feature works with no backend and no network.
- **Optional cloud sync.** Probe `/health`, sign in, and sync transactions, categories,
  accounts, budgets, projects, recurring items, loans and settings. Last-write-wins
  conflict resolution, soft deletes, offline queue and import-hash deduplication.
- **Two backend implementations.** The same REST + realtime contract is implemented in
  `backend/node/` (Express, Socket.io) and `backend/fastapi/` (FastAPI, WebSocket).
- **Browser AI scanner** at `/scanner`: canvas enhancement, optional TensorFlow.js EAST
  text detection, Tesseract.js recognition, structured editable results, and region
  overlays. A projection-profile detector keeps the scanner usable when EAST weights
  are not installed.
- **Billing.** Live Stripe Checkout and PaymentIntents, billing portal and signed webhooks,
  with a top-level Plan page supporting Free/Pro/Plus tiers (₹499/$6 monthly for Pro,
  ₹999/$12 monthly for Plus). Payment methods include Cards, UPI and netbanking (INR only).
  Crypto/NFT is not supported by Stripe and is marked unsupported. Plan keys are
  env-gated; no charges are created in tests.
- **FastAPI ML routes.** Optional ONNX OCR inference with graceful fallback, heuristic
  categorization and authenticated spending analytics.
- **PWA.** Installable, offline shell, local OCR assets, background sync-free design.

## Stack

| Layer | Technology |
| --- | --- |
| UI | React 19, React Router 7, TypeScript 7 (strict), Vite 8, lucide-react |
| Local data | Dexie 4 / IndexedDB, local auth, backup and import tools |
| OCR | Tesseract.js 7, TensorFlow.js 4 (EAST graph model, optional), canvas preprocessing |
| Backend A | Node 20+, Express 4, Mongoose 8, JWT, bcryptjs, Stripe, Socket.io |
| Backend B | Python 3.12, FastAPI, Motor, PyJWT (python-jose), bcrypt, Stripe, WebSocket |
| Database | MongoDB / MongoDB Atlas |
| Deploy | Vercel (frontend), Render/Railway/Azure (backend), MongoDB Atlas |

## Quick start (local-only)

```powershell
npm install
npm run dev
```

Open the Vite URL and use the app. No environment variables are required. Tests:

```powershell
npm run typecheck
npm test
npm run build
```

## Enable cloud sync

1. Start one backend from `backend/node/` or `backend/fastapi/` (see each README) with
   `MONGODB_URI`, `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`.
2. Create `.env.local` in the project root:

   ```text
   VITE_API_URL=http://localhost:3000
   ```

3. Restart Vite. Open **Settings �+' Cloud sync**, edit the backend URL if needed,
   check the detected runtime, then create/sign in to a cloud account. Use **Sync now**.
4. Open **Plan** from the sidebar to configure or upgrade your plan via live Stripe
   Checkout. The Plan page is a top-level route above Settings; no sandbox preview
   is shown when Stripe keys are configured.

Cloud accounts are separate from the local app lock; existing local data is pushed on
the first linked sync. The browser's local ledger is shared, so use separate browser
profiles if you need two completely separate cloud ledgers. Without `VITE_API_URL` or a
saved backend URL in Settings, no cloud probe is attempted, no sync rows are queued, and
local sign-in/registration behave exactly as before.

Cloud accounts are separate from the local app lock; existing local data is pushed on
the first linked sync. The browser's local ledger is shared, so use separate browser
profiles if you need two completely separate cloud ledgers. Without `VITE_API_URL` or a
saved backend URL in Settings, no cloud probe is attempted, no sync rows are queued, and
local sign-in/registration behave exactly as before.

## AI receipt scanner

Open **Tools → AI receipt scanner** (`/scanner`). The flow is:

1. Camera or gallery image, limited to 15 MB.
2. Downscale, grayscale, contrast stretch, adaptive binarization, denoise and deskew.
3. Optional EAST detection (`/models/east/model.json`); otherwise projection profiles.
4. Tesseract.js recognizes the enhanced page and detected line crops.
5. The receipt parser proposes merchant, date, total, currency, line items and category.
6. Review/edit, then save a receipt document and a transaction.

To install optional EAST weights, see `public/models/east/README.md`. Without them the
pipeline is fully functional and reports `projection+tesseract` in the UI.

## API contract (both backends)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Runtime and database status used by auto-detection |
| POST | `/api/auth/register`, `/login`, `/refresh`, `/logout` | JWT auth (access 15 min, refresh 7 days) |
| GET | `/api/auth/me` | Current cloud user |
| GET/POST/PUT/DELETE | `/api/transactions` | Transaction CRUD with filters and pagination |
| GET/POST/PUT/DELETE | `/api/categories`, `/accounts`, `/budgets`, `/projects`, `/recurring`, `/loans` | Synced resources |
| POST | `/api/sync/batch` | Push up to 500 queued changes, returns server records |
| GET | `/api/sync/export` | Full snapshot for pull/merge |
| GET | `/api/sync/status` | Counts and last sync time |
| POST | `/api/payments/create-intent` | Stripe PaymentIntent |
| POST | `/api/payments/create-checkout-session` | Stripe Checkout (`supporter_monthly`, `pro_monthly`, `lifetime`, `one_time_5`) |
| POST | `/api/payments/portal` | Stripe billing portal |
| POST | `/api/payments/webhook` | Signed Stripe webhook |
| GET | `/ml/health`, `/ml/ocr/status` (FastAPI) | ML availability and optional ONNX model status |
| POST | `/ml/ocr/inference` (FastAPI) | Optional ONNX image inference; 503 without a model |
| POST | `/ml/categorize` (FastAPI) | Heuristic merchant/description category suggestion |
| GET | `/ml/analytics` (FastAPI) | Authenticated totals, monthly series, top categories, forecast |
| WS | `/ws?token=...` (FastAPI) / Socket.io (Node) | `transaction:created`, `transaction:updated`, `sync:complete` |

## Project layout

```text
src/
  auth/                 local accounts + best-effort cloud linking
  components/           UI, CloudSettings, ReceiptScanner
  db/                   Dexie schema, seed data
  hooks/                settings, cloud sync provider
  lib/                  api, sync queue/engine, cloud client, OCR pipeline, parsers
  pages/                routes including Scanner.tsx
backend/node/           Express + Mongoose + Socket.io implementation
backend/fastapi/        FastAPI + Motor + WebSocket + ML inference implementation
backend/fastapi/models/ optional ONNX OCR graph
shared/types.ts         canonical API and sync DTO types
public/models/east/     optional TensorFlow.js EAST weights
docs/                   deployment, architecture and resume notes
```

## Documentation

- [Deployment guide](docs/DEPLOYMENT.md)
- [Serverless caveats and adapters](docs/SERVERLESS.md)
- [Architecture and sync protocol](docs/ARCHITECTURE.md)
- [Shared API contracts](shared/README.md)
- [Resume notes](docs/RESUME.md)

## Privacy

Local mode sends nothing. Cloud mode sends only the records you choose to sync to the
backend you configure. Receipt images and OCR results stay in the browser; EAST and
Tesseract assets are served locally by the PWA. Stripe redirects are handled by Stripe
Checkout — card details never reach DeAl.
