"""
Controlled BazarBee journal -> Tryton importer.

Run inside the Tryton container with trytond-console. The default is a dry run;
set TRYTON_POST=1 to create and post the move.

Required environment:
  TRYTON_JOURNAL_JSON=/path/to/journal.json
Optional:
  TRYTON_POST=1

JSON shape:
{
  "company": "BazarBee India",
  "journal": "COD-DUES",
  "date": "2026-12-01",
  "description": "COD dues 2026-12",
  "reference": "COD-2026-12",
  "lines": [
    {"account": "1200", "party": "SELLER-sel_...", "debit": 15816, "credit": 0},
    {"account": "4000", "debit": 0, "credit": 11970}
  ]
}

Amounts are minor units by default (paise). Set "amount_unit": "major" to use rupees.
"""
import json
import os
from datetime import datetime
from decimal import Decimal

from trytond.pool import Pool

Move = pool.get('account.move')
Line = pool.get('account.move.line')
Company = pool.get('company.company')
Account = pool.get('account.account')
Journal = pool.get('account.journal')
Period = pool.get('account.period')
Party = pool.get('party.party')

path = os.environ.get('TRYTON_JOURNAL_JSON', '').strip()
post = os.environ.get('TRYTON_POST', '').strip() == '1'
if not path:
    raise SystemExit('TRYTON_JOURNAL_JSON is required')

with open(path, 'r', encoding='utf-8') as handle:
    data = json.load(handle)

company = Company.search([('party.name', '=', data['company'])])
if not company:
    raise SystemExit(f"Unknown company: {data['company']}")
company = company[0]
journal = Journal.search([('code', '=', data['journal'])])
if not journal:
    raise SystemExit(f"Unknown journal: {data['journal']}")
journal = journal[0]
date = datetime.strptime(data['date'], '%Y-%m-%d').date()
periods = Period.search([
    ('fiscalyear.company', '=', company.id),
    ('start_date', '<=', date),
    ('end_date', '>=', date),
    ('state', '=', 'open'),
])
if not periods:
    raise SystemExit(f'No open period for {date} in {company.rec_name}')
period = periods[0]

lines = data.get('lines') or []
if not lines:
    raise SystemExit('Journal has no lines')
unit = data.get('amount_unit', 'minor')
divisor = Decimal('100') if unit == 'minor' else Decimal('1')
prepared = []
debit_total = Decimal('0')
credit_total = Decimal('0')
for index, item in enumerate(lines, start=1):
    account = Account.search([
        ('code', '=', str(item['account'])),
        ('company', '=', company.id),
        ('closed', '!=', True),
    ])
    if not account:
        raise SystemExit(f"Line {index}: unknown account {item['account']}")
    account = account[0]
    debit = Decimal(str(item.get('debit', 0))) / divisor
    credit = Decimal(str(item.get('credit', 0))) / divisor
    if debit and credit:
        raise SystemExit(f'Line {index}: debit and credit are both set')
    if debit < 0 or credit < 0:
        raise SystemExit(f'Line {index}: negative amount')
    party = None
    if item.get('party'):
        parties = Party.search([('code', '=', item['party'])])
        if not parties:
            raise SystemExit(f"Line {index}: unknown party {item['party']}")
        party = parties[0]
    if account.party_required and not party:
        raise SystemExit(f'Line {index}: party is required for account {account.code}')
    prepared.append({
        'account': account,
        'party': party,
        'debit': debit,
        'credit': credit,
        'description': item.get('description') or data.get('description'),
    })
    debit_total += debit
    credit_total += credit

if debit_total != credit_total:
    raise SystemExit(f'Unbalanced journal: debit {debit_total} credit {credit_total}')
if debit_total == 0:
    raise SystemExit('Journal total is zero')

print('DRY_RUN' if not post else 'POSTING')
print('COMPANY', company.rec_name)
print('JOURNAL', journal.code, journal.name)
print('PERIOD', period.name)
print('DATE', date)
print('TOTAL', debit_total)
for line in prepared:
    print('LINE', line['account'].code, line['account'].name,
          'party=' + (line['party'].code if line['party'] else ''),
          'debit=' + str(line['debit']), 'credit=' + str(line['credit']))

if not post:
    print('No move created. Set TRYTON_POST=1 to post.')
    transaction.rollback()
else:
    with transaction.set_context(company=company.id):
        move = Move.create([{
            'journal': journal.id,
            'period': period.id,
            'date': date,
            'description': (
                (data.get('description') or 'BazarBee journal')
                + (f" · {data['reference']}" if data.get('reference') else '')
            ),
        }])[0]
        Line.create([{
            'move': move.id,
            'account': line['account'].id,
            'party': line['party'].id if line['party'] else None,
            'debit': line['debit'],
            'credit': line['credit'],
            'description': line['description'],
        } for line in prepared])
        Move.post([move])
        print('POSTED', move.id, move.number)
        transaction.commit()
