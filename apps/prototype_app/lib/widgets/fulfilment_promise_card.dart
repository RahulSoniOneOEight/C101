import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/app_config.dart';
import '../domain/account_models.dart';
import '../domain/pickup_models.dart';
import '../domain/storefront_ux.dart';
import '../providers/account_providers.dart';
import '../providers/pilot_providers.dart';
import '../providers/storefront_ux_providers.dart';

/// PDP fulfilment selector backed by the product policy, saved address and
/// staging logistics/pickup availability.
class FulfilmentPromiseCard extends ConsumerWidget {
  const FulfilmentPromiseCard({
    this.fulfilment,
    this.sku,
    this.sellerId,
    super.key,
  });

  /// Product-level fulfilment policy. Null keeps legacy `both` behaviour.
  final ProductFulfilmentPolicy? fulfilment;

  /// Selected SKU and seller for the product-page pickup lookup.
  final String? sku;
  final String? sellerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final preference = ref.watch(fulfilmentPreferenceProvider);
    final address =
        _selectedAddress(ref, preference) ?? ref.watch(defaultAddressProvider);
    final policy = fulfilment ?? const ProductFulfilmentPolicy();

    if (policy.isMisconfigured) {
      return Container(
        padding: const EdgeInsets.all(AgencySpacing.md),
        decoration: BoxDecoration(
          color: colors.surfaceRaised,
          borderRadius: BorderRadius.circular(AgencyRadius.lg),
          border: Border.all(color: colors.borderDefault),
        ),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Icon(Icons.info_outline, size: 18, color: colors.feedbackWarning),
            const SizedBox(width: AgencySpacing.sm),
            Expanded(
              child: Text(
                'Fulfilment options are not available for this product right now.',
                style: TextStyle(fontSize: 12, color: colors.contentSecondary),
              ),
            ),
          ],
        ),
      );
    }

    final effectiveMode = _effectiveMode(preference.mode, policy);
    final pincode = normalisePincode(address?.pincode) ??
        normalisePincode(ref.watch(buyerPincodeProvider));

    return Container(
      padding: const EdgeInsets.all(AgencySpacing.md),
      decoration: BoxDecoration(
        color: colors.surfaceRaised,
        borderRadius: BorderRadius.circular(AgencyRadius.lg),
        border: Border.all(color: colors.borderDefault),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            children: <Widget>[
              Icon(Icons.local_shipping_outlined,
                  size: 18, color: colors.actionPrimary),
              const SizedBox(width: AgencySpacing.xs),
              Expanded(
                child: Text('How would you like to get it?',
                    style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: colors.contentPrimary)),
              ),
              // The staging marker belongs on the staging build only. A live
              // shopper must never see the storefront labelled as a test.
              if (AppConfig.environment != 'production')
                _tag(colors, 'STAGING'),
            ],
          ),
          const SizedBox(height: AgencySpacing.sm),
          FulfilmentModeSelector(
            mode: effectiveMode,
            deliveryEnabled: policy.allowsDelivery,
            pickupEnabled: policy.allowsPickup,
            onChanged: (mode) {
              if (mode == FulfilmentMode.delivery) {
                ref
                    .read(fulfilmentPreferenceProvider.notifier)
                    .selectDelivery(addressId: address?.id);
              } else {
                ref.read(fulfilmentPreferenceProvider.notifier).selectPickup();
              }
            },
          ),
          if (!policy.allowsBoth) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text(
              policy.isPickupOnly
                  ? 'Pickup only · collect from the seller and pay cash or UPI at pickup.'
                  : 'Delivery only · this product is not available for pickup.',
              style: TextStyle(fontSize: 11, color: colors.contentSecondary),
            ),
          ],
          const SizedBox(height: AgencySpacing.sm),
          if (effectiveMode == FulfilmentMode.delivery)
            _delivery(context, ref, colors, address)
          else
            _pickup(context, ref, colors, address, pincode),
        ],
      ),
    );
  }

  FulfilmentMode _effectiveMode(
      FulfilmentMode requested, ProductFulfilmentPolicy policy) {
    if (!policy.allowsDelivery && policy.allowsPickup) {
      return FulfilmentMode.pickup;
    }
    if (!policy.allowsPickup && policy.allowsDelivery) {
      return FulfilmentMode.delivery;
    }
    return requested;
  }

  SavedAddress? _selectedAddress(
      WidgetRef ref, FulfilmentPreference preference) {
    for (final address in ref.watch(addressesProvider)) {
      if (address.id == preference.addressId) return address;
    }
    return null;
  }

  Widget _delivery(BuildContext context, WidgetRef ref, AgencyColors colors,
      SavedAddress? address) {
    if (address == null) {
      return ListTile(
        contentPadding: EdgeInsets.zero,
        leading: const Icon(Icons.add_location_alt_outlined),
        title: const Text('Add an address to check delivery'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => context.push('/addresses'),
      );
    }
    final state = ref.watch(pilotServiceabilityProvider(address.pincode));
    return state.when(
      loading: () => Row(
        children: <Widget>[
          const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2)),
          const SizedBox(width: AgencySpacing.sm),
          Expanded(
            child: Text('Checking delivery to ${address.pincode}…',
                style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
          ),
        ],
      ),
      error: (_, __) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Icon(Icons.info_outline, size: 18, color: colors.feedbackWarning),
              const SizedBox(width: AgencySpacing.sm),
              Expanded(
                child: Text('Delivery check unavailable. Confirm at checkout.',
                    style: TextStyle(
                        fontSize: 12, color: colors.contentSecondary)),
              ),
            ],
          ),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () =>
                  ref.invalidate(pilotServiceabilityProvider(address.pincode)),
              child: const Text('Retry'),
            ),
          ),
        ],
      ),
      data: (result) {
        final serviceable = result['serviceable'] == true;
        final eta = (result['eta_days'] as num?)?.toInt();
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Icon(
                  serviceable
                      ? Icons.check_circle_outline
                      : Icons.error_outline,
                  size: 19,
                  color: serviceable
                      ? colors.feedbackSuccess
                      : colors.actionDestructive,
                ),
                const SizedBox(width: AgencySpacing.sm),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Text(
                        serviceable
                            ? 'Delivery available to ${address.label} · ${address.pincode}'
                            : 'Delivery unavailable for ${address.pincode}',
                        style: TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                            color: colors.contentPrimary),
                      ),
                      if (serviceable && eta != null && eta > 0)
                        Text('Estimated in $eta days',
                            style: TextStyle(
                                fontSize: 11, color: colors.contentSecondary)),
                    ],
                  ),
                ),
              ],
            ),
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: () => context.push('/addresses'),
                child: const Text('Change address'),
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _pickup(
    BuildContext context,
    WidgetRef ref,
    AgencyColors colors,
    SavedAddress? address,
    String? pin,
  ) {
    final code = (sku ?? '').trim();
    final seller = (sellerId ?? '').trim();

    // Without SKU context (older callers/tests) keep the local fallback copy.
    if (code.isEmpty) {
      return _pickupBody(
        colors,
        title: sellerPickupPoint.name,
        subtitle:
            '${sellerPickupPoint.location} · ${sellerPickupPoint.hours}',
      );
    }
    if (pin == null) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Icon(Icons.storefront_outlined, size: 19, color: colors.trust),
              const SizedBox(width: AgencySpacing.sm),
              Expanded(
                child: Text(
                  'Add a delivery pincode to check pickup availability.',
                  style: TextStyle(fontSize: 12, color: colors.contentSecondary),
                ),
              ),
            ],
          ),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () => context.push('/addresses'),
              child: const Text('Add pincode'),
            ),
          ),
        ],
      );
    }

    final state = ref.watch(pickupAvailabilityProvider((
      sku: code,
      pincode: pin,
      sellerId: seller.isEmpty ? null : seller,
    )));
    return state.when(
      loading: () => Row(
        children: <Widget>[
          const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2)),
          const SizedBox(width: AgencySpacing.sm),
          Expanded(
            child: Text('Checking pickup for $pin…',
                style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
          ),
        ],
      ),
      error: (_, __) => _pickupProblem(context, colors, pin,
          'Pickup could not be checked for $pin. Confirm at checkout or choose delivery.'),
      data: (availability) {
        final point = availability?.point;
        if (availability?.available == true && point != null) {
          final name = (point.name ?? '').trim();
          final locality = point.location;
          final hours = (point.hours ?? '').trim();
          return _pickupBody(
            colors,
            title: name.isEmpty ? 'Pickup point' : name,
            subtitle: <String>[
              if (locality.isNotEmpty) locality,
              if (hours.isNotEmpty) hours,
            ].join(' · '),
            note: availability?.message ??
                'The exact pickup address is shared after order confirmation. Pay cash or UPI when you collect.',
          );
        }
        final message = availability?.message ??
            _pickupReasonMessage(availability?.reason, pin);
        return _pickupProblem(context, colors, pin, message);
      },
    );
  }

  Widget _pickupProblem(
    BuildContext context,
    AgencyColors colors,
    String pin,
    String message,
  ) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Icon(Icons.info_outline, size: 18, color: colors.feedbackWarning),
            const SizedBox(width: AgencySpacing.sm),
            Expanded(
              child: Text(
                message,
                style: TextStyle(fontSize: 12, color: colors.contentSecondary),
              ),
            ),
          ],
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(
            onPressed: () => context.push('/addresses'),
            child: const Text('Change pincode'),
          ),
        ),
      ],
    );
  }

  String _pickupReasonMessage(String? reason, String pin) {
    return switch (reason) {
      'coverage_disabled' => 'Pickup coverage is not enabled for this store.',
      'pickup_not_offered' =>
        'This product is available for delivery only.',
      'pin_inactive' =>
        'The assigned pickup point is not active or no longer belongs to this seller.',
      'pin_mismatch' =>
        "This product's pickup point differs from the pickup point serving your pincode.",
      'inactive' => 'Pickup is not currently available for this pincode.',
      'no_coverage' =>
        'Pickup is not available for $pin. Choose delivery or change your pincode.',
      _ => 'Pickup is not available for $pin. Choose delivery or change your pincode.',
    };
  }

  Widget _pickupBody(
    AgencyColors colors, {
    required String title,
    required String subtitle,
    String note =
        'The exact pickup address is shared after order confirmation. Pay the seller by cash or UPI when you collect.',
  }) =>
      Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Icon(Icons.storefront_outlined, size: 19, color: colors.trust),
          const SizedBox(width: AgencySpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(title,
                    style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w600,
                        color: colors.contentPrimary)),
                if (subtitle.trim().isNotEmpty)
                  Text(subtitle,
                      style: TextStyle(
                          fontSize: 11, color: colors.contentSecondary)),
                const SizedBox(height: 2),
                Text(
                  note,
                  style: TextStyle(
                      fontSize: 10,
                      height: 1.3,
                      color: colors.contentSecondary),
                ),
              ],
            ),
          ),
        ],
      );

  Widget _tag(AgencyColors colors, String text) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        decoration: BoxDecoration(
          color: colors.surfaceInteractive,
          borderRadius: BorderRadius.circular(999),
        ),
        child: Text(text,
            style: TextStyle(
                fontSize: 9,
                fontWeight: FontWeight.w700,
                color: colors.actionPrimary)),
      );
}

