BEGIN;

CREATE TABLE IF NOT EXISTS users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id text NOT NULL UNIQUE,
    name text NOT NULL,
    email text NOT NULL UNIQUE,
    role text NOT NULL CHECK (role IN ('USER', 'ADMIN')),
    is_confirmed boolean NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS products (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id text NOT NULL UNIQUE,
    name text NOT NULL,
    price_cents integer NOT NULL CHECK (price_cents >= 0)
);

CREATE TABLE IF NOT EXISTS sales (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    business_id text NOT NULL UNIQUE,
    product_id uuid NOT NULL REFERENCES products(id),
    open boolean NOT NULL DEFAULT true,
    stock integer NOT NULL CHECK (stock >= 0)
);

CREATE TABLE IF NOT EXISTS reservations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id text NOT NULL REFERENCES sales(business_id),
    user_id text NOT NULL REFERENCES users(business_id),
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (sale_id, user_id)
);

COMMIT;
