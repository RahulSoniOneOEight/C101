from datetime import date
from trytond.pool import Pool

Party = pool.get('party.party')
Company = pool.get('company.company')
Currency = pool.get('currency.currency')
Type = pool.get('account.account.type')
Account = pool.get('account.account')
FiscalYear = pool.get('account.fiscalyear')
Period = pool.get('account.period')
Sequence = pool.get('ir.sequence.strict')
Journal = pool.get('account.journal')
Tax = pool.get('account.tax')
User = pool.get('res.user')

TYPES = {
    'Asset': ('balance', {'assets': True}),
    'Receivable': ('balance', {'assets': True, 'receivable': True}),
    'Bank': ('balance', {'assets': True}),
    'Cash': ('balance', {'assets': True}),
    'Stock': ('balance', {'assets': True, 'stock': True}),
    'Liability': ('balance', {'assets': False}),
    'Payable': ('balance', {'assets': False, 'payable': True}),
    'Equity': ('balance', {'assets': False}),
    'Tax Asset': ('balance', {'assets': True}),
    'Tax Liability': ('balance', {'assets': False}),
    'Revenue': ('income', {'revenue': True}),
    'Expense': ('income', {'expense': True}),
}

PLATFORM = [
    ('1100', 'Bank - Operating', 'Bank', False),
    ('1110', 'Cash - Office', 'Cash', False),
    ('1120', 'Cash / UPI Clearing - COD', 'Asset', False),
    ('1130', 'Payment Gateway Clearing - Prepaid', 'Asset', False),
    ('1200', 'Seller Receivable - COD Dues', 'Receivable', True),
    ('1210', 'Seller Receivable - Other', 'Receivable', True),
    ('1300', 'GST Input Credit', 'Tax Asset', False),
    ('1400', 'TDS Receivable', 'Asset', False),
    ('2100', 'Seller Payable - Prepaid', 'Payable', True),
    ('2110', 'Refunds Payable', 'Liability', False),
    ('2200', 'GST Output - Commission', 'Tax Liability', False),
    ('2210', 'TCS Payable - GST', 'Tax Liability', False),
    ('2220', 'TDS Payable - 194-O', 'Tax Liability', False),
    ('2230', 'TDS Payable - Other Sections', 'Tax Liability', False),
    ('2300', 'Accrued Expenses', 'Liability', False),
    ('2400', 'Deferred Revenue', 'Liability', False),
    ('3000', 'Share Capital', 'Equity', False),
    ('3100', 'Retained Earnings', 'Equity', False),
    ('3200', 'Current Year Earnings', 'Equity', False),
    ('4000', 'Commission Revenue - B2C', 'Revenue', False),
    ('4010', 'Commission Revenue - B2B', 'Revenue', False),
    ('4020', 'COD Fee Revenue', 'Revenue', False),
    ('4030', 'Advertising / Subscription Revenue', 'Revenue', False),
    ('4100', 'Commission Adjustments / Waivers', 'Revenue', False),
    ('5000', 'Payment Gateway Fees', 'Expense', False),
    ('5010', 'Bank Charges', 'Expense', False),
    ('5020', 'Bad Debt - Seller Dues', 'Expense', False),
    ('5030', 'Refund / Chargeback Loss', 'Expense', False),
    ('5040', 'Rounding Differences', 'Expense', False),
    ('5100', 'Seller Incentives', 'Expense', False),
    ('5200', 'Platform Operating Expenses', 'Expense', False),
]

