# Architecture

Express owns transactional commerce data in PostgreSQL. FastAPI accepts bounded inputs for quote calculation, feed normalization and recommendation ranking. It stores no commerce records. Next.js renders the storefront and operator interfaces and proxies the versioned API on the same origin. BullMQ schedules expiry jobs through Redis. The database decides which reservations qualify for release.

```mermaid
flowchart LR
  Browser --> Next[Next.js storefront]
  Next --> API[Express commerce API]
  API --> DB[(PostgreSQL)]
  API --> Pricing[FastAPI recommendations]
  Redis[(Redis)] --> Worker[BullMQ worker]
  Worker --> DB
  Payment[Signed sandbox event] --> API
```

```mermaid
erDiagram
  ACCOUNTS ||--o{ SESSIONS : signs_in
  ACCOUNTS ||--o| SELLERS : operates
  ACCOUNTS ||--o{ CART_ITEMS : owns
  ACCOUNTS ||--o{ ORDERS : places
  SELLERS ||--o{ PRODUCTS : lists
  PRODUCTS ||--o{ SKUS : includes
  PRODUCTS ||--o{ REVIEWS : receives
  SKUS ||--o{ INVENTORY : stocked_in
  WAREHOUSES ||--o{ INVENTORY : contains
  INVENTORY ||--o{ STOCK_LEDGER : records
  SKUS ||--o{ CART_ITEMS : added_to
  ORDERS ||--|{ ORDER_ITEMS : contains
  SKUS ||--o{ ORDER_ITEMS : sold_as
  ORDERS ||--o| PAYMENTS : captures
  PROMOTIONS o|--o{ ORDERS : discounts
  ORDER_ITEMS ||--o| RETURNS : requested_for
  RETURNS ||--o| REFUNDS : resolves
```

```mermaid
sequenceDiagram
  actor Customer
  participant API as Express
  participant DB as PostgreSQL
  participant W as Expiry worker
  Customer->>API: Checkout with idempotency key
  API->>DB: Lock customer and conditionally reserve each SKU
  DB-->>API: Commit order and stock ledger
  API-->>Customer: Reserved order
  alt Valid sandbox payment before expiry
    Customer->>API: Sandbox payment
    API->>DB: Lock order, record event, capture payment, decrement stock
  else Reservation expires
    W->>DB: Lock expired order, release stock, commit
  end
```

The API uses parameterized SQL through node-postgres. Direct queries keep the stock predicate, lock ordering and partial unique indexes visible in code. Monetary values use integer cents. Checkout allocates discounts across line items in SKU order and snapshots commissions at purchase time. Settlement totals include delivered items and account for requested or refunded returns.

For checkout, the account lock coordinates cart writes and retries. Conditional inventory updates prevent overselling across accounts. Payment, fulfillment and expiry lock the order first. Stock mutations occur in SKU order when more than one SKU is involved. Duplicate adjustments are tracked by their reference and stock ledger operation. Search is paginated and uses bounded substring matching. Full-text or trigram search would require workload measurement.
