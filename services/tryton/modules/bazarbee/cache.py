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
        Rule._domain_get_cache.clear()
        return True
