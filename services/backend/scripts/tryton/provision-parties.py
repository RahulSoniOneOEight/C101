from trytond.pool import Pool

Party = pool.get('party.party')
Account = pool.get('account.account')
Company = pool.get('company.company')

SELLERS = [
    ('sel_01M81RWGR3YWGXS6M1YPMC75N1', 'BuildMaster Supplies'),
    ('sel_01M81RWH7P9AEFKB1R74JGS2G1', 'PowerMax Depot'),
    ('sel_01M81RWHQ3THA8FH1PQZ0RTGK7', 'AquaFlow Supplies'),
    ('sel_01M81RWJ6SGEFKHYFHCS0BQS7Q', 'UrbanBuild Supply'),
]
company = Company.search([('party.name', '=', 'BazarBee India')])[0]
receivable = Account.search([('code', '=', '1200'), ('company', '=', company.id)])[0]
payable = Account.search([('code', '=', '2100'), ('company', '=', company.id)])[0]
for seller_id, name in SELLERS:
    code = f'SELLER-{seller_id}'
    found = Party.search([('code', '=', code)])
    if found:
        continue
    with transaction.set_context(company=company.id):
        Party.create([{
            'name': name,
            'code': code,
            'account_receivable': receivable.id,
            'account_payable': payable.id,
        }])
print([(p.code, p.name) for p in Party.search([('code', 'like', 'SELLER-%')])])
transaction.commit()
