/// Relationship between a cart line and a recommended deal.
enum RelatedDealRelation { cheaper, sameSpec, upgrade, addon }

/// One compact related-deal card from the server contract.
///
/// Amounts are whole rupees; the card formats them with Indian grouping.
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
    required this.price,
    required this.mrp,
    required this.saving,
    required this.discountPct,
    required this.inStock,
    this.imageUrl,
  });

  factory RelatedDeal.fromJson(Map<String, dynamic> json) {
    final relation = switch (json['relation']) {
      'cheaper' => RelatedDealRelation.cheaper,
      'upgrade' => RelatedDealRelation.upgrade,
      'addon' => RelatedDealRelation.addon,
      _ => RelatedDealRelation.sameSpec,
    };
    return RelatedDeal(
      offerId: json['offerId'] as String? ?? '',
      productId: json['productId'] as String? ?? '',
      variantId: json['variantId'] as String? ?? '',
      sku: json['sku'] as String? ?? '',
      relation: relation,
      relationLabel: json['relationLabel'] as String? ?? '',
      title: json['title'] as String? ?? '',
      seller: json['seller'] as String? ?? '',
      price: (json['price'] as num?)?.toInt() ?? 0,
      mrp: (json['mrp'] as num?)?.toInt() ?? 0,
      saving: (json['saving'] as num?)?.toInt() ?? 0,
      discountPct: (json['discountPct'] as num?)?.toInt() ?? 0,
      inStock: json['inStock'] == true,
      imageUrl: json['imageUrl'] as String?,
    );
  }

  final String offerId;
  final String productId;
  final String variantId;
  final String sku;
  final RelatedDealRelation relation;
  final String relationLabel;
  final String title;
  final String seller;

  /// Whole rupees.
  final int price;

  /// Whole rupees; equal to [price] when there is no compare-at price.
  final int mrp;

  /// Whole rupees.
  final int saving;
  final int discountPct;
  final bool inStock;
  final String? imageUrl;
}

/// The block's resolved state. Null means "fewer than two deals": hide it.
class RelatedDealsData {
  const RelatedDealsData({
    required this.lineId,
    required this.maxSaving,
    required this.autoExpand,
    required this.deals,
  });

  factory RelatedDealsData.fromJson(Map<String, dynamic> json) {
    final deals = (json['deals'] as List<dynamic>? ?? const <dynamic>[])
        .whereType<Map<String, dynamic>>()
        .map(RelatedDeal.fromJson)
        .toList(growable: false);
    return RelatedDealsData(
      lineId: json['lineId'] as String? ?? '',
      maxSaving: (json['maxSaving'] as num?)?.toInt() ?? 0,
      autoExpand: json['autoExpand'] == true,
      deals: deals,
    );
  }

  final String lineId;

  /// Whole rupees.
  final int maxSaving;
  final bool autoExpand;
  final List<RelatedDeal> deals;
}
