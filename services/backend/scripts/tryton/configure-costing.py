"""Configure BazaarBee Trading stock costing in Tryton.

`product.template.cost_price_method` is a multivalue field keyed by company.
Passing it to `Template.create()` does not persist the company-specific value;
it must be written explicitly inside the company context. This script sets the
company default and updates existing templates that already have stock moves,
so Trading products really use weighted average instead of falling back to
`fixed`.

Environment:
  TRYTOND_COMPANY       company name (default: BazarBee Trading)
  TRYTOND_COST_METHOD   average | fifo | fixed (default: average)
  TRYTOND_TEMPLATE_CODES optional comma-separated template codes to update
"""

import json
import os

from trytond.pool import Pool
from trytond.transaction import Transaction

Company = pool.get('company.company')
Configuration = pool.get('product.configuration')
Template = pool.get('product.template')
Move = pool.get('stock.move')

company_name = os.environ.get('TRYTOND_COMPANY', 'BazarBee Trading').strip()
method = os.environ.get('TRYTOND_COST_METHOD', 'average').strip()
if method not in {'average', 'fifo', 'fixed'}:
    raise SystemExit('TRYTOND_COST_METHOD must be average, fifo or fixed')

company = Company.search([('party.name', '=', company_name)], limit=1)
if not company:
    raise SystemExit(f'Unknown company: {company_name}')
company = company[0]

with Transaction().set_context(company=company.id):
    singleton = Configuration.get_singleton()
    if singleton is None:
        Configuration.create([{}])
        singleton = Configuration.get_singleton()
    if singleton is None:
        raise SystemExit('product.configuration singleton could not be created')
    previous_method = singleton.default_cost_price_method
    Configuration.write([singleton], {
        'default_cost_price_method': method,
    })
    configuration = Configuration.get_singleton()

    template_ids = {
        move.product.template.id
        for move in Move.search([('company', '=', company.id)])
        if move.product
    }
    codes = [
        code.strip()
        for code in os.environ.get('TRYTOND_TEMPLATE_CODES', '').split(',')
        if code.strip()
    ]
    if codes:
        template_ids.update(
            template.id
            for template in Template.search([('code', 'in', codes)])
        )

    updated = []
    for template in Template.browse(sorted(template_ids)):
        if template.cost_price_method == method:
            continue
        Template.write([template], {'cost_price_method': method})
        updated.append(template.code or template.rec_name)

    result = {
        'company': company.rec_name,
        'default_cost_price_method': {
            'before': previous_method,
            'after': configuration.default_cost_price_method,
        },
        'method': method,
        'templates_checked': len(template_ids),
        'templates_updated': updated,
    }
    print(json.dumps(result, indent=2))

transaction.commit()
