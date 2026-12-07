# Deployment guide

This project ships three deployable pieces:

1. `dist/` — static React PWA (Vercel, Netlify, Azure Static Web Apps).
2. `backend/node/` — Express + MongoDB + JWT + Stripe + Socket.io.
3. `backend/fastapi/` — FastAPI + MongoDB + JWT + Stripe + WebSocket + ML routes.

Run **one** backend. The frontend detects the runtime from `/health` and uses the
matching realtime transport.

## 1. MongoDB Atlas

1. Create a free M0 cluster and a database user with a strong password.
2. Network access: allow your backend host. For quick trials use `0.0.0.0/0`, then
   tighten it to Render/Railway/Azure egress ranges.
3. Copy the connection string and append a database name, e.g.
   `mongodb+srv://user:pass@cluster.mongodb.net/deal?retryWrites=true&w=majority`.
4. Backend indexes are created automatically on startup (Node models, FastAPI lifespan).

## 2. Backend A — Express

Local:

```powershell
cd backend/node
Copy-Item .env.example .env
npm install
npm run dev
```

Render (blueprint included):

1. Push the repository to GitHub.
2. Render → New Blueprint → select `backend/node/render.yaml`.
3. Set `MONGODB_URI`, `FRONTEND_URL` and Stripe secrets in the dashboard.
4. After the first deploy, verify `https://<service>/health` returns
   `"runtime":"node"` and `"database":"connected"`.

Railway/Azure App Service: build `npm ci && npm run build`, start `npm start`, set the
same environment variables, health check `/health`, port from `$PORT`.

Node environment:

| Variable | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | yes | Atlas connection string |
| `JWT_ACCESS_SECRET` | yes | 32+ random bytes |
| `JWT_REFRESH_SECRET` | yes | different from access secret |
| `FRONTEND_URL` | yes | comma-separated allowed origins |
| `STRIPE_SECRET_KEY` | for billing | `sk_live_...` / `sk_test_...` |
| `STRIPE_WEBHOOK_SECRET` | for billing | `whsec_...` |
| `COOKIE_DOMAIN` | optional | custom API cookie domain |
| `PORT` | optional | defaults to 3000 |

## Billing

Live Stripe Checkout is used on the top-level `/plan` page for upgrades. Stripe keys
(`STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`) must be configured on the backend.
Free/Pro/Plus plans are available in INR and USD; Cards, UPI and netbanking are shown
in the Plan UI, and crypto/NFT is marked unsupported because Stripe cannot settle it.
Test mode uses `sk_test_...` keys and creates no real charges.

## 3. Backend B — FastAPI

Local:

```powershell
cd backend/fastapi
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
uvicorn app.main:app --reload --port 8000
```

Render (blueprint included):

1. Render → New Blueprint → select `backend/fastapi/render.yaml`.
2. Set `MONGODB_URI`, `FRONTEND_URL` (the deployed frontend origin), Stripe secrets.
   `ENVIRONMENT=production` is set by the blueprint and makes missing secrets fail fast.
3. Verify `/health` returns `"runtime":"python"` and docs load at `/docs`.

Docker:

```powershell
docker build -t deal-api .
docker run -p 8000:8000 --env-file .env deal-api
```

## 4. Frontend on Vercel

1. Import the repository. Framework preset: Vite. Build: `npm run build`.
   Output: `dist`.
2. Add environment variable `VITE_API_URL=https://<backend-host>` for Production,
   Preview and Development if you want cloud sync. Omit it to stay local-only.
3. Deploy. `vercel.json` rewrites SPA routes while preserving `assets/`, `icons/`,
   `models/`, `tessdata/`, `tesseract/`, `sw.js` and the manifest.
4. Copy the Vercel URL into the backend `FRONTEND_URL` variable (comma separated with
   `http://localhost:5173` for local development) and redeploy the backend.

The PWA build precaches the app shell, PDF worker, Tesseract assets and optional
`models/**/*.{json,bin,md}`. Receipt images are never uploaded.

### Custom domain and CORS

Add both `https://your-domain.com` and `https://your-app.vercel.app` to `FRONTEND_URL`.
CORS uses an explicit allow-list; wildcards are not used with credentials.

## 4b. AWS / Azure (Docker)

Both backends include Dockerfiles, so any container host works.

AWS App Runner / ECS Fargate:

1. `docker build -t deal-api ./backend/node` (or `./backend/fastapi`).
2. Push to ECR.
3. Create an App Runner service from the image, port `3000` (Node) or `8000`
   (FastAPI), health check `/health`.
