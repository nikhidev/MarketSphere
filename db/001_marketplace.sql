CREATE TABLE IF NOT EXISTS accounts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('customer','seller','warehouse','support','admin'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  account_id bigint NOT NULL REFERENCES accounts ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sellers (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id bigint UNIQUE NOT NULL REFERENCES accounts,
  name text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','suspended')),
  commission_bps integer NOT NULL DEFAULT 1200 CHECK (commission_bps BETWEEN 0 AND 10000)
);
CREATE TABLE IF NOT EXISTS products (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  seller_id bigint NOT NULL REFERENCES sellers,
  name text NOT NULL,
  description text NOT NULL,
  category text NOT NULL,
  image text NOT NULL DEFAULT '/products/home.webp',
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS products_category_idx ON products(category,id) WHERE active;
CREATE TABLE IF NOT EXISTS skus (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id bigint NOT NULL REFERENCES products,
  code text NOT NULL UNIQUE,
  variant text NOT NULL,
  price integer NOT NULL CHECK (price BETWEEN 1 AND 10000000)
);
CREATE TABLE IF NOT EXISTS warehouses ( id integer PRIMARY KEY, name text NOT NULL );
CREATE TABLE IF NOT EXISTS inventory (
  sku_id bigint NOT NULL REFERENCES skus,
  warehouse_id integer NOT NULL REFERENCES warehouses,
  on_hand integer NOT NULL CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND on_hand),
  PRIMARY KEY (sku_id, warehouse_id)
);
CREATE TABLE IF NOT EXISTS stock_ledger (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sku_id bigint NOT NULL,
  warehouse_id integer NOT NULL,
  reference text NOT NULL,
  operation text NOT NULL,
  quantity integer NOT NULL CHECK (quantity <> 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (sku_id, warehouse_id) REFERENCES inventory,
  UNIQUE (sku_id, warehouse_id, reference, operation)
);
CREATE TABLE IF NOT EXISTS cart_items (
  customer_id bigint NOT NULL REFERENCES accounts,
  sku_id bigint NOT NULL REFERENCES skus,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
  PRIMARY KEY (customer_id,sku_id)
);
CREATE TABLE IF NOT EXISTS promotions (
  code text PRIMARY KEY,
  bps integer NOT NULL CHECK (bps BETWEEN 1 AND 5000),
  minimum integer NOT NULL CHECK (minimum >= 0),
  ends_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id uuid PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES accounts,
  request_key uuid NOT NULL,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','paid','partially_shipped','shipped','delivered','expired')),
  subtotal bigint NOT NULL CHECK (subtotal > 0),
  total bigint NOT NULL CHECK (total BETWEEN 0 AND subtotal),
  promotion_code text REFERENCES promotions,
  address text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(customer_id, request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_promo_per_customer ON orders (customer_id, promotion_code) WHERE promotion_code IS NOT NULL AND status <> 'expired';
CREATE INDEX IF NOT EXISTS expiration_queue ON orders(expires_at) WHERE status = 'reserved';
CREATE TABLE IF NOT EXISTS order_items (
  order_id uuid REFERENCES orders,
  sku_id bigint REFERENCES skus,
  warehouse_id integer NOT NULL REFERENCES warehouses,
  seller_id bigint NOT NULL REFERENCES sellers,
  name text NOT NULL,
  price integer NOT NULL CHECK (price > 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  net bigint NOT NULL CHECK (net >= 0),
  commission bigint NOT NULL CHECK (commission BETWEEN 0 AND net),
  shipment text CHECK (shipment IN ('shipped','delivered')),
  PRIMARY KEY(order_id, sku_id)
);
CREATE TABLE IF NOT EXISTS payments (
  order_id uuid PRIMARY KEY REFERENCES orders,
  provider_id text UNIQUE NOT NULL,
  amount bigint NOT NULL CHECK (amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS webhook_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider,event_id)
);
CREATE TABLE IF NOT EXISTS returns (
  id uuid PRIMARY KEY,
  order_id uuid NOT NULL,
  sku_id bigint NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','refunded','rejected')),
  FOREIGN KEY(order_id,sku_id) REFERENCES order_items,
  UNIQUE(order_id,sku_id)
);
CREATE TABLE IF NOT EXISTS refunds (
  return_id uuid PRIMARY KEY REFERENCES returns,
  provider_id text NOT NULL UNIQUE,
  amount bigint NOT NULL CHECK (amount >= 0)
);
CREATE TABLE IF NOT EXISTS reviews (
  customer_id bigint REFERENCES accounts,
  product_id bigint REFERENCES products,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL,
  PRIMARY KEY(customer_id,product_id)
);
INSERT INTO warehouses VALUES (1,'Central warehouse') ON CONFLICT DO NOTHING;
INSERT INTO promotions VALUES ('WELCOME10',1000,2000,'2099-01-01') ON CONFLICT DO NOTHING;
