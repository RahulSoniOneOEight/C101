import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/experience_api.dart';
import '../domain/models.dart';
import '../domain/related_deals.dart';
import 'cart_providers.dart';

/// Manual open/closed decisions for related-deals blocks, per cart line, for
/// the life of the app session. A line absent from the map has never been
/// toggled, so the auto-expand suggestion may still apply.
class RelatedDealsOpenNotifier extends Notifier<Map<String, bool>> {
  @override
  Map<String, bool> build() => const <String, bool>{};

  void setOpen(String lineId, bool open) {
    state = <String, bool>{...state, lineId: open};
  }
}

final relatedDealsOpenProvider =
    NotifierProvider<RelatedDealsOpenNotifier, Map<String, bool>>(
  RelatedDealsOpenNotifier.new,
);

/// True once any related-deals block has used its one-per-session shimmer.
class RelatedDealsShimmerNotifier extends Notifier<bool> {
  @override
  bool build() => false;

  /// Returns true only to the first block that claims the session shimmer.
  bool claim() {
    if (state) return false;
    state = true;
    return true;
  }
}

final relatedDealsShimmerProvider =
    NotifierProvider<RelatedDealsShimmerNotifier, bool>(
  RelatedDealsShimmerNotifier.new,
);

/// Offer ids added from a related-deals card during this session.
class RelatedDealsAddedNotifier extends Notifier<Set<String>> {
  @override
  Set<String> build() => const <String>{};

  bool add(String offerId) {
    if (state.contains(offerId)) return false;
    state = <String>{...state, offerId};
    return true;
  }
}

final relatedDealsAddedProvider =
    NotifierProvider<RelatedDealsAddedNotifier, Set<String>>(
  RelatedDealsAddedNotifier.new,
);

/// Identity of a related-deals request. Locale is included because relation
/// labels differ; cart size/exclusions are read at fetch time and do not force
/// a refetch when the quantity changes.
class RelatedDealsRequest {
  const RelatedDealsRequest({
    required this.lineId,
    required this.productId,
    this.offerId,
    this.locale = 'en-IN',
    this.channel = 'b2c',
  });

  final String lineId;
  final String productId;
  final String? offerId;
  final String locale;
  final String channel;

  @override
  bool operator ==(Object other) =>
      other is RelatedDealsRequest &&
      other.lineId == lineId &&
      other.productId == productId &&
      other.offerId == offerId &&
      other.locale == locale &&
      other.channel == channel;

  @override
  int get hashCode => Object.hash(lineId, productId, offerId, locale, channel);
}

final Map<String, Future<RelatedDealsData?>> _relatedDealsFutures = {};

/// Server-ranked related deals, cached per line for the app session.
final relatedDealsProvider =
    FutureProvider.family<RelatedDealsData?, RelatedDealsRequest>(
        (ref, request) {
  final key =
      '${request.lineId}:${request.productId}:${request.offerId}:${request.locale}:${request.channel}';
  final cached = _relatedDealsFutures[key];
  if (cached != null) return cached;

  final cart = ref.read(cartProvider).value;
  final cartSize = cart?.items.length ?? 0;
  final exclude = <String>{
    for (final line in cart?.items ?? const <CartLineItem>[])
      if (line.productId != null) line.productId!,
  };
  final future = ref.read(experienceApiProvider).getRelatedDeals(
        lineId: request.lineId,
        productId: request.productId,
        offerId: request.offerId,
        cartSize: cartSize,
        excludeProductIds: exclude,
        locale: request.locale,
        channel: request.channel,
      );
  _relatedDealsFutures[key] = future;
  future.catchError((Object _) {
    _relatedDealsFutures.remove(key);
    return null;
  });
  return future;
});
