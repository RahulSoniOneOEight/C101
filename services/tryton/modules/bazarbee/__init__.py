from trytond.pool import Pool

from . import account, stock


def register():
    Pool.register(
        account.Move,
        stock.Move,
        module="bazarbee",
        type_="model",
    )
