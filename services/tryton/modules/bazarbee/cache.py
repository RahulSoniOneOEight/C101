from trytond.model import ModelSQL, ModelView
from trytond.pool import Pool
from trytond.rpc import RPC


class RuleCache(ModelSQL, ModelView):
    "Clear Tryton's per-process rule-domain cache after a company switch."

    __name__ = 'bazarbee.rule_cache'

    @classmethod
    def __setup__(cls):
        super().__setup__()
        cls.__rpc__['clear'] = RPC(readonly=False, instantiate=0)

    @classmethod
    def clear(cls, records=None, context=None):
        Rule = Pool().get('ir.rule')
        cache = Rule._domain_get_cache
        cache.clear()
        # `clear()` is transaction-local; clear every process cache layer now.
        cache._database_cache.clear()
        cache._transaction_cache.clear()
        cache._transaction_lower.clear()
        cache._reset.clear()
        return True
