# Deployment and operations

Provision separate staging and production hosts. Install Docker Compose and Caddy, create the deployment directory at `~/marketsphere`, and put host-specific configuration in its `.env`. Set `DEMO_MODE=false`, `COOKIE_SECURE=true`, the exact HTTPS origin in `APP_ORIGIN`, and strong secrets for PostgreSQL and webhooks. Keep staging and production credentials distinct. Provision the first privileged account through a controlled database administration process. The Compose file binds only the web app to loopback and keeps the database on its internal network.

Point DNS to the appropriate host and install the supplied Caddy configuration. Allow incoming HTTPS and restrict SSH. Authenticate the deployment host to GHCR and configure SSH and host-key secrets on the GitHub environments. Require production reviewers through GitHub's environment settings. Run the release workflow from a verified revision. Record the storefront URL, API readiness result, TLS certificate and image SHA. Redeploy a prior full image SHA through the same workflow for application rollback. Review database compatibility before rolling back a release with schema changes.

Use an external HTTPS uptime check for `/api/health/ready`. Collect the API and worker JSON logs centrally. Monitor database capacity, reservation queue lag and worker failures. The admin metrics endpoint exposes per-process request and server-error counters. Record and investigate any payment event repeatedly rejected for mismatched provider identity or amount.

Use `docker compose exec -T db pg_dump -U marketsphere -Fc marketsphere > marketsphere.dump` from a shell that preserves binary stdout. Encrypt the backup, retain it according to the deployment policy, and store it off-host. Restore into an isolated database with `pg_restore --exit-on-error`. Compare order, stock ledger and payment counts, then check sample balances and run a checkout against the restored clone.

## Incident exercises

| Incident | Likely cause to investigate | Local regression or verification |
|---|---|---|
| Overselling | A read and write were committed independently | Race two buyers against one remaining unit and verify one reservation |
| Stale stock | An expiry worker is stopped or backlogged | Advance reservation expiry and assert that checkout can reserve the released unit |
| Payment and order mismatch | Wrong provider reference, amount, or expired reservation | Reject mismatched input and verify captured payment changes stock once |
| Slow search | Broad substring scans against an expanding catalog | Inspect `EXPLAIN (ANALYZE, BUFFERS)` on a representative synthetic dataset before selecting an index |
| Failed shipping callback | Delivery arrived before shipment or the signature was invalid | Reject out-of-order delivery, then apply shipment and replay |
| Duplicate refund | Repeated operator approval or retries | Run parallel approvals and verify one refund and one restock |

The table describes controlled local exercises and diagnostic hypotheses. A local PostgreSQL backup and restore is recorded in the verification notes. Production incident, TLS, monitoring, off-host backup and deployment evidence require a configured host.
