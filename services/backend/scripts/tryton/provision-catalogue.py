"""Provision Tryton procurement foundations for BazarBee Trading (Phase 0).

Run as admin through trytond-console:

    docker cp services/backend/scripts/tryton/provision-catalogue.py \
      bazarbee-production-tryton-1:/tmp/provision-catalogue.py
    docker exec bazarbee-production-tryton-1 \
      trytond-console -c /etc/tryton/trytond.conf -d buildkart_tryton \
      --lock-table product_category product_template party_party -f /tmp/provision-catalogue.py

Reads /tmp/catalogue-skus.json — a JSON array of {"sku": "...", "name": "..."} produced from the
live storefront catalogue — and idempotently:

1. creates the GOODS product category with the Trading company's expense (5000) and revenue (4000)
   accounts (product.category.account),
2. creates the placeholder supplier party SUP-001 ("Default Supplier") with an address so purchase
   orders have a valid vendor (replace with real vendors when available),
3. creates a purchasable + salable product.template / product.product for every SKU and writes
   the Unit UoM, GOODS category and flags in the Trading company context.

Nothing is printed that contains credentials. Safe to re-run.
"""
import json
import os

from trytond.pool import Pool
from trytond.transaction import Transaction

Company = pool.get('company.company')
Party = pool.get('party.party')
Address = pool.get('party.address')
Country = pool.get('country.country')
Account = pool.get('account.account')
Category = pool.get('product.category')
CategoryAccount = pool.get('product.category.account')
Template = pool.get('product.template')
Product = pool.get('product.product')
UoM = pool.get('product.uom')

TRADING_NAME = os.environ.get('TRYTOND_COMPANY', 'BazarBee Trading').strip()
CATALOGUE_PATH = os.environ.get('CATALOGUE_SKUS_JSON', '/tmp/catalogue-skus.json')
SUPPLIER_CODE = os.environ.get('DEFAULT_SUPPLIER_CODE', 'SUP-001').strip()
SUPPLIER_NAME = os.environ.get('DEFAULT_SUPPLIER_NAME', 'Default Supplier').strip()

trading = Company.search([('party.name', '=', TRADING_NAME)], limit=1)
if not trading:
    raise SystemExit(f'Unknown company: {TRADING_NAME}')
trading = trading[0]

with Transaction().set_context(company=trading.id, companies=[trading.id]):
    expense = Account.search([('code', '=', '5000'), ('company', '=', trading.id)], limit=1)
    revenue = Account.search([('code', '=', '4000'), ('company', '=', trading.id)], limit=1)
    if not expense or not revenue:
        raise SystemExit('Trading company accounts 5000/4000 are missing')
    expense, revenue = expense[0], revenue[0]

    category = Category.search([('code', '=', 'GOODS')], limit=1)
    if category:
        category = category[0]
        if not category.accounting:
            Category.write([category], {'accounting': True})
    else:
        category = Category.create([{'name': 'Goods', 'code': 'GOODS', 'accounting': True}])[0]
    print('CATEGORY', category.id, category.code, category.name, 'accounting=', category.accounting)
    account_row = CategoryAccount.search(
        [('category', '=', category.id), ('company', '=', trading.id)], limit=1
    )
    if account_row:
        CategoryAccount.write(account_row, {
            'account_expense': expense.id,
            'account_revenue': revenue.id,
        })
    else:
        CategoryAccount.create([{
            'category': category.id,
            'company': trading.id,
            'account_expense': expense.id,
            'account_revenue': revenue.id,
        }])
    print('CATEGORY', category.id, category.code, category.name)

    unit = UoM.search([('name', '=', 'Unit')], limit=1)
    if not unit:
        raise SystemExit('Unit UoM not found')
    unit = unit[0]

    # Placeholder supplier (Phase 0.3): replace with real vendors when known.
    payable = Account.search([('code', '=', '2000'), ('company', '=', trading.id)], limit=1)
    supplier = Party.search([('code', '=', SUPPLIER_CODE)], limit=1)
    if supplier:
        supplier = supplier[0]
    else:
        values = {'name': SUPPLIER_NAME, 'code': SUPPLIER_CODE}
        if payable:
            values['account_payable'] = payable[0].id
        supplier = Party.create([values])[0]
        print('SUPPLIER_CREATED', supplier.id)

    addresses = supplier.addresses or []
    if not addresses:
        india = Country.search([('code', '=', 'IN')], limit=1)
        if not india:
            india = Country.create([{'name': 'India', 'code': 'IN', 'code3': 'IND'}])
            print('COUNTRY_CREATED', india[0].id)
        india = india[0]
        address_values = {
            'party': supplier.id,
            'party_name': SUPPLIER_NAME,
            'street_name': 'Supplier Address',
            'city': 'Banswara',
            'postal_code': '327001',
            'country': india.id,
        }
        try:
            Address.create([address_values])
        except Exception as error:  # noqa: BLE001 - older/newer address layouts
            print('ADDRESS_CREATE_RETRY', str(error)[:160])
            address_values.pop('street_name', None)
            address_values['street_unstructured'] = 'Supplier Address'
            Address.create([address_values])
        print('SUPPLIER_ADDRESS_CREATED', supplier.id)

    if payable and not supplier.account_payable:
        Party.write([supplier], {'account_payable': payable[0].id})
    addresses = supplier.addresses or []
    print('SUPPLIER', supplier.id, supplier.code, supplier.name, 'addresses=', len(addresses))

    with open(CATALOGUE_PATH, 'r', encoding='utf-8') as handle:
        catalogue = json.load(handle)
    print('CATALOGUE_SKUS', len(catalogue))

    created = updated = unchanged = failed = 0
    for item in catalogue:
        sku = str(item.get('sku') or '').strip()
        name = str(item.get('name') or sku).strip()
        if not sku:
            continue
        try:
            template = Template.search([('code', '=', sku)], limit=1)
            if template:
                template = template[0]
            else:
                template = Template.create([{
                    'name': name,
                    'code': sku,
                    'type': 'goods',
                    'default_uom': unit.id,
                }])[0]
                created += 1
            products = Product.search([('template', '=', template.id)], limit=1)
            if not products:
                Product.create([{'template': template.id}])
            patch = {}
            if not template.purchasable:
                patch['purchasable'] = True
            if not template.salable:
                patch['salable'] = True
            if not template.purchase_uom:
                patch['purchase_uom'] = unit.id
            if not template.sale_uom:
                patch['sale_uom'] = unit.id
            if not template.account_category:
                patch['account_category'] = category.id
            if patch:
                Template.write([template], patch)
                updated += 1
            else:
                unchanged += 1
        except Exception as error:  # noqa: BLE001 - report each SKU and continue
            failed += 1
            print('FAILED', sku, str(error)[:180])
    print(json.dumps({
        'created': created,
        'updated': updated,
        'unchanged': unchanged,
        'failed': failed,
        'templates_total': len(Template.search([])),
    }))
    transaction.commit()
