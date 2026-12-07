# Shared contracts

`types.ts` is the canonical cross-stack description of the HTTP and sync payloads:

- auth envelope, list envelope, sync change/batch/export
- backend provider and cloud session metadata
- Stripe plan keys and memberships
- OCR result, categorization and analytics responses

The frontend still keeps its richer Dexie entity types in `src/types.ts` because those
include local-only fields (blobs, sync flags, UI state). The backend Pydantic/Mongoose
models own persistence. `shared/types.ts` is intentionally dependency-free so it can be
copied into another client or used as a contract reference without importing app code.
