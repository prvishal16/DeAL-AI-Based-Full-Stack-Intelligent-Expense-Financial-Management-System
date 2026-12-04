# Resume notes — DeAl expense tracker

## One-line summary

Built a production-style, local-first expense tracker PWA with optional JWT/MongoDB
cloud sync exposed through interchangeable Express and FastAPI backends, Stripe
billing, realtime updates, and browser-only TensorFlow.js + Tesseract.js receipt OCR.

## Skills

React 19, TypeScript (strict), Vite 8, Dexie/IndexedDB, PWA/Workbox, Node.js, Express,
MongoDB/Mongoose, Python 3.12, FastAPI, Motor, JWT, bcrypt, Stripe, Socket.io,
WebSocket, TensorFlow.js, Tesseract.js, Vitest, Playwright.

## Project bullets

- Architected an offline-first finance PWA where IndexedDB is the source of truth and
  cloud sync is an optional layer detected at runtime from `/health`.
- Implemented an eight-entity sync engine with Dexie mutation hooks, a durable retry
  queue, batched push (up to 500 changes), full snapshot pull, tombstones and
  last-write-wins conflict resolution.
- Added deterministic import-hash deduplication so offline receipt/PDF imports cannot
  create duplicate cloud transactions; added payload sanitisation against Mongo
  operator injection.
- Delivered two interchangeable backends with the same REST/realtime contract:
  Express + Mongoose + Socket.io and FastAPI + Motor + WebSocket, each with JWT access
  (15 min) / refresh (7 day) tokens, bcrypt cost 12, rate limiting (Express), CORS
  allow-lists and Mongo indexes.
- Integrated Stripe Checkout, PaymentIntents, billing portal and signed webhooks that
  upgrade plans on the top-level `/plan` page (Free/Pro/Plus: ₹499/$6 monthly for Pro,
  ₹999/$12 monthly for Plus). Payment methods include Cards, UPI and netbanking (INR only).
  Crypto/NFT is not supported by Stripe and is marked unsupported. Plan keys are env-gated;
  no charges are created in tests.
- Added FastAPI `/ml/*` routes for optional ONNX OCR inference with graceful 503
  fallback, heuristic receipt categorization, and authenticated spending analytics.
- Built a fully client-side OCR pipeline: canvas downscaling, grayscale, adaptive
  thresholding, denoise, deskew, optional TensorFlow.js EAST detection, Tesseract.js
  whole-page and line-crop recognition, structured parsing, editable review and
  category suggestion. Images never leave the browser.
- Integrated the scanner into the existing app with a lazy-loaded route so the
  TensorFlow.js bundle does not affect normal page loads.
- Preserved all existing features and data: 78 Vitest tests, 6 FastAPI pytest tests and
  11 Playwright e2e tests pass (2 heavy sweep tests skipped locally), TypeScript strict
  typecheck passes, and the production PWA build succeeds.
- Added PWA precache support for OCR/model assets, Vercel SPA routing exclusions,
  Dockerfiles, Render blueprints and end-to-end deployment documentation.

## Interview talking points

- Why local-first: privacy, offline use, no backend required; cloud is additive.
- Why two backends: demonstrates the API is a real contract, not framework coupling;
  the frontend detects runtime and chooses Socket.io or native WebSocket.
- Conflict strategy: ISO timestamps, server-authoritative LWW, tombstones, queue
  retries, dedupe tombstones for import hashes.
- OCR fallback: graceful degradation from TF.js EAST to projection profiles means the
  product works without shipping large third-party weights.
- Security: short-lived access tokens, refresh rotation, bcrypt 12, explicit CORS,
  signed Stripe webhooks, Mongo operator stripping, secrets only in env.
- Testing: Vitest unit/integration suite, FastAPI pytest route tests, Playwright e2e
  setup, manual health checks for both backends, production build verification.

## Suggested resume entry

**DeAl — Local-first expense tracker (personal project)**
React 19 · TypeScript · Dexie · Express · FastAPI · MongoDB · Stripe · TensorFlow.js ·
Tesseract.js · PWA

- Built an offline-first finance PWA with optional cloud sync, JWT authentication and
  Stripe billing.
- Designed a durable Dexie mutation queue and last-write-wins sync protocol across eight
  entity types, including tombstones and import-hash deduplication.
- Implemented identical cloud APIs in Express/Socket.io and FastAPI/WebSocket, with
  MongoDB indexes, rate limiting, CORS and signed webhooks.
- Added a browser-only receipt OCR pipeline using TensorFlow.js EAST detection plus
  Tesseract.js, with an automatic projection-profile fallback.
- Verified with 78 Vitest tests, 6 FastAPI pytest tests, 11 Playwright e2e tests, strict
  TypeScript and a production PWA build.
