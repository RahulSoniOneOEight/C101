import json
import os
from datetime import date

from trytond.pool import Pool
from trytond.transaction import Transaction

Company = pool.get('company.company')
Account = pool.get('account.account')
Line = pool.get('account.move.line')

period = os.environ.get('TRYTOND_REPORT_PERIOD', '').strip()
company_name = os.environ.get('TRYTOND_REPORT_COMPANY', 'BazarBee India').strip()
if len(period) != 7 or period[4] != '-':
    raise SystemExit('TRYTOND_REPORT_PERIOD must be YYYY-MM')
year, month = (int(part) for part in period.split('-'))
start = date(year, month, 1)
end = date(year + (month == 12), 1 if month == 12 else month + 1, 1)
end = date.fromordinal(end.toordinal() - 1)

company = Company.search([('party.name', '=', company_name)], limit=1)
if not company:
    raise SystemExit(f'Unknown company: {company_name}')
company = company[0]

accounts = {
    'gst_output': ['2200'],
    'gst_input': ['1300'],
    'tcs_payable': ['2210'],
    'tds_payable': ['2220', '2230'],
}

with Transaction().set_context(company=company.id):
    result = {'period': period, 'company': company.rec_name, 'currency': 'INR', 'accounts': {}}
    for label, codes in accounts.items():
        rows = Account.search([('code', 'in', codes), ('company', '=', company.id)])
        lines = Line.search([
            ('account', 'in', [row.id for row in rows]),
            ('move.date', '>=', start),
            ('move.date', '<=', end),
            ('move.state', '=', 'posted'),
        ])
        debit = sum((line.debit for line in lines), 0)
        credit = sum((line.credit for line in lines), 0)
        result['accounts'][label] = {
            'codes': codes,
            'debit': str(debit),
            'credit': str(credit),
            'net_credit': str(credit - debit),
            'lines': len(lines),
        }
    result['gst_output_net'] = result['accounts']['gst_output']['net_credit']
    result['tcs_payable_net'] = result['accounts']['tcs_payable']['net_credit']
    print(json.dumps(result, indent=2))
