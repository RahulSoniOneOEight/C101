-- Idempotency guards for BazarBee -> Tryton posting.
-- Apply after the `bazarbee` module has added the reference fields.
-- Partial indexes allow historical/unrelated moves with a NULL reference.

CREATE UNIQUE INDEX IF NOT EXISTS account_move_bazarbee_reference_uniq
  ON account_move (bazarbee_reference)
  WHERE bazarbee_reference IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS stock_move_bazarbee_reference_uniq
  ON stock_move (bazarbee_reference)
  WHERE bazarbee_reference IS NOT NULL;
