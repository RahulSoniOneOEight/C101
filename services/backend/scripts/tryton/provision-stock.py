from trytond.pool import Pool

Location = pool.get('stock.location')
Party = pool.get('party.party')

warehouses = Location.search([('type', '=', 'warehouse')], limit=1)
if not warehouses:
    raise SystemExit('No warehouse location configured in Tryton')
warehouse = warehouses[0]

created = []
for party in Party.search([('code', 'like', 'SELLER-%')]):
    seller_id = party.code.removeprefix('SELLER-')
    code = f'SELLER-{seller_id}'
    if Location.search([('code', '=', code)], limit=1):
        continue
    location = Location.create([{
        'name': f'Seller {party.name}',
        'code': code,
        'type': 'storage',
        'parent': warehouse.id,
    }])[0]
    created.append((location.id, location.code, location.name))

print('SELLER_LOCATIONS_CREATED', created)
print('SELLER_LOCATIONS', [(l.id, l.code, l.name) for l in Location.search([('code', 'like', 'SELLER-%')])])
transaction.commit()
