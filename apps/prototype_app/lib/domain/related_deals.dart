import 'models.dart';

/// Relationship between a cart line and a recommended deal.
enum RelatedDealRelation { cheaper, sameSpec, upgrade, addon }

/// One compact related-deal card.
class RelatedDeal {
  const RelatedDeal({
    required this.offerId,
    required this.productId,
    required this.variantId,
    required this.sku,
    required this.relation,
    required this.relationLabel,
    required this.title,
    required this.seller,
    required this.priceMinor,
    required this.mrpMinor,
    required this.savingMinor,
    required this.discountPct,
    required this.inStock,
    this.imageUrl,
  });

  final String offerId;
  final String productId;
  final String variantId;
  final String sku;
  final RelatedDealRelation relation;
  final String relationLabel;
  final String title;
  final String seller;
  final int priceMinor;
  final int mrpMinor;
  final int savingMinor;
  final int discountPct;
  final bool inStock;
  final String? imageUrl;
}

/// The block's resolved state. Null means "fewer than two deals": hide it.
class RelatedDealsData {
  const RelatedDealsData({
    required this.lineId,
    required this.maxSavingMinor,
    required this.autoExpand,
    required this.deals,
  });

  final String lineId;
  final int maxSavingMinor;
  final bool autoExpand;
  final List<RelatedDeal> deals;
}

const int _maxRelatedDeals = 6;

/// ₹1,000 in paise. A cheaper variant at least this far below the cart line is
/// strong enough to auto-expand the block (cart of one always expands).
const int _cheaperAutoExpandMinor = 100000;

const Map<RelatedDealRelation, ({String en, String hi})> _relationLabels = {
  RelatedDealRelation.cheaper: (en: 'Cheaper option', hi: 'सस्ता विकल्प'),
  RelatedDealRelation.sameSpec: (en: 'Similar option', hi: 'समान विकल्प'),
  RelatedDealRelation.upgrade: (en: 'Upgrade option', hi: 'अपग्रेड विकल्प'),
  RelatedDealRelation.addon: (en: 'Completes the job', hi: 'काम पूरा करें'),
};

String? _rootOf(Product product) {
  if (product.categoryPath.isNotEmpty) {
    return product.categoryPath.first.trim().toLowerCase();
  }
  final label = product.categoryLabel?.trim().toLowerCase();
  return label == null || label.isEmpty ? null : label;
}

String _brandOf(Product product) {
  final brand = product.brand?.trim();
  if (brand != null && brand.isNotEmpty) return brand.toLowerCase();
  return product.title.split(' ').first.trim().toLowerCase();
}

RelatedDealRelation _relationFor({
  required bool sameAisle,
  required int linePriceMinor,
  required int candidatePriceMinor,
}) {
  if (!sameAisle) return RelatedDealRelation.addon;
  if (linePriceMinor <= 0) return RelatedDealRelation.sameSpec;
  if (candidatePriceMinor < linePriceMinor * 0.95) {
    return RelatedDealRelation.cheaper;
  }
  if (candidatePriceMinor > linePriceMinor * 1.05) {
    return RelatedDealRelation.upgrade;
  }
  return RelatedDealRelation.sameSpec;
}

int _relationRank(RelatedDealRelation relation) => switch (relation) {
      RelatedDealRelation.cheaper => 0,
      RelatedDealRelation.sameSpec => 1,
      RelatedDealRelation.upgrade => 2,
      RelatedDealRelation.addon => 3,
    };

/// Applies the related-deals ranking to the composed catalogue.
///
/// This mirrors the web projection in `apps/web/app/cart/related-deals.ts`.
/// The cart is client-owned on both platforms today, so the server data
/// contract is applied here until it moves behind the experience API.
RelatedDealsData? relatedDealsForLine({
  required CartLineItem line,
  required List<Product> catalogue,
  required int cartSize,
  Set<String> cartProductIds = const <String>{},
  bool hindi = false,
}) {
  final lineProduct = catalogueProductForCartLine(line, catalogue);
  final linePriceMinor =
      lineProduct?.price?.amount ?? line.unitPrice?.amount ?? 0;
  final lineRoot = lineProduct == null ? null : _rootOf(lineProduct);
  final lineBrand = lineProduct == null ? '' : _brandOf(lineProduct);

  final candidates = <({
    Product product,
    RelatedDealRelation relation,
    bool sameAisle,
    bool sameBrand,
    int mrpMinor,
    int savingMinor,
    int discountPct,
  })>[];

  for (final product in catalogue) {
    final price = product.price?.amount;
    final offerId = product.offerId;
    if (price == null || offerId == null || offerId.isEmpty) continue;
    if (product.id == line.productId) continue;
    if (cartProductIds.contains(product.id)) continue;
    final root = _rootOf(product);
    final sameAisle = lineRoot != null && root == lineRoot;
    final mrp = product.mrp?.amount ?? price;
    final mrpMinor = mrp < price ? price : mrp;
    final saving = mrpMinor - price;
    final discountPct = mrpMinor > price
        ? ((saving / mrpMinor) * 100).round()
        : (product.discountPercent ?? 0).clamp(0, 100).toInt();
    candidates.add((
      product: product,
      relation: _relationFor(
        sameAisle: sameAisle,
        linePriceMinor: linePriceMinor,
        candidatePriceMinor: price,
      ),
      sameAisle: sameAisle,
      sameBrand: _brandOf(product) == lineBrand,
      mrpMinor: mrpMinor,
      savingMinor: saving,
      discountPct: discountPct,
    ));
  }

  candidates.sort((left, right) {
    final rank = _relationRank(left.relation) - _relationRank(right.relation);
    if (rank != 0) return rank;
    if (left.sameAisle != right.sameAisle) return left.sameAisle ? -1 : 1;
    if (left.sameBrand != right.sameBrand) return left.sameBrand ? -1 : 1;
    return right.savingMinor - left.savingMinor;
  });

  final selected = candidates.take(_maxRelatedDeals).toList();
  if (selected.length < 2) return null;

  final deals = selected.map((entry) {
    final variant = entry.product.variants
        .where((candidate) => candidate.id == entry.product.variantId)
        .firstOrNull;
    return RelatedDeal(
      offerId: entry.product.offerId!,
      productId: entry.product.id,
      variantId: entry.product.variantId ?? '',
      sku: variant?.sku ?? '',
      relation: entry.relation,
      relationLabel: hindi
          ? _relationLabels[entry.relation]!.hi
          : _relationLabels[entry.relation]!.en,
      title: entry.product.title,
      seller: variant?.sellerName ?? '',
      priceMinor: entry.product.price!.amount,
      mrpMinor: entry.mrpMinor,
      savingMinor: entry.savingMinor,
      discountPct: entry.discountPct,
      inStock: true,
      imageUrl: entry.product.thumbnail,
    );
  }).toList();

  final autoExpand = cartSize == 1 ||
      deals.any(
        (deal) =>
            deal.relation == RelatedDealRelation.cheaper &&
            linePriceMinor - deal.priceMinor >= _cheaperAutoExpandMinor,
      );

  return RelatedDealsData(
    lineId: line.offerId ?? line.id,
    maxSavingMinor: deals.fold<int>(
      0,
      (max, deal) => deal.savingMinor > max ? deal.savingMinor : max,
    ),
    autoExpand: autoExpand,
    deals: deals,
  );
}
