"""QC: verify invoice/payment access for the five BazarBee roles.

Creates draft records inside the transaction and rolls them back.
"""

from datetime import date
from decimal import Decimal

from trytond.model.exceptions import AccessError
from trytond.pool import Pool
from trytond.transaction import Transaction

Company = pool.get('company.company')
Party = pool.get('party.party')
Invoice = pool.get('account.invoice')
InvoiceLine = pool.get('account.invoice.line')
Payment = pool.get('account.payment')
PaymentJournal = pool.get('account.payment.journal')
Journal = pool.get('account.journal')
Account = pool.get('account.account')
Currency = pool.get('currency.currency')
Uom = pool.get('product.uom')
User = pool.get('res.user')
Access = pool.get('ir.model.access')

company = Company.search([('party.name', '=', 'BazarBee Trading')])[0]
supplier = Party.search([('code', '=', 'SUP-QC')], limit=1)[0]

with Transaction().set_context(company=company.id):
    currency = Currency.search([('code', '=', 'INR')], limit=1)[0]
    unit = Uom.search([('name', '=', 'Unit')], limit=1)[0]
    expense = Account.search([('code', '=', '5000'), ('company', '=', company.id)], limit=1)[0]
    payable = Account.search([('code', '=', '2000'), ('company', '=', company.id)], limit=1)[0]
    expense_journal = Journal.search([('code', '=', 'EXP')], limit=1)[0]
    invoice = Invoice.create([{
        'company': company.id,
        'type': 'in',
        'party': supplier.id,
        'account': payable.id,
        'invoice_address': supplier.addresses[0].id,
        'invoice_date': date(2026, 12, 9),
        'currency': currency.id,
        'journal': expense_journal.id,
        'description': 'QC role denial invoice',
    }])[0]
    InvoiceLine.create([{
        'invoice': invoice.id,
        'type': 'line',
        'quantity': 1,
        'unit': unit.id,
        'unit_price': Decimal('10'),
        'description': 'QC role line',
        'account': expense.id,
    }])

    payment_journal = PaymentJournal.create([{
        'name': 'QC Manual Bank',
        'company': company.id,
        'currency': currency.id,
        'process_method': 'manual',
    }])[0]
    payment = Payment.create([{
        'company': company.id,
        'journal': payment_journal.id,
        'party': supplier.id,
        'amount': Decimal('10'),
        'date': date(2026, 12, 9),
        'kind': 'payable',
    }])[0]
    print('RECORDS', invoice.id, invoice.state, payment_journal.id,
          payment.id, payment.state)

models = {
    'account.invoice': invoice.id,
    'account.invoice.line': InvoiceLine.search(
        [('invoice', '=', invoice.id)], limit=1)[0].id,
    'account.payment': payment.id,
    'account.payment.journal': payment_journal.id,
}

for login in ('qc.warehouse', 'qc.auditor', 'qc.finance', 'qc.ar', 'qc.ap'):
    user = User.search([('login', '=', login)], limit=1)[0]
    with Transaction().set_user(user.id), Transaction().set_context(
            _check_access=True, company=company.id):
        results = []
        for model_name in models:
            modes = []
            for mode in ('read', 'write', 'create', 'delete'):
                try:
                    Access.check(model_name, mode)
                    modes.append(mode[0].upper())
                except AccessError:
                    modes.append('-')
            results.append(f'{model_name}={"".join(modes)}')
        print('ACCESS', login, ' '.join(results))

        for model_name, record_id, field_name in (
                ('account.invoice', invoice.id, 'description'),
                ('account.payment', payment.id, 'reference')):
            model = pool.get(model_name)
            try:
                model.read([record_id], ['id'])
                read_result = 'READ_OK'
            except AccessError:
                read_result = 'READ_DENIED'
            try:
                model.write(model.browse([record_id]), {field_name: 'QC role attempt'})
                write_result = 'WRITE_OK'
            except AccessError:
                write_result = 'WRITE_DENIED'
            print('RECORD', login, model_name, read_result, write_result)

transaction.rollback()

