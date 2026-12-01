from decimal import Decimal
from trytond.pool import Pool

Company = pool.get('company.company')
Account = pool.get('account.account')
Tax = pool.get('account.tax')

TAXES = {
    'BazarBee India': [
        ('GST Output 18%', 'GST Output 18%', '18', '2200'),
        ('GST Input 18%', 'GST Input 18%', '18', '1300'),
        ('TCS GST 0.5%', 'TCS GST 0.5%', '0.5', '2210'),
    ],
    'BazarBee Trading': [
        ('GST Output CGST 9%', 'GST Output CGST 9%', '9', '2030'),
        ('GST Output SGST 9%', 'GST Output SGST 9%', '9', '2040'),
        ('GST Output IGST 18%', 'GST Output IGST 18%', '18', '2050'),
        ('GST Input CGST 9%', 'GST Input CGST 9%', '9', '1240'),
        ('GST Input SGST 9%', 'GST Input SGST 9%', '9', '1250'),
        ('GST Input IGST 18%', 'GST Input IGST 18%', '18', '1260'),
        ('TCS Receivable CGST 0.25%', 'TCS Receivable CGST 0.25%', '0.25', '1280'),
        ('TCS Receivable SGST 0.25%', 'TCS Receivable SGST 0.25%', '0.25', '1280'),
        ('TCS Receivable IGST 0.5%', 'TCS Receivable IGST 0.5%', '0.5', '1280'),
    ],
}

for company_name, specs in TAXES.items():
    company = Company.search([('party.name', '=', company_name)])[0]
    for name, description, rate, code in specs:
        if Tax.search([('name', '=', name), ('company', '=', company.id)]):
            continue
        account = Account.search([('code', '=', code), ('company', '=', company.id)])[0]
        Tax.create([{
            'name': name,
            'description': description,
            'type': 'percentage',
            'rate': Decimal(rate),
            'company': company.id,
            'invoice_account': account.id,
            'credit_note_account': account.id,
        }])
    print(company_name, [(t.name, str(t.rate)) for t in Tax.search([('company', '=', company.id)])])

transaction.commit()
