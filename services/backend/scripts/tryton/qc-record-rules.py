"""QC: verify AR/AP record-level party and bank scoping.

Creates sample customer/supplier invoices and receivable/payable payments inside
the transaction and rolls them back.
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

company = Company.search([('party.name', '=', 'BazarBee Trading')])[0]
supplier = Party.search([('code', '=', 'SUP-QC')], limit=1)[0]

with Transaction().set_context(company=company.id):
    currency = Currency.search([('code', '=', 'INR')], limit=1)[0]
    unit = Uom.search([('name', '=', 'Unit')], limit=1)[0]
    revenue = Account.search([('code', '=', '4000'), ('company', '=', company.id)], limit=1)[0]
    receivable = Account.search([('code', '=', '1200'), ('company', '=', company.id)], limit=1)[0]
    revenue_journal = Journal.search([('code', '=', 'REV')], limit=1)[0]

    customer_invoice = Invoice.create([{
        'company': company.id,
        'type': 'out',
        'party': supplier.id,
        'account': receivable.id,
        'invoice_address': supplier.addresses[0].id,
        'invoice_date': date(2026, 12, 9),
        'currency': currency.id,
        'journal': revenue_journal.id,
        'description': 'QC customer invoice for record rules',
    }])[0]
    InvoiceLine.create([{
        'invoice': customer_invoice.id,
        'type': 'line',
        'quantity': 1,
        'unit': unit.id,
        'unit_price': Decimal('10'),
        'description': 'QC customer line',
        'account': revenue.id,
    }])

    payment_journal = PaymentJournal.create([{
        'name': 'QC Record Rule Bank',
        'company': company.id,
        'currency': currency.id,
        'process_method': 'manual',
    }])[0]
    payable_payment = Payment.create([{
        'company': company.id,
        'journal': payment_journal.id,
        'party': supplier.id,
        'amount': Decimal('10'),
        'date': date(2026, 12, 9),
        'kind': 'payable',
    }])[0]
    receivable_payment = Payment.create([{
        'company': company.id,
        'journal': payment_journal.id,
        'party': supplier.id,
        'amount': Decimal('10'),
        'date': date(2026, 12, 9),
        'kind': 'receivable',
    }])[0]

    supplier_invoice = Invoice.search([('type', '=', 'in'), ('state', '=', 'posted')], limit=1)[0]
    print('RECORDS', supplier_invoice.id, supplier_invoice.type,
          customer_invoice.id, customer_invoice.type,
          payable_payment.id, payable_payment.kind,
          receivable_payment.id, receivable_payment.kind)

    for login in ('qc.ar', 'qc.ap', 'qc.finance', 'qc.auditor'):
        user = User.search([('login', '=', login)], limit=1)[0]
        with Transaction().set_user(user.id), Transaction().set_context(
                _check_access=True, company=company.id):
            invoices = Invoice.search([], limit=100)
            invoice_types = sorted({i.type for i in Invoice.browse(invoices)})
            payments = Payment.search([], limit=100)
            payment_kinds = sorted({p.kind for p in Payment.browse(payments)})
            journals = Journal.search([], limit=100)
            journal_types = sorted({j.type for j in Journal.browse(journals)})
            print('VISIBLE', login, 'invoice_types', invoice_types,
                  'payment_kinds', payment_kinds,
                  'journal_types', journal_types)

            checks = []
            for label, model, record_id in (
                    ('supplier_invoice', Invoice, supplier_invoice.id),
                    ('customer_invoice', Invoice, customer_invoice.id),
                    ('payable_payment', Payment, payable_payment.id),
                    ('receivable_payment', Payment, receivable_payment.id)):
                try:
                    model.read([record_id], ['id'])
                    checks.append(f'{label}=READ_OK')
                except AccessError:
                    checks.append(f'{label}=DENIED')
            print('RECORD_READ', login, ' '.join(checks))

            try:
                Invoice.write(Invoice.browse([supplier_invoice.id]),
                              {'description': 'AR attempted supplier bill'})
                print('SUPPLIER_WRITE', login, 'ALLOWED')
            except AccessError:
                print('SUPPLIER_WRITE', login, 'DENIED')
            try:
                Invoice.write(Invoice.browse([customer_invoice.id]),
                              {'description': 'AP attempted customer invoice'})
                print('CUSTOMER_WRITE', login, 'ALLOWED')
            except AccessError:
                print('CUSTOMER_WRITE', login, 'DENIED')

transaction.rollback()
