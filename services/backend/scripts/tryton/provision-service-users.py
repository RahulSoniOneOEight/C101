"""Provision one Tryton service user per company.

Why separate users: Tryton caches the evaluated `company in companies` rule by
model and *group set*. A single user that switches companies can therefore serve
the first company's cached rule to later requests. Each service user below is
scoped to one company and carries a distinct marker group, so the cache key is
different and the company cannot flip. The marker group grants no model access;
it only separates the cache key.

Run as admin through trytond-console. Passwords are read from the environment
and are never printed. Existing users are updated in place.
"""

import os

from trytond.pool import Pool
from trytond.transaction import Transaction

Company = pool.get('company.company')
Party = pool.get('party.party')
Group = pool.get('res.group')
User = pool.get('res.user')

SERVICES = [
    {
        'login': 'bazarbee.india',
        'name': 'BazarBee India Service',
        'company': 'BazarBee India',
        'marker': 'BazarBee India Service',
        'password_env': 'TRYTON_INDIA_SERVICE_PASSWORD',
    },
    {
        'login': 'bazarbee.trading',
        'name': 'BazarBee Trading Service',
        'company': 'BazarBee Trading',
        'marker': 'BazarBee Trading Service',
        'password_env': 'TRYTON_TRADING_SERVICE_PASSWORD',
    },
]

BASE_GROUPS = [
    'BazarBee Finance Manager',
    'BazarBee Warehouse',
    'Purchase',
    'Purchase Administrator',
    'Statement',
]


def company_by_name(name):
    parties = Party.search([('name', '=', name)], limit=1)
    if not parties:
        raise RuntimeError(f'Company party not found: {name}')
    companies = Company.search([('party', '=', parties[0].id)], limit=1)
    if not companies:
        raise RuntimeError(f'Company not found: {name}')
    return companies[0]


def group_by_name(name):
    groups = Group.search([('name', '=', name)], limit=1)
    if not groups:
        raise RuntimeError(f'Group not found: {name}')
    return groups[0]


def marker_group(name):
    groups = Group.search([('name', '=', name)], limit=1)
    if groups:
        return groups[0]
    return Group.create([{'name': name}])[0]


for spec in SERVICES:
    company = company_by_name(spec['company'])
    marker = marker_group(spec['marker'])
    groups = [group_by_name(name) for name in BASE_GROUPS] + [marker]
    group_ids = [group.id for group in groups]
    password = os.environ.get(spec['password_env'])
    users = User.search([('login', '=', spec['login'])], limit=1)

    if users:
        user = users[0]
        extra_companies = [c.id for c in user.companies if c.id != company.id]
        if extra_companies:
            User.write([user], {'companies': [('remove', extra_companies)]})
        extra_groups = [g.id for g in user.groups if g.id not in group_ids]
        if extra_groups:
            User.write([user], {'groups': [('remove', extra_groups)]})
        User.write([user], {
            'name': spec['name'],
            'company': company.id,
            'companies': [('add', [company.id])],
            'groups': [('add', group_ids)],
            'active': True,
        })
        action = 'updated'
    else:
        if not password:
            raise RuntimeError(
                f"{spec['password_env']} is required to create {spec['login']}")
        user = User.create([{
            'login': spec['login'],
            'name': spec['name'],
            'company': company.id,
            'companies': [('add', [company.id])],
            'groups': [('add', group_ids)],
            'active': True,
        }])[0]
        action = 'created'

    if password:
        User.write([user], {'password': password})

    print('SERVICE_USER', action, user.login, 'company', company.id,
          company.party.name, 'groups', [group.name for group in groups])

transaction.commit()
