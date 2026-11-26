# MarketSphere

**A multi-vendor marketplace built around inventory integrity.**

MarketSphere connects an independent storefront with seller inventory, warehouse fulfillment and marketplace operations. Its central engineering challenge is straightforward to demonstrate. When two customers attempt to buy the last unit, PostgreSQL accepts one reservation. Replaying a payment event or refund approval leaves one financial record and one stock movement.

| Storefront | Seller workspace | Marketplace operations |
| --- | --- | --- |
| Search and filter products, choose a SKU, fill a shopping bag, reserve inventory and pay in the local sandbox | Publish catalog items, track reserved inventory, adjust stock and see delivered sales and payable balances | Approve sellers, set commissions, fulfill orders and process returns |

**Next.js App Router · React · TypeScript · Tailwind CSS · TanStack Query · Express · PostgreSQL · FastAPI · Redis · BullMQ**

![MarketSphere desktop storefront](docs/evidence/storefront.png)

[Mobile storefront preview](docs/evidence/storefront-mobile.png)

## Run locally

Docker Compose is the quickest way to start all services. The database is initialized automatically and demo records load when `DEMO_MODE=true`.

```sh
docker compose up --build --wait
```

Open [the storefront](http://localhost:3000) and check [API readiness](http://localhost:3000/api/health/ready).

For a native Windows or macOS/Linux setup, use Node.js 22+, PostgreSQL 16 and Python 3.12+. Create empty databases named `marketsphere` and `marketsphere_test`, then copy `.env.example` to `.env` and set `DATABASE_URL`. Run these commands in separate terminals after installing dependencies.

```sh
npm ci
npm run api
npm run dev
```

Use `http://localhost:3000` for the storefront and `http://127.0.0.1:4000/api/health/ready` for the native API. Leave `REDIS_URL` unset to run reservation cleanup within the API. To use BullMQ, set a Redis URL and run `npm run worker` separately. For the Python service, install `services/pricing/requirements.txt` into a virtual environment and start it from the repository root.

```sh
python -m uvicorn main:app --app-dir services/pricing --port 8000
```

The API calls the recommendation service when `PRICING_URL` is configured. When the service is unavailable, the API returns featured products and explains the fallback. FastAPI serves its interactive schema at [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs).

## Walk through the marketplace

Demo accounts use the password `MarketDemo2026!`. Seeded accounts and the one-click payment simulator are available in demo mode.

| Role | Account | Try it |
| --- | --- | --- |
| Customer | `customer@marketsphere.test` | Add the Halo headphones, apply `WELCOME10`, reserve, pay and track the order |
| Seller | `seller@marketsphere.test` | Open the seller hub, publish a product or adjust stock |
| Warehouse | `warehouse@marketsphere.test` | Ship a paid line and mark it delivered |
| Support | `support@marketsphere.test` | Resolve a return after the customer requests one |
| Administrator | `admin@marketsphere.test` | Review order totals, change a seller’s status or adjust its commission |

To demonstrate contention, open two browser profiles and sign in as `customer@marketsphere.test` and `second@marketsphere.test`. Both customers can add the Summit Travel Flask to their bag. Checkout reserves the only seeded unit for the first customer to complete the database transaction. The second receives a stock conflict. Use a fresh demo database to repeat this exact fixture after purchase.

## Engineering decisions

- **Atomic checkout.** Checkout locks the customer account, reads its cart, reserves each SKU with a conditional update and records all changes in one transaction. A failed allocation rolls back the order and any earlier allocations.
- **Idempotent effects.** Checkout keys, payment identity, webhook event IDs, return constraints and stock ledger references each protect a particular retry boundary. Order-level locks coordinate payment, shipment and expiry.
- **Role and resource controls.** The API checks the session and role, then scopes seller and customer actions to records they own. Session rotation revokes the previous token.
- **Explicit money and ownership.** PostgreSQL holds authoritative prices and order totals in integer cents. Each order line snapshots the effective seller commission. FastAPI handles stateless calculations and ranking.

See the [architecture, ER diagram and checkout sequence](docs/architecture.md), [API contracts](docs/openapi.json), [Postman examples](docs/MarketSphere.postman_collection.json) and [deployment and incident runbook](docs/operations.md).

## Verification

Point `DATABASE_URL` at the dedicated `marketsphere_test` database when running Node integration tests. The suite checks final-unit contention, retry-safe checkout, promotion reuse, payment reconciliation, expiry, fulfillment, refund concurrency, seller isolation and session revocation.

```sh
npm run typecheck
npm test
python -m pytest services/pricing
npx playwright install chromium
npm run e2e
npm run build
```

Start the storefront and API before Playwright. Use `E2E_URL` for a preview origin other than `http://127.0.0.1:3000`. On Windows, `PLAYWRIGHT_CHANNEL=msedge` lets Playwright use installed Edge. See [local verification and assessment coverage](docs/verification.md).

## Submission status

Payment and shipping use project-local simulators with signed callback contracts. Refunds and seller balances are internal accounting records. External payment, shipping, transactional email, object storage and payout processing require provider integrations. The demo uses one warehouse and does not collect card data. Cloud provisioning, remote CI/CD results, branch protection, HTTPS and backup-restore evidence require the designated GitHub repository and deployment environments.