TRADING = [
    ('1000', 'Property, Plant & Equipment', 'Asset', False),
    ('1010', 'Accumulated Depreciation', 'Asset', False),
    ('1020', 'Intangible Assets', 'Asset', False),
    ('1100', 'Inventory - Finished Goods', 'Stock', False),
    ('1110', 'Inventory - Goods in Transit', 'Stock', False),
    ('1120', 'Inventory - Damaged / Expired', 'Stock', False),
    ('1200', 'Trade Receivables - B2C', 'Receivable', True),
    ('1210', 'Trade Receivables - B2B', 'Receivable', True),
    ('1220', 'Provision for Doubtful Debts', 'Asset', False),
    ('1230', 'Advances to Suppliers', 'Asset', True),
    ('1240', 'GST Input - CGST', 'Tax Asset', False),
    ('1250', 'GST Input - SGST', 'Tax Asset', False),
    ('1260', 'GST Input - IGST', 'Tax Asset', False),
    ('1270', 'GST Input - RCM', 'Tax Asset', False),
    ('1280', 'TCS Receivable - GST', 'Asset', False),
    ('1290', 'TDS Receivable - 194-O', 'Asset', False),
    ('1300', 'TDS Receivable - Other Sections', 'Asset', False),
    ('1310', 'Prepaid Expenses', 'Asset', False),
    ('1320', 'Bank - Current Account', 'Bank', False),
    ('1330', 'Bank - Collection Account', 'Bank', False),
    ('1340', 'Cash - Office / Petty', 'Cash', False),
    ('1350', 'Payment Gateway Clearing', 'Asset', False),
    ('1360', 'Security Deposits', 'Asset', False),
    ('1370', 'Loans & Advances - Related Parties', 'Asset', True),
    ('2000', 'Trade Payables - Goods', 'Payable', True),
    ('2010', 'Trade Payables - Expenses', 'Payable', True),
    ('2020', 'Advances from Customers', 'Payable', True),
    ('2030', 'GST Output - CGST', 'Tax Liability', False),
    ('2040', 'GST Output - SGST', 'Tax Liability', False),
    ('2050', 'GST Output - IGST', 'Tax Liability', False),
    ('2060', 'GST Output - RCM', 'Tax Liability', False),
    ('2070', 'TCS Payable - GST', 'Tax Liability', False),
    ('2080', 'TDS Payable - 194-O', 'Tax Liability', False),
    ('2090', 'TDS Payable - Other Sections', 'Tax Liability', False),
    ('2100', 'Marketplace Dues Payable', 'Payable', True),
    ('2110', 'Accrued Expenses', 'Payable', False),
    ('2120', 'Bank Overdraft', 'Bank', False),
    ('2130', 'Term Loans', 'Liability', True),
    ('2140', 'Statutory Dues', 'Liability', False),
    ('2150', 'Deferred Revenue', 'Liability', False),
    ('3000', "Owner's Capital / Share Capital", 'Equity', False),
    ('3010', 'Retained Earnings', 'Equity', False),
    ('3020', 'Current Year Profit / Loss', 'Equity', False),
    ('3030', 'Drawings / Dividends', 'Equity', False),
    ('4000', 'Sales - B2C Goods', 'Revenue', False),
    ('4010', 'Sales - B2B Goods', 'Revenue', False),
    ('4020', 'Sales Returns - B2C', 'Revenue', False),
    ('4030', 'Sales Returns - B2B', 'Revenue', False),
    ('4040', 'Other Operating Income', 'Revenue', False),
    ('4050', 'Discount Received', 'Revenue', False),
    ('4060', 'Interest Income', 'Revenue', False),
    ('4070', 'Foreign Exchange Gain', 'Revenue', False),
    ('5000', 'Purchases - Goods', 'Expense', False),
    ('5010', 'Purchase Returns', 'Expense', False),
    ('5020', 'Freight Inward', 'Expense', False),
    ('5030', 'Customs Duty / Non-creditable Taxes', 'Expense', False),
    ('5040', 'Cost of Goods Sold', 'Expense', False),
    ('5050', 'Inventory Shrinkage / Damage', 'Expense', False),
    ('5060', 'Marketplace Commission', 'Expense', False),
    ('5070', 'Payment Gateway Fees', 'Expense', False),
    ('5080', 'Freight Outward', 'Expense', False),
    ('5090', 'Marketing & Advertising', 'Expense', False),
    ('5100', 'Salaries & Wages', 'Expense', False),
    ('5110', 'Rent', 'Expense', False),
    ('5120', 'Electricity & Utilities', 'Expense', False),
    ('5130', 'Professional Fees', 'Expense', False),
    ('5140', 'Audit Fees', 'Expense', False),
    ('5150', 'Insurance', 'Expense', False),
    ('5160', 'Office & Administrative Expenses', 'Expense', False),
    ('5170', 'Travel & Conveyance', 'Expense', False),
    ('5180', 'Bad Debts Written Off', 'Expense', False),
    ('5190', 'Depreciation', 'Expense', False),
    ('5200', 'Bank Charges', 'Expense', False),
    ('5210', 'Interest Expense', 'Expense', False),
    ('5220', 'Rounding Differences', 'Expense', False),
    ('5230', 'TDS/TCS Expense', 'Expense', False),
]