4. Add the environment variables from `.env.example` as secrets/parameters.
5. Put the HTTPS App Runner URL in Vercel `VITE_API_URL` and in the backend
   `FRONTEND_URL` allow-list.

Azure App Service (Web App for Containers):

1. Push the image to Azure Container Registry.
2. Create a Linux Web App from the image and set `WEBSITES_PORT` to the container port.
3. Add application settings for all secrets; set `FRONTEND_URL` to the Vercel domain.
4. Enable “Always On”, configure health check `/health`, and enforce HTTPS only.

AWS Elastic Beanstalk also works for the Node build (`npm ci && npm run build`,
start `npm start`) and for a Python environment (`pip install -r requirements.txt`,
`uvicorn app.main:app --host 0.0.0.0 --port 8000`).

## 5. Stripe

1. Create products or rely on the dynamic `price_data` plans:
   supporter €5/month, pro €15/month, lifetime €79 one-time, one-time €5.
2. Copy the secret key to `STRIPE_SECRET_KEY`.
3. Add a webhook endpoint:

   ```text
   https://<backend-host>/api/payments/webhook
   ```

4. Subscribe to `checkout.session.completed`, `invoice.payment_succeeded`,
   `invoice.payment_failed`, `payment_intent.succeeded`.
5. Copy the signing secret to `STRIPE_WEBHOOK_SECRET`.
6. Test locally:

   ```powershell
   stripe listen --forward-to localhost:3000/api/payments/webhook
   stripe trigger checkout.session.completed
   ```

Both backends verify signatures against the raw body. Successful events upgrade the
user plan and write an `excludedFromReports` billing transaction tagged `billing`.

## 6. Optional EAST model

EAST weights are large and licence-dependent, so they are not committed. To enable
TensorFlow.js text detection:

```powershell
$env:EAST_MODEL_URL="https://example.com/east/model.json"
node scripts/fetch-east-model.mjs
npm run build
```

The script downloads `model.json` and all weight shards into `public/models/east/`.
Without the model the scanner uses the deterministic projection fallback.

## 7. Optional FastAPI ONNX OCR

`backend/fastapi/requirements.txt` includes `onnxruntime`, `numpy` and Pillow. Place a
compatible graph at `backend/fastapi/models/receipt_ocr.onnx` or set `OCR_MODEL_PATH`.
`GET /ml/ocr/status` reports availability and `POST /ml/ocr/inference` returns raw
tensors; it returns 503 with a clear message when the model is absent. The browser
scanner remains the primary structured OCR path. `POST /ml/categorize` and
`GET /ml/analytics` work without a model. The top-level Plan page is visual-only, so no
charge is created even when Stripe keys are configured.

## 8. Serverless

Azure Functions and AWS Lambda can host the REST API, but not the persistent
Socket.io/WebSocket layer. See [SERVERLESS.md](SERVERLESS.md) for adapter snippets,
raw-body webhook requirements and the recommended long-lived fallbacks. For the full
product, deploy the included Dockerfiles to App Service, App Runner or Render.

## 9. Post-deploy checklist

- [ ] `/health` on the backend returns `status: ok`, correct runtime, database connected.
- [ ] Frontend `VITE_API_URL` points at HTTPS backend; no mixed-content errors.
- [ ] Settings → Cloud sync detects the runtime and signs up/signs in.
- [ ] Create a transaction offline, go online, click **Sync now**, confirm from a second
      browser profile that it appears.
- [ ] Stripe test checkout can be exercised through the backend API and the webhook upgrades the plan.
- [ ] Top-level Plan (above Settings) shows Free/Pro/Plus and never creates a charge.
- [ ] `/scanner` loads, OCR works offline after first asset load.
- [ ] `/ml/health`, `/ml/categorize` and `/ml/analytics` respond; OCR returns 503 without
      a model rather than failing silently.
- [ ] Lighthouse/PWA install prompt works; service worker updates on deploy.
- [ ] Rotate any test secrets used during setup.
- [ ] MongoDB network access restricted; Atlas backups enabled when appropriate.

## Security notes

- Access tokens expire in 15 minutes; refresh tokens in 7 days. Use long random secrets.
- Passwords use bcrypt cost 12 in both backends.
- Login/register/refresh are rate-limited in Express; Mongo operators are stripped from
  sync payloads in both implementations.
- Never commit `.env`; only `.env.example` files are tracked.
- Use HTTPS everywhere. Cloud accounts are separate from local app-lock credentials so a
  lost local PIN does not expose the cloud account.
