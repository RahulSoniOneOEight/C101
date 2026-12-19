import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../domain/pickup_models.dart';
import '../providers/pilot_providers.dart';

/// Compact product-page line naming the pickup point resolved for the buyer's
/// pincode.
///
/// Renders nothing while the lookup is loading, when the SKU has no coverage,
/// or when the request fails: product rendering must never wait on or surface
/// this public, best-effort check.
class PickupAvailabilityLine extends ConsumerWidget {
  const PickupAvailabilityLine({
    required this.sku,
    required this.pincode,
    this.sellerId,
    super.key,
  });

  final String sku;
  final String pincode;
  final String? sellerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final code = sku.trim();
    final pin = normalisePincode(pincode);
    if (code.isEmpty || pin == null) return const SizedBox.shrink();
    final seller = (sellerId ?? '').trim();

    final availability = ref
        .watch(pickupAvailabilityProvider((
          sku: code,
          pincode: pin,
          sellerId: seller.isEmpty ? null : seller,
        )))
        .value;
    final point = availability?.point;
    if (availability?.available != true || point == null) {
      return const SizedBox.shrink();
    }

    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final name = point.name?.trim() ?? '';
    final city = point.city?.trim() ?? '';
    final label = name.isEmpty
        ? 'Pickup available'
        : city.isEmpty
            ? 'Pickup available at $name'
            : 'Pickup available at $name, $city';
    final hours = point.hours?.trim() ?? '';

    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.storefront_outlined, size: 16, color: colors.trust),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              hours.isEmpty ? label : '$label · $hours',
              style: TextStyle(fontSize: 12, color: colors.contentSecondary),
            ),
          ),
        ],
      ),
    );
  }
}
