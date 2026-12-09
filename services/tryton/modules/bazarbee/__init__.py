from trytond.pool import Pool

from . import account, cache, stock


def register():
    Pool.register(
        account.Move,
        cache.RuleCache,
        stock.Move,
        module="bazarbee",
        type_="model",
    )
