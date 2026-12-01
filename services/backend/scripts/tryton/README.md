# Tryton journal posting adapter

Controlled bridge from the BazarBee COD journal to Tryton. It is **dry-run by default**.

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
