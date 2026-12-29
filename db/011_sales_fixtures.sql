BEGIN;

INSERT INTO users (business_id, name, email, role, is_confirmed) VALUES
    ('U1', 'Léa', 'lea@example.test', 'USER', true),
    ('U2', 'Sam', 'sam@example.test', 'USER', true),
    ('A1', 'Admin', 'admin@example.test', 'ADMIN', true)
ON CONFLICT (business_id) DO NOTHING;

INSERT INTO products (business_id, name, price_cents) VALUES
    ('P1', 'Casque', 8900),
    ('P2', 'Clavier', 5900)
ON CONFLICT (business_id) DO NOTHING;

INSERT INTO sales (business_id, product_id, stock) VALUES
    ('S1', (SELECT id FROM products WHERE business_id = 'P1'), 1),
    ('S2', (SELECT id FROM products WHERE business_id = 'P2'), 3)
ON CONFLICT (business_id) DO NOTHING;

COMMIT;
