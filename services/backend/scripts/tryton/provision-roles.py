import json

from trytond.pool import Pool
from trytond.transaction import Transaction

Group = pool.get('res.group')
Access = pool.get('ir.model.access')
RuleGroup = pool.get('ir.rule.group')
Rule = pool.get('ir.rule')

ROLES = {
    'BazarBee Finance Manager': {
        'account.move': 'crwd',
        'account.move.line': 'crwd',
        'account.move.reconciliation': 'crwd',
        'account.invoice': 'crwd',
        'account.invoice.line': 'crwd',
        'account.payment': 'crwd',
        'account.payment.journal': 'crwd',
        'account.journal': 'crwd',
        'account.period': 'crwd',
        'account.fiscalyear': 'crwd',
        'account.tax': 'crwd',
        'party.party': 'crwd',
        'company.company': 'r',
        'bazarbee.rule_cache': 'crwd',
    },
    'BazarBee AR': {
        'account.invoice': 'crw',
        'account.invoice.line': 'crw',
        'account.move': 'crw',
        'account.move.line': 'crw',
        'account.move.reconciliation': 'crw',
        'account.payment': 'crw',
        'party.party': 'crw',
        'account.journal': 'r',
        'account.period': 'r',
        'account.fiscalyear': 'r',
    },
    'BazarBee AP': {
        'purchase.purchase': 'crw',
        'purchase.line': 'crw',
        'account.invoice': 'crw',
        'account.invoice.line': 'crw',
        'account.move': 'crw',
        'account.move.line': 'crw',
        'account.move.reconciliation': 'crw',
        'account.payment': 'crw',
        'party.party': 'crw',
        'stock.move': 'r',
        'account.journal': 'r',
        'account.period': 'r',
        'account.fiscalyear': 'r',
    },
    'BazarBee Warehouse': {
        'stock.move': 'crw',
        'stock.shipment.in': 'crw',
        'stock.shipment.out': 'crw',
        'stock.location': 'crw',
        'stock.inventory': 'crw',
        'product.product': 'crw',
        'product.template': 'crw',
        'purchase.purchase': 'r',
        'purchase.line': 'r',
        'party.party': 'r',
    },
    'BazarBee Auditor': {
        'account.move': 'r',
        'account.move.line': 'r',
        'account.invoice': 'r',
        'account.invoice.line': 'r',
        'account.payment': 'r',
        'account.journal': 'r',
        'account.period': 'r',
        'account.fiscalyear': 'r',
        'account.tax': 'r',
        'party.party': 'r',
        'purchase.purchase': 'r',
        'purchase.line': 'r',
        'stock.move': 'r',
        'stock.location': 'r',
        'product.product': 'r',
        'product.template': 'r',
    },
}

for name, models in ROLES.items():
    group = Group.search([('name', '=', name)], limit=1)
    if group:
        group = group[0]
    else:
        group = Group.create([{'name': name}])[0]
    for model, perms in models.items():
        existing = Access.search([('group', '=', group.id), ('model', '=', model)], limit=1)
        if existing:
            continue
        Access.create([{
            'group': group.id,
            'model': model,
            'perm_read': 'r' in perms,
            'perm_write': 'w' in perms,
            'perm_create': 'c' in perms,
            'perm_delete': 'd' in perms,
        }])

print('GROUPS', [(g.id, g.name) for g in Group.search([('name', 'like', 'BazarBee %')])])
print('ACCESS_COUNT', len(Access.search([('group.name', 'like', 'BazarBee %')])))

# Tryton treats a model with no access record as unrestricted (`access is None`).
# Add an all-false global record for finance models so users without an explicit
# BazarBee grant are denied. Group grants still combine additively.
DENY_BASELINE_MODELS = ['account.move', 'account.move.line', 'bazarbee.rule_cache']
baseline_changes = []
for model in DENY_BASELINE_MODELS:
    with Transaction().set_context(active_test=False):
        existing = Access.search([
            ('group', '=', None),
            ('model', '=', model),
        ], limit=1)
    if existing:
        record = existing[0]
        if not record.active:
            Access.write([record], {'active': True})
            baseline_changes.append((model, 'activated'))
        continue
    Access.create([{
        'group': None,
        'model': model,
        'perm_read': False,
        'perm_write': False,
        'perm_create': False,
        'perm_delete': False,
    }])
    baseline_changes.append((model, 'created'))

print('DEFAULT_DENY_BASELINE', baseline_changes)

# Record-level party/bank scoping for AR and AP. Rules are additive per group:
# AR sees customer invoices/receivable payments; AP sees supplier bills/payable
# payments. Neither sees cash or statement journals.
RECORD_RULES = {
    'BazarBee AR': {
        'account.invoice': [['type', '=', 'out']],
        'account.payment': [['kind', '=', 'receivable']],
        'account.journal': [['type', 'not in', ['cash', 'statement']]],
    },
    'BazarBee AP': {
        'account.invoice': [['type', '=', 'in']],
        'account.payment': [['kind', '=', 'payable']],
        'account.journal': [['type', 'not in', ['cash', 'statement']]],
    },
}
rule_changes = []
for role, scopes in RECORD_RULES.items():
    group = Group.search([('name', '=', role)], limit=1)[0]
    for model, domain in scopes.items():
        name = f'{role} {model} scope'
        groups = RuleGroup.search([('name', '=', name)], limit=1)
        if groups:
            rule_group = groups[0]
            if group not in rule_group.groups:
                RuleGroup.write([rule_group], {
                    'groups': [('add', [group.id])],
                })
        else:
            rule_group = RuleGroup.create([{
                'name': name,
                'model': model,
                'groups': [('add', [group.id])],
                'global_p': False,
                'default_p': False,
                'perm_read': True,
                'perm_write': True,
                'perm_create': True,
                'perm_delete': True,
            }])[0]
            rule_changes.append((name, 'group'))
        serialized = json.dumps(domain)
        rules = Rule.search([('rule_group', '=', rule_group.id)], limit=1)
        if rules:
            if rules[0].domain != serialized:
                Rule.write([rules[0]], {'domain': serialized})
                rule_changes.append((name, 'updated'))
        else:
            Rule.create([{
                'rule_group': rule_group.id,
                'domain': serialized,
            }])
            rule_changes.append((name, 'rule'))

print('RECORD_RULES', rule_changes)
transaction.commit()
