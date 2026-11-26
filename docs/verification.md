# Verification and assessment coverage

## Local verification · 27 November 2026

| Check | Observed result |
| --- | --- |
| PostgreSQL 16 integration tests | 7 passed, including concurrent checkout for one remaining unit and duplicate refund approval |
| FastAPI HTTPX tests | 3 passed, including a 1,000-row normalization fixture |
| Playwright on Microsoft Edge | 1 passed, covering account creation, discovery, stock reservation and sandbox payment |
| TypeScript and Next.js production build | Passed |
| Responsive storefront | Desktop and mobile captured, with no horizontal overflow at 390 pixels |
| PostgreSQL backup and restore | Restored a local custom-format dump into a separate database. The source and restore both had 1 order, 1 payment, 10 stock ledger entries and zero inventory balance violations |

The native Windows preview used the PostgreSQL-backed API. Docker and Redis worker runtime checks require Docker or a separately provisioned Redis instance.

| Assessment | Evidence in this repository |
| --- | --- |
| 01 Storefront and seller UI | Responsive storefront, product and SKU views, checkout, order history and role workspaces |
| 02 Commerce APIs | Versioned Express routes for catalog, cart, checkout, seller operations, fulfillment, returns, reviews and balances |
| 03 Database | PostgreSQL schema, migration tracking, inventory ledger and relational constraints |
| 04 Security | Signed callbacks, session rotation, resource scoping, input checks and rate limits. Object uploads are outside the implemented surface |
| 05 Pricing and feeds | FastAPI quote and bulk normalization tests, including a bounded 1,000-row correctness exercise |
| 06 Recommendations | FastAPI explanations, category affinity and stable fallback. Candidate popularity uses demo inventory visibility as a synthetic signal |
| 07 Reservations | Concurrent PostgreSQL test, expiry test and stock ledger |
| 08 Third-party integrations | Local payment and shipping simulators and signed webhook tests. Vendor sandboxes, email and object storage are pending |
| 09 Docker | Multi-stage image definitions and Compose topology for web, API, pricing, PostgreSQL, Redis and workers |
| 10 Git collaboration | Pull request template and CODEOWNERS configuration guidance. Remote review and protection require the designated repository |
| 11 CI/CD | Verification and tagged release workflows. Remote runs require publication and configured environments |
| 12 Test suite | PostgreSQL integration, Python HTTPX and Playwright suites |
| 13 API documentation | OpenAPI machine-readable contract and Postman requests |
| 14 Deployment | Caddy configuration and deployment and restore procedures. A provisioned HTTPS environment and evidence are pending |
| 15 Incidents | Local regression cases and runbook. Full incident timeline and measured slow-query investigation are pending |
