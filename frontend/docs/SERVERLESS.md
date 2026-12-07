# Serverless deployment notes

The default deployment targets are Render/Railway (Node), Render (FastAPI), Azure App
Service, or AWS App Runner. Those targets keep the Express/FastAPI process long-lived,
so Socket.io/WebSocket realtime and Stripe raw-body webhooks behave exactly like local
development.

Azure Functions and AWS Lambda can host the REST API, but they are not drop-in
replacements for the realtime stack:

- API Gateway/Lambda has no persistent Socket.io/WebSocket server. Keep REST sync
  authoritative and use App Runner/App Service/Render when realtime fan-out matters.
- Stripe webhooks need the raw request body. API Gateway must preserve the body (and
  base64 encoding) before Express/FastAPI verifies the signature.
- Mongo connections must be created once per cold start and reused across invocations.
- CORS, cookies and the `FRONTEND_URL` allow-list still apply.

## AWS Lambda - Node/Express

Add `serverless-http` and an `@types` package, then wrap the existing app:

```ts
// backend/node/src/lambda.ts
import serverless from 'serverless-http';
import { app } from './app';
import { connectDatabase } from './config/db';

let ready: Promise<unknown> | null = null;
const handler = serverless(app);

export async function lambdaHandler(event: unknown, context: unknown) {
  if (!ready) ready = connectDatabase();
  await ready;
  return handler(event as never, context as never);
}
```

Configure API Gateway with binary media types for receipt uploads and preserve the raw
body for `/api/payments/webhook`. Do not expose Socket.io through this handler.

## AWS Lambda - FastAPI

Use Mangum (add `mangum` to the Lambda package) and keep Mongo/Motor initialization
inside the application lifespan. API Gateway HTTP API v2 does not provide WebSocket
upgrades to the ASGI app, so `/ws` and `/ml/ws` are unavailable there.

```py
from mangum import Mangum
from app.main import app

handler = Mangum(app, lifespan="auto")
```

## Azure Functions

Azure Functions HTTP triggers can forward requests to the same Express/FastAPI app, but
long-lived WebSocket connections are not supported. For a production portfolio
deployment, use an Azure App Service Linux Web App with the included Dockerfiles; that
keeps Socket.io/WebSocket, Stripe raw webhooks and Mongo pooling intact.

If you only need REST, create an HTTP trigger that forwards the request to the app and
set the same application settings as App Service (`MONGODB_URI`, JWT secrets,
`FRONTEND_URL`, Stripe keys). Disable the realtime client in the frontend by leaving the
WebSocket probe unused; REST sync and manual **Sync now** continue to work.

## Verification checklist for any serverless target

- [ ] `GET /health` reports the correct runtime and `database: connected`.
- [ ] `POST /api/auth/register` and `/login` return the documented token envelope.
- [ ] `POST /api/sync/batch` accepts up to 500 changes and returns `serverTime`.
- [ ] Stripe signature verification succeeds with the platform's raw body.
- [ ] Receipt images upload within the platform payload limit.
- [ ] Secrets live in the platform's secret store, never in the repository.