JOURNALS = [
    ('COD-DUES', 'COD seller dues', 'general'),
    ('COD-RCPT', 'COD dues receipts', 'cash'),
    ('PREPAID', 'Prepaid marketplace sale', 'general'),
    ('PAYOUT', 'Seller payout', 'cash'),
    ('REFUND', 'Buyer refund', 'general'),
    ('ADJ', 'Finance adjustment', 'general'),
]


def get_company(name):
    found = Company.search([('party.name', '=', name)])
    if found:
        return found[0]
    currencies = Currency.search([('code', '=', 'INR')])
    if not currencies:
        raise SystemExit('INR currency is not configured; load or create it before provisioning')
    party = Party.create([{'name': name, 'code': 'BBT' if name.endswith('Trading') else 'BBI'}])[0]
    company = Company.create([{'party': party.id, 'currency': currencies[0].id}])[0]
    return company


def ensure_types(company):
    result = {}
    for name, (statement, flags) in TYPES.items():
        found = Type.search([('name', '=', name), ('company', '=', company.id)])
        if found:
            result[name] = found[0]
        else:
            values = {'name': name, 'company': company.id, 'statement': statement}
            values.update(flags)
            result[name] = Type.create([values])[0]
    return result


def ensure_accounts(company, types, specs):
    existing = {a.code: a for a in Account.search([('company', '=', company.id)])}
    for code, name, type_name, party_required in specs:
        if code in existing:
            continue
        values = {
            'code': code,
            'name': name,
            'company': company.id,
            'type': types[type_name].id,
            'party_required': party_required,
            'reconcile': type_name in ('Receivable', 'Payable', 'Bank') or code in ('1120', '1130', '1350'),
        }
        Account.create([values])


def ensure_fiscal_year(company, label, prefix):
    found = FiscalYear.search([('name', '=', 'FY 2026-2027'), ('company', '=', company.id)])
    if found:
        return found[0]
    seq = Sequence.create([{
        'name': f'{label} Account Move',
        'sequence_type': 2,
        'company': company.id,
        'prefix': prefix,
        'padding': 6,
    }])[0]
    fy = FiscalYear.create([{
        'name': 'FY 2026-2027',
        'company': company.id,
        'start_date': date(2026, 4, 1),
        'end_date': date(2027, 3, 31),
        'move_sequence': seq.id,
    }])[0]
    periods = []
    for month in range(4, 16):
        year = 2026 + (month - 1) // 12
        m = ((month - 1) % 12) + 1
        start = date(year, m, 1)
        next_month = date(year + (m == 12), 1 if m == 12 else m + 1, 1)
        end = date.fromordinal(next_month.toordinal() - 1)
        periods.append({
            'name': f'{year}-{m:02d}',
            'fiscalyear': fy.id,
            'start_date': start,
            'end_date': end,
            'type': 'standard',
        })
    Period.create(periods)
    return fy


def ensure_journals():
    for code, name, type_ in JOURNALS:
        if not Journal.search([('code', '=', code)]):
            Journal.create([{'code': code, 'name': name, 'type': type_}])


platform = get_company('BazarBee India')
trading = get_company('BazarBee Trading')

for company in (platform, trading):
    types = ensure_types(company)
    ensure_fiscal_year(company, company.rec_name, 'BBI-' if company == platform else 'BBT-')

ensure_accounts(platform, ensure_types(platform), PLATFORM)
ensure_accounts(trading, ensure_types(trading), TRADING)
ensure_journals()

admin = User.search([('login', '=', 'admin')])[0]
User.write([admin], {'companies': [('add', [trading.id])]})

print('PLATFORM', platform.id, len(Account.search([('company', '=', platform.id)])))
print('TRADING', trading.id, len(Account.search([('company', '=', trading.id)])))
print('JOURNALS', [(j.code, j.name) for j in Journal.search([('code', 'in', [j[0] for j in JOURNALS])])])
print('FYS', [(f.company.rec_name, f.name, len(f.periods)) for f in FiscalYear.search([])])
transaction.commit()
