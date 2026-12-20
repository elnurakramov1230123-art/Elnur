-- Manual card-to-card transfers: the customer uploads a receipt, the owner checks
-- the money arrived in their bank and confirms. A receipt alone never marks an order paid.
ALTER TABLE order_files DROP CONSTRAINT IF EXISTS order_files_role_check;
ALTER TABLE order_files ADD CONSTRAINT order_files_role_check CHECK (role IN ('source','result','receipt'));

CREATE TABLE card_payments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id        UUID NOT NULL REFERENCES orders(id),
  amount_tiyin    BIGINT NOT NULL CHECK (amount_tiyin > 0),
  receipt_file_id UUID REFERENCES order_files(id),
  channel         TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','rejected','conflict')),
  decided_by      TEXT,
  decided_at      TIMESTAMPTZ,
  owner_alerted   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX card_payments_one_pending ON card_payments(order_id) WHERE status='pending';
CREATE UNIQUE INDEX card_payments_one_confirmed ON card_payments(order_id) WHERE status='confirmed';
CREATE INDEX card_payments_decided_idx ON card_payments(status, decided_at);
