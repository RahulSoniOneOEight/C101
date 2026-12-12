import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/local_store.dart';
import '../domain/pickup_models.dart';
import '../domain/storefront_ux.dart';
import 'account_providers.dart';

class FulfilmentPreferenceNotifier extends Notifier<FulfilmentPreference> {
  @override
  FulfilmentPreference build() =>
      ref.read(localStoreProvider).readFulfilmentPreference();

  Future<void> selectDelivery({String? addressId}) async {
    state = FulfilmentPreference(
      mode: FulfilmentMode.delivery,
      addressId: addressId ?? state.addressId,
    );
    await ref.read(localStoreProvider).writeFulfilmentPreference(state);
  }

  Future<void> selectPickup(
      {String pickupPointId = 'pickup_staging_bhiwadi'}) async {
    state = FulfilmentPreference(
      mode: FulfilmentMode.pickup,
      addressId: state.addressId,
      pickupPointId: pickupPointId,
    );
    await ref.read(localStoreProvider).writeFulfilmentPreference(state);
  }
}

final fulfilmentPreferenceProvider =
    NotifierProvider<FulfilmentPreferenceNotifier, FulfilmentPreference>(
  FulfilmentPreferenceNotifier.new,
);

/// Buyer pincode already known to the app, used by product-page pickup checks.
///
/// Prefers the address selected for fulfilment, then the saved default. Null
/// when no valid six-digit pincode is known, in which case callers skip the
/// lookup rather than guessing.
final buyerPincodeProvider = Provider<String?>((ref) {
  final preference = ref.watch(fulfilmentPreferenceProvider);
  final addresses = ref.watch(addressesProvider);
  for (final address in addresses) {
    if (address.id != preference.addressId) continue;
    final selected = normalisePincode(address.pincode);
    if (selected != null) return selected;
  }
  return normalisePincode(ref.watch(defaultAddressProvider)?.pincode);
});
