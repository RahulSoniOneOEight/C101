from trytond.model import fields
from trytond.pool import PoolMeta


class Move(metaclass=PoolMeta):
    __name__ = "account.move"

    bazarbee_reference = fields.Char("BazarBee Reference")
