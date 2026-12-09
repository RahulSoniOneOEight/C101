# Tryton journal posting adapter

Controlled bridge from the BazarBee COD journal to Tryton. It is **dry-run by default**.

## Preferred runtime path

Production posting should use the service in
`services/experience-api/src/tryton/posting.ts` through
`TrytonPostingOutbox` (`services/experience-api/src/tryton/outbox.ts`). It:

- stores a unique `bazarbee_reference` on the Tryton move;
- returns the existing move on retry instead of creating a duplicate;
- deletes a half-built draft if posting fails;
- records the Tryton move ID and number in the outbox.

The manual script below remains useful for dry-run/reconciliation and for an operator
posting a reviewed journal.

## Idempotency indexes

After activating the custom `bazarbee` module, apply:

```sh
psql "$DATABASE_URL" -f services/tryton/scripts/idempotency.sql
```

The image can also apply it on startup with `TRYTON_APPLY_IDEMPOTENCY_INDEXES=1`.

## Seller locations

Create one storage location per seller party:
```sh
docker cp services/backend/scripts/tryton/provision-stock.py \
  bazarbee-production-tryton-1:/tmp/provision-stock.py
docker exec bazarbee-production-tryton-1 \
  trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
  --lock-table stock_location -f /tmp/provision-stock.py
```

## Roles and access

Provision the finance, AR, AP, warehouse and auditor groups:

```sh
docker cp services/backend/scripts/tryton/provision-roles.py \
  bazarbee-production-tryton-1:/tmp/provision-roles.py
docker exec bazarbee-production-tryton-1 \
  trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
  --lock-table res_group ir_model_access -f /tmp/provision-roles.py
```

Assign users to the groups and review global access records; group provisioning alone
does not override Tryton's default model access.

## Company service users (multi-company isolation)

Tryton caches the evaluated company rule per model and group set. Use one service user
per company instead of switching companies on one login:

```sh
docker cp services/backend/scripts/tryton/provision-service-users.py \
  bazarbee-production-tryton-1:/tmp/provision-service-users.py
docker exec \
  -e TRYTON_INDIA_SERVICE_PASSWORD="$TRYTON_INDIA_SERVICE_PASSWORD" \
  -e TRYTON_TRADING_SERVICE_PASSWORD="$TRYTON_TRADING_SERVICE_PASSWORD" \
  bazarbee-production-tryton-1 \
  trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
  -f /tmp/provision-service-users.py
```

The script creates `bazarbee.india` and `bazarbee.trading` with a single company,
finance/warehouse/purchase/statement access, and a distinct cache-marker group. Then set:

```sh
TRYTON_USERNAME=bazarbee.india
TRYTON_PASSWORD=...
TRYTON_INDIA_USERNAME=bazarbee.india
TRYTON_INDIA_PASSWORD=...
TRYTON_TRADING_USERNAME=bazarbee.trading
TRYTON_TRADING_PASSWORD=...
TRYTON_INDIA_COMPANY_ID=1
TRYTON_TRADING_COMPANY_ID=2
```

When the Trading credentials are absent the service falls back to one shared login and
logs that multi-company isolation is off. Do not use the shared admin login for
production traffic across both companies.

Run the provisioner before starting Tryton. If you change an existing service user's
groups while Tryton is running, restart Tryton so the new group set is picked up.

## Input

Download **Journal JSON** from Admin → Finance → Settlements for the period. The file uses
minor units and contains `company`, `journal`, `date`, `reference` and balanced `lines`.

## Run (dry run)

```sh
docker cp post-journal.py bazarbee-production-tryton-1:/tmp/post-journal.py
docker cp bazarbee-cod-journal-2026-12.json bazarbee-production-tryton-1:/tmp/journal.json
docker exec \
  -e TRYTON_JOURNAL_JSON=/tmp/journal.json \
  bazarbee-production-tryton-1 \
  trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
  --lock-table account_fiscalyear account_period account_journal_period \
  --lock-records ir_sequence_strict=1 \
  -f /tmp/post-journal.py
```

`ir_sequence_strict` is the fiscal-year move sequence for `BazarBee India` (currently `1`).
Find it with:

```sh
docker exec bazarbee-production-postgres-1 psql -U bazarbee -d buildkart_tryton -Atc \
  "select id,name,company from ir_sequence_strict;"
```

## Post

Add `-e TRYTON_POST=1` to the `docker exec` command. The adapter:

1. resolves company, journal, open period, accounts and seller party;
2. rejects unknown/closed accounts, missing parties and unbalanced entries;
3. creates the move and lines, posts it, and commits;
4. prints the move number.

After posting, compare the Tryton trial balance to the journal CSV. Keep the CSV/JSON as
the immutable audit companion.

## Safety

- Never post a period already closed.
- Back up Tryton before the first posting:
  `pg_dump -U bazarbee -d buildkart_tryton`.
- Run dry-run first and review every line.
- Do not post while a period is being reconciled.
- Actual posting is a finance-authorized action.
