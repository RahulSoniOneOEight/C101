"""Provision fiscal-year invoice number sequences (Phase 3.3 prerequisite).

Tryton refuses to post an account.invoice when its fiscal year has no invoice sequence
("To post invoice ..., you must define a sequence on fiscal year ..."). The initial
production database had fiscal years and open periods but zero invoice-sequence rows.

Run as admin through trytond-console:

    docker cp services/backend/scripts/tryton/provision-invoice-sequences.py \
      bazarbee-production-tryton-1:/tmp/provision-invoice-sequences.py
    docker exec bazarbee-production-tryton-1 \
      trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
      --lock-table ir_sequence --lock-table account_fiscalyear_invoice_sequence \
      -f /tmp/provision-invoice-sequences.py

Idempotently creates, for every open fiscal year:
- four strict sequences (type account_invoice.sequence_type_account_invoice):
  supplier invoice BILL-IN-, supplier credit note CN-IN-, customer invoice INV-,
  customer credit note CN-OUT- (padding 4, increment 1),
- one account.fiscalyear.invoice_sequence row linking them to the fiscal year.
"""
from trytond.pool import Pool
from trytond.transaction import Transaction

pool = Pool()
FiscalYear = pool.get('account.fiscalyear')
InvoiceSequence = pool.get('account.fiscalyear.invoice_sequence')
Sequence = pool.get('ir.sequence.strict')
ModelData = pool.get('ir.model.data')

try:
    seq_type_id = ModelData.get_id('account_invoice', 'sequence_type_account_invoice')
except Exception as error:
    raise SystemExit(f'account_invoice.sequence_type_account_invoice xmlid missing: {error}')
print('SEQ_TYPE', seq_type_id)

SPECS = [
    ('in_invoice_sequence', 'Supplier Invoice', 'BILL-IN-'),
    ('in_credit_note_sequence', 'Supplier Credit Note', 'CN-IN-'),
    ('out_invoice_sequence', 'Customer Invoice', 'INV-'),
    ('out_credit_note_sequence', 'Customer Credit Note', 'CN-OUT-'),
]

fiscalyears = FiscalYear.search([('state', '=', 'open')], order=[('company', 'ASC'), ('id', 'ASC')])
for fy in fiscalyears:
    company = fy.company
    with Transaction().set_context(company=company.id, companies=[company.id]):
        existing = InvoiceSequence.search([
            ('fiscalyear', '=', fy.id),
            ('company', '=', company.id),
        ])
        if existing:
            print('FY', fy.id, fy.name, 'company', company.id, 'existing sequences', len(existing))
            continue
        values = {'company': company.id, 'fiscalyear': fy.id, 'period': None}
        created_ids = []
        for field, label, prefix in SPECS:
            seq = Sequence.create([{
                'name': f'{label} {fy.name} - {company.party.name}',
                'sequence_type': seq_type_id,
                'company': company.id,
                'prefix': prefix,
                'padding': 4,
                'number_increment': 1,
            }])[0]
            values[field] = seq.id
            created_ids.append(seq.id)
        row = InvoiceSequence.create([values])[0]
        print('CREATED', fy.id, fy.name, 'company', company.id, 'invoice_sequence', row.id, 'sequences', created_ids)
transaction.commit()
print('DONE fiscalyears', len(fiscalyears))
