CREATE TABLE IF NOT EXISTS room_history (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sale_id text NOT NULL REFERENCES sales(business_id),
    user_id text NOT NULL REFERENCES users(business_id),
    body text NOT NULL,
    kind text NOT NULL CHECK (kind IN ('text', 'image')),
    sent_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS room_history_by_sale ON room_history(sale_id, id);
