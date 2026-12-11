import 'package:flutter_riverpod/flutter_riverpod.dart';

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