/// Compact, mobile-safe delivery/pickup selector with explicit selected
/// semantics. Custom buttons avoid the minimum-width overflow of a segmented
/// control at narrow widths.
class FulfilmentModeSelector extends StatelessWidget {
  const FulfilmentModeSelector({
    required this.mode,
    required this.onChanged,
    this.deliveryEnabled = true,
    this.pickupEnabled = true,
    super.key,
  });

  final FulfilmentMode mode;
  final ValueChanged<FulfilmentMode> onChanged;
  final bool deliveryEnabled;
  final bool pickupEnabled;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: <Widget>[
        Expanded(
            child: _button(context, FulfilmentMode.delivery, deliveryEnabled)),
        const SizedBox(width: AgencySpacing.sm),
        Expanded(child: _button(context, FulfilmentMode.pickup, pickupEnabled)),
      ],
    );
  }

  Widget _button(
      BuildContext context, FulfilmentMode value, bool enabled) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final selected = mode == value;
    return Semantics(
      button: true,
      selected: selected,
      enabled: enabled,
      child: OutlinedButton(
        onPressed: enabled ? () => onChanged(value) : null,
        style: OutlinedButton.styleFrom(
          minimumSize: const Size.fromHeight(44),
          backgroundColor:
              selected ? colors.surfaceInteractive : colors.surfaceRaised,
          foregroundColor:
              selected ? colors.actionPrimary : colors.contentPrimary,
          side: BorderSide(
              color: selected ? colors.actionPrimary : colors.borderDefault),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          mainAxisAlignment: MainAxisAlignment.center,
          children: <Widget>[
            if (selected) ...<Widget>[
              const Icon(Icons.check, size: 16),
              const SizedBox(width: 4),
            ],
            Flexible(child: Text(value.label)),
          ],
        ),
      ),
    );
  }
}
