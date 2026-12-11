# Design tokens

Shared token sources for cross-platform surfaces.

| Source | Generates | Command |
| --- | --- | --- |
| `related-deals.json` | `apps/web/app/cart/related-deals.tokens.css` and `apps/prototype_app/lib/theme/related_deals_tokens.dart` | `node scripts/generate-related-deals-tokens.mjs` |

Edit the JSON, run the generator, and commit both generated files. Do not edit the generated files by hand.
