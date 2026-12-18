# DeAl API — Express backend

Express + Mongoose + JWT + Stripe + Socket.io implementation of the DeAl cloud API.

## Run locally

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Minimum environment: `MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`.
`FRONTEND_URL` is a comma-separated CORS allow-list. Stripe variables are only needed
for billing endpoints.

- Health: `http://localhost:3000/health`
- Auth: `/api/auth/*`
- Sync: `/api/sync/batch`, `/export`, `/status`
- Transactions and synced resources: `/api/transactions`, `/api/categories`,
  `/api/accounts`, `/api/budgets`, `/api/projects`, `/api/recurring`, `/api/loans`
- Payments: `/api/payments/*`
- Socket.io: same origin, JWT in `auth.token` or `?token=`

## Commands

```powershell
npm run typecheck
npm run build
npm start
```

`Dockerfile` and `render.yaml` are included. See `docs/DEPLOYMENT.md` for MongoDB Atlas,
Stripe and CORS setup.

## Notes

- Unique compound index `{ userId, id }` per synced collection.
- Deletes are tombstones (`deletedAt`) so offline clients converge.
- Sync payloads are sanitised against Mongo operator keys.
- Stripe webhooks use the raw request body and are mounted before JSON parsing.
- Access tokens last 15 minutes; refresh tokens 7 days; bcrypt cost 12.
