import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/app_config.dart';
import '../data/experience_api.dart';
import '../domain/account_models.dart';
import '../domain/models.dart';
import '../domain/pickup_models.dart';
import '../domain/storefront_ux.dart';
import '../providers/account_providers.dart';
import '../providers/cart_providers.dart';
import '../providers/storefront_ux_providers.dart';
import '../widgets/address_form_sheet.dart';
import '../widgets/fulfilment_promise_card.dart';
import '../widgets/promotion_panel.dart';

/// B2C checkout: delivery address, contact, delivery method, promo, summary.
///
/// The address is chosen first because delivery options depend on it. The
/// default (or last used) saved address is prefilled so a repeat buyer can place
/// an order without typing. Success is shown only after the Experience API
/// returns a canonical order group.
/// Buyer-facing checkout failure.
///
/// The API answers with an RFC 7807 body whose `detail` names the actual cause
/// ("delivery is not available for this pincode"). Showing only the HTTP status
/// hid every one of those.
String checkoutFailureMessage(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['detail'] is String) {
      final detail = (data['detail'] as String).trim();
      if (detail.isNotEmpty) return 'Checkout failed. $detail';
    }
  }
  return 'Checkout failed. ${error.toString().replaceFirst('Bad state: ', '')}';
}

class CheckoutScreen extends ConsumerStatefulWidget {
  const CheckoutScreen({super.key});

  @override
  ConsumerState<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends ConsumerState<CheckoutScreen> {
  final TextEditingController _emailController = TextEditingController();
  final TextEditingController _pickupPincodeController =
      TextEditingController();

  String? _selectedAddressId;
  bool _submitting = false;
  bool _loadingShipping = false;
  bool _bootstrapped = false;
  bool _orderPlaced = false;
  bool _codSelected = AppConfig.environment == 'production';
  String? _shippingError;
  String? _inlineError;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _bootstrap());
  }

  @override
  void dispose() {
    _emailController.dispose();
    _pickupPincodeController.dispose();
    super.dispose();
  }

  FulfilmentMode _effectiveMode(
    FulfilmentPreference preference,
    Cart? cart,
  ) {
    if (cart == null) return preference.mode;
    if (preference.mode == FulfilmentMode.delivery) {
      if (!cart.canDeliver && cart.canPickup) return FulfilmentMode.pickup;
      return FulfilmentMode.delivery;
    }
    if (!cart.canPickup && cart.canDeliver) return FulfilmentMode.delivery;
    return FulfilmentMode.pickup;
  }

  Future<void> _bootstrap() async {
    // Only the authenticated identity may prefill checkout. The demo profile is
    // not a valid checkout identity and made the BFF reject customer details.
    String? sessionEmail;
    try {
      sessionEmail =
          await ref.read(experienceApiProvider).currentSessionEmail();
    } catch (_) {
      sessionEmail = null;
    }
    _emailController.text = sessionEmail ?? '';
    await _alignSeedNames(ref.read(experienceApiProvider).sessionName);

    // Rehydrate from the server so totals and applied codes are authoritative.
    await ref.read(cartProvider.notifier).rehydrate();

    final start = ref.read(checkoutStartAddressProvider);
    final preference = ref.read(fulfilmentPreferenceProvider);
    if (start != null && preference.mode == FulfilmentMode.delivery) {
      _selectedAddressId = start.id;
      await _applyAddress(start, saveLast: false);
    }
    final defaultPin = normalisePincode(start?.pincode) ??
        normalisePincode(ref.read(defaultAddressProvider)?.pincode);
    if (defaultPin != null && _pickupPincodeController.text.trim().isEmpty) {
      _pickupPincodeController.text = defaultPin;
    }
    // A pickup-only basket has no delivery mode: default to pickup and resolve
    // its point for the saved pincode (or leave the pincode prompt visible).
    final cart = ref.read(cartProvider).value;
    if (cart != null && !cart.canDeliver && cart.canPickup) {
      final pin = normalisePincode(_pickupPincodeController.text) ??
          normalisePincode(ref.read(buyerPincodeProvider));
      if (pin != null) {
        await _selectPickup(pincode: pin);
      }
    }
    if (mounted) setState(() => _bootstrapped = true);
  }

  /// Keeps the demonstration address book in step with the signed-in profile.
  ///
  /// Only the untouched seed records are renamed; an address the buyer added or
  /// edited is never rewritten.
  Future<void> _alignSeedNames(String? sessionName) async {
    final name = sessionName?.trim();
    if (name == null || name.isEmpty) return;
    const seedNames = <String>{
      'Rahul Sharma',
      'Rahul Sharma (Site office)',
    };
    const seedIds = <String>{'addr_home', 'addr_site', 'addr_office'};
    final notifier = ref.read(addressesProvider.notifier);
    for (final address in ref.read(addressesProvider)) {
      if (!seedIds.contains(address.id) ||
          !seedNames.contains(address.fullName)) {
        continue;
      }
      final suffix =
          address.fullName.contains('(Site office)') ? ' (Site office)' : '';
      await notifier.update(address.copyWith(fullName: '$name$suffix'));
    }
  }

  SavedAddress? _resolveAddress(List<SavedAddress> addresses) {
    for (final address in addresses) {
      if (address.id == _selectedAddressId) return address;
    }
    return null;
  }

  Future<void> _applyAddress(SavedAddress address,
      {bool saveLast = true}) async {
    setState(() {
      _selectedAddressId = address.id;
      _shippingError = null;
      _inlineError = null;
      final pin = normalisePincode(address.pincode);
      if (pin != null) _pickupPincodeController.text = pin;
    });
    if (saveLast) {
      await ref.read(lastCheckoutAddressProvider.notifier).set(address.id);
    }
    await ref
        .read(fulfilmentPreferenceProvider.notifier)
        .selectDelivery(addressId: address.id);
    await _syncCustomerDetails(address);
    await _refreshDelivery();
  }

  Future<void> _syncCustomerDetails(SavedAddress? address) async {
    final cart = ref.read(cartProvider).value;
    if (cart == null || address == null) return;
    var email = _emailController.text.trim();
    if (email.isEmpty) {
      email =
          (await ref.read(experienceApiProvider).currentSessionEmail()) ?? '';
      if (email.isNotEmpty) _emailController.text = email;
    }
    if (email.isEmpty) {
      if (mounted) {
        setState(() => _shippingError = 'Sign in again to complete checkout.');
      }
      return;
    }
    try {
      final updated =
          await ref.read(experienceApiProvider).updateCartCustomerDetails(
                cart.id,
                email: email,
                shippingAddress: address.toCheckoutAddress(),
              );
      await ref.read(cartProvider.notifier).replaceFromServer(updated);
    } catch (_) {
      // The submit path surfaces a concrete error rather than blocking address
      // selection on a transient prefill failure.
    }
  }

  /// Resolves the single per-seller Delivery fee for the bound address.
  ///
  /// U-009: there is no Standard/Express choice. The server applies one flat
  /// fee per seller and returns the cart with its `delivery` block.
  Future<void> _refreshDelivery() async {
    final cart = ref.read(cartProvider).value;
    final address = _resolveAddress(ref.read(addressesProvider));
    if (cart == null || address == null) {
      if (mounted) setState(() => _loadingShipping = false);
      return;
    }
    setState(() {
      _loadingShipping = true;
      _shippingError = null;
    });
    try {
      final updated =
          await ref.read(experienceApiProvider).applyDelivery(cart.id);
      await ref.read(cartProvider.notifier).replaceFromServer(updated);
      if (!mounted) return;
      setState(() => _loadingShipping = false);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loadingShipping = false;
        _shippingError = error.toString();
      });
    }
  }

  Future<void> _pickAddress() async {
    final addresses = ref.read(addressesProvider);
    if (addresses.isEmpty) {
      await _addAddress();
      return;
    }
    final picked = await showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _AddressPickerSheet(selectedId: _selectedAddressId),
    );
    if (picked == null || !mounted) return;
    if (picked == _AddressPickerSheet.addNew) {
      await _addAddress();
      return;
    }
    final address = ref
        .read(addressesProvider)
        .where((item) => item.id == picked)
        .firstOrNull;
    if (address != null) await _applyAddress(address);
  }

  Future<void> _addAddress() async {
    final saved = await showAddressFormSheet(
      context,
      defaultChecked: ref.read(addressesProvider).isEmpty,
    );
    if (saved == null || !mounted) return;
    await ref.read(addressesProvider.notifier).add(saved);
    final resolved = ref
        .read(addressesProvider)
        .where((address) => address.id == saved.id)
        .firstOrNull;
    await _applyAddress(resolved ?? saved);
  }

  Future<void> _editAddress(SavedAddress address) async {
    final saved = await showAddressFormSheet(context, existing: address);
    if (saved == null || !mounted) return;
    await ref.read(addressesProvider.notifier).update(saved);
    final resolved = ref
        .read(addressesProvider)
        .where((item) => item.id == saved.id)
        .firstOrNull;
    if (resolved != null) {
      if (resolved.id == _selectedAddressId) {
        await _applyAddress(resolved);
      } else {
        setState(() {});
      }
    }
  }

  /// The identity this checkout submits.
  ///
  /// The field is prefilled from the session, but a cold start can open checkout
  /// before that read finishes. Falling back to the resolved session email keeps
  /// a signed-in buyer from being silently rejected.
  String get _checkoutEmail {
    final typed = _emailController.text.trim();
    if (typed.isNotEmpty) return typed;
    return ref.read(experienceApiProvider).sessionEmail?.trim() ?? '';
  }

  String? _validate() {
    final cart = ref.read(cartProvider).value;
    final preference = ref.read(fulfilmentPreferenceProvider);
    final pickup =
        _effectiveMode(preference, cart) == FulfilmentMode.pickup;
    if (_checkoutEmail.isEmpty) {
      return 'Sign in again to place an order.';
    }
    if (pickup) {
      if ((cart?.items.isEmpty ?? true)) {
        return 'Your cart is empty.';
      }
      if (cart != null && !cart.canPickup) {
        return cart.pickupBlockedMessage ??
            'Pickup is not available for this cart.';
      }
      final pin = normalisePincode(_pickupPincodeController.text) ??
          normalisePincode(_resolveAddress(ref.read(addressesProvider))?.pincode) ??
          normalisePincode(ref.read(buyerPincodeProvider));
      if (cart?.pickupNeedsPincode == true && pin == null) {
        return 'Enter a six-digit pickup pincode to check pickup.';
      }
      return null;
    }
    if (cart != null && !cart.canDeliver) {
      return cart.deliveryBlockedMessage ??
          'Delivery is not available for this cart.';
    }
    final address = _resolveAddress(ref.read(addressesProvider));
    if (address == null) return 'Select a delivery address to continue.';
    final delivery = cart?.delivery;
    if (delivery == null || delivery.applied.isEmpty) {
      return 'Delivery could not be resolved for this address. Retry to continue.';
    }
    if (delivery.hasUnavailable) {
      return 'Delivery is not available for every seller in this cart.';
    }
    return null;
  }

  /// Collector name and phone for a pickup order. A saved address is preferred
  /// because it carries the buyer's delivery phone; the profile is the fallback
  /// when no address has been saved yet.
  (String, String, String?) _pickupContact(SavedAddress? address) {
    final api = ref.read(experienceApiProvider);
    final profile = ref.read(profileProvider);
    final name = (address?.fullName.trim().isNotEmpty ?? false)
        ? address!.fullName.trim()
        : (api.sessionName?.trim().isNotEmpty ?? false)
            ? api.sessionName!.trim()
            : profile.name.trim();
    final parts = name.split(RegExp(r'\s+')).where((part) => part.isNotEmpty);
    final first = parts.isNotEmpty ? parts.first : 'BazarBee';
    final last = parts.length > 1 ? parts.skip(1).join(' ') : 'Buyer';
    final phone = (address?.phone.trim().isNotEmpty ?? false)
        ? address!.phone.trim()
        : (profile.phone.trim().isNotEmpty ? profile.phone.trim() : null);
    return (first, last, phone);
  }

  /// Sticky checkout CTA: keeps the total and the action visible without
  /// scrolling past the payment and offers sections on a phone.
  Widget _stickyCheckoutBar(
    BuildContext context, {
    required String? totalLabel,
    required bool isPickup,
  }) {
    final colors = Theme.of(context).colorScheme;
    return SafeArea(
      top: false,
      child: Container(
        padding: const EdgeInsets.fromLTRB(AgencySpacing.md, AgencySpacing.sm,
            AgencySpacing.md, AgencySpacing.sm),
        decoration: BoxDecoration(
          color: colors.surface,
          border: Border(top: BorderSide(color: colors.outlineVariant)),
        ),
        child: Row(
          children: <Widget>[
            if (totalLabel != null) ...<Widget>[
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  Text('Total',
                      style: TextStyle(
                          fontSize: 11, color: colors.onSurfaceVariant)),
                  Text(totalLabel,
                      style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w700,
                          color: colors.onSurface)),
                ],
              ),
              const SizedBox(width: AgencySpacing.md),
            ],
            Expanded(
              child: FilledButton(
                onPressed: _submitting || _orderPlaced ? null : _placeOrder,
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                ),
                child: _submitting
                    ? const SizedBox(
                        height: 18,
                        width: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(_orderPlaced
                        ? 'Order placed'
                        : isPickup
                            ? 'Place pickup order'
                            : 'Place order'),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _placeOrder() async {
    if (_submitting || _orderPlaced) return;
    final error = _validate();
    if (error != null) {
      setState(() => _inlineError = error);
      return;
    }
    final cart = ref.read(cartProvider).value;
    final pickup =
        _effectiveMode(ref.read(fulfilmentPreferenceProvider), cart) ==
            FulfilmentMode.pickup;
    final address = _resolveAddress(ref.read(addressesProvider));
    final email = _checkoutEmail;
    setState(() {
      _submitting = true;
      _inlineError = null;
    });
    try {
      if (cart == null) {
        throw StateError('Your cart is empty.');
      }
      final client = ref.read(experienceApiProvider);

      if (pickup) {
        if (!cart.canPickup) {
          throw StateError(cart.pickupBlockedMessage ??
              'Pickup is not available for this cart.');
        }
        if (cart.items.any((line) => (line.offerId ?? '').isEmpty)) {
          throw StateError(
              'Pickup needs the catalogue offer for every cart line.');
        }
        final contact = _pickupContact(address);
        var pickupDetails = cart.pickup;
        // A pickup order still sends a valid city and six-digit pincode for the
        // COD request. Prefer the entered pickup pincode, then the buyer's
        // address / resolved point, and keep legacy values as a last resort.
        final enteredPincode =
            normalisePincode(_pickupPincodeController.text);
        final pickupPincode = enteredPincode ??
            normalisePincode(address?.pincode) ??
            normalisePincode(pickupDetails?.customerPincode) ??
            normalisePincode(pickupDetails?.postalCode) ??
            '327001';
        if (cart.id.isNotEmpty &&
            (pickupDetails == null ||
                (enteredPincode != null &&
                    enteredPincode !=
                        normalisePincode(pickupDetails.customerPincode)))) {
          final updated =
              await client.applyPickup(cart.id, postalCode: pickupPincode);
          await ref.read(cartProvider.notifier).replaceFromServer(updated);
          pickupDetails = updated.pickup ?? pickupDetails;
        }
        final pickupCity = (pickupDetails?.city ?? address?.city ?? '').trim();
        final cod = await client.placeCodOrder(
          lines: cart.items
              .map((line) => <String, dynamic>{
                    'offerId': line.offerId,
                    'quantity': line.quantity,
                    'channel': 'b2c',
                  })
              .toList(),
          email: email,
          firstName: contact.$1,
          lastName: contact.$2,
          address1: 'Pickup from seller — address shared after order',
          city: pickupCity.isEmpty ? 'Banswara' : pickupCity,
          postalCode: pickupPincode,
          mobile: contact.$3,
          fulfilment: 'pickup',
          channel: 'b2c',
        );
        if (cod['type'] != 'order_group' ||
            cod['payment']?['payment_mode'] != 'cod') {
          throw StateError(
              'The server did not return a canonical pay-at-pickup order.');
        }
        _orderPlaced = true;
        if (!mounted) return;
        await ref.read(cartProvider.notifier).clearAfterOrder();
        if (!mounted) return;
        final number = (cod['order_number'] as String?)?.trim();
        final total = (cod['total_minor'] as num?)?.toInt();
        final pickupPointName = (pickupDetails?.pointName ?? '').trim();
        context.go(
          Uri(
            path: '/order-confirmed',
            queryParameters: <String, String>{
              if (number != null && number.isNotEmpty) 'number': number,
              if (total != null) 'total': '$total',
              'currency': 'INR',
              'payment': 'pickup',
              // Carry the resolved point so the confirmation screen shows the
              // API values instead of a hardcoded location.
              if (pickupDetails != null) ...<String, String>{
                if (pickupPointName.isNotEmpty) 'pickup_point': pickupPointName,
                'pickup_location': pickupDetails.location,
                if (pickupDetails.hours.trim().isNotEmpty)
                  'pickup_hours': pickupDetails.hours,
              },
            },
          ).toString(),
        );
        return;
      }

      if (address == null) {
        throw StateError('Select a delivery address to continue.');
      }
      final checkoutAddress = address.toCheckoutAddress();
      final updated = await client.updateCartCustomerDetails(
        cart.id,
        email: email,
        shippingAddress: address.toCheckoutAddress(),
      );
      // customer-details resolves the per-seller fee from the bound pincode.
      await ref.read(cartProvider.notifier).replaceFromServer(updated);
      final delivery = updated.delivery;
      if (delivery == null || delivery.applied.isEmpty) {
        throw StateError('Delivery could not be resolved for this address.');
      }
      if (delivery.hasUnavailable) {
        throw StateError(
            'Delivery is not available for every seller in this cart.');
      }

      if (_codSelected) {
        if (cart.items.any((line) => (line.offerId ?? '').isEmpty)) {
          throw StateError(
              'Cash on delivery needs the catalogue offer for every cart line.');
        }
        final cod = await client.placeCodOrder(
          lines: cart.items
              .map((line) => <String, dynamic>{
                    'offerId': line.offerId,
                    'quantity': line.quantity,
                    'channel': 'b2c',
                  })
              .toList(),
          email: email,
          firstName: checkoutAddress.firstName,
          lastName: checkoutAddress.lastName,
          address1: checkoutAddress.address1,
          city: checkoutAddress.city,
          postalCode: checkoutAddress.postalCode,
          mobile: checkoutAddress.phone,
          channel: 'b2c',
        );
        if (cod['type'] != 'order_group' ||
            cod['payment']?['payment_mode'] != 'cod') {
          throw StateError('The server did not return a canonical cash-on-delivery order.');
        }
        _orderPlaced = true;
        if (!mounted) return;
        await ref.read(cartProvider.notifier).clearAfterOrder();
        if (!mounted) return;
        final number = (cod['order_number'] as String?)?.trim();
        final total = (cod['total_minor'] as num?)?.toInt();
        context.go(
          Uri(
            path: '/order-confirmed',
            queryParameters: <String, String>{
              if (number != null && number.isNotEmpty) 'number': number,
              if (total != null) 'total': '$total',
              'currency': 'INR',
              'payment': 'cod',
            },
          ).toString(),
        );
        return;
      }

      final result = await client.completeCart(cart.id);
      if (result['type'] != 'order_group' ||
          result['order_group'] is! Map<String, dynamic> ||
          result['payment']?['payment_mode'] != 'simulated' ||
          result['payment']?['test_data'] != true) {
        throw StateError(
            'The server did not return a canonical simulated order.');
      }
      _orderPlaced = true;
      if (!mounted) return;
      await ref.read(cartProvider.notifier).clearAfterOrder();
      if (!mounted) return;
      final number = (result['order_number'] as String?)?.trim();
      final total = (result['total_minor'] as num?)?.toInt();
      final confirmation = Uri(
        path: '/order-confirmed',
        queryParameters: <String, String>{
          if (number != null && number.isNotEmpty) 'number': number,
          if (total != null) 'total': '$total',
          'currency': 'INR',
        },
      );
      context.go(confirmation.toString());
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _inlineError = checkoutFailureMessage(error);
      });
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _switchToDelivery() async {
    final cart = ref.read(cartProvider).value;
    if (cart != null && !cart.canDeliver) {
      setState(() {
        _inlineError = cart.deliveryBlockedMessage ??
            'Delivery is not available for this cart.';
      });
      return;
    }
    final start = ref.read(checkoutStartAddressProvider);
    await ref
        .read(fulfilmentPreferenceProvider.notifier)
        .selectDelivery(addressId: start?.id);
    if (start != null) {
      await _applyAddress(start, saveLast: false);
    } else if (mounted) {
      setState(() {
        _inlineError = null;
      });
    }
  }

  Future<void> _selectPickup({String? pincode}) async {
    final cart = ref.read(cartProvider).value;
    if (cart != null && !cart.canPickup) {
      if (mounted) {
        setState(() {
          _inlineError = cart.pickupBlockedMessage ??
              'Pickup is not available for this cart.';
        });
      }
      return;
    }
    final address = _resolveAddress(ref.read(addressesProvider)) ??
        ref.read(checkoutStartAddressProvider);
    final pin = normalisePincode(pincode) ??
        normalisePincode(_pickupPincodeController.text) ??
        normalisePincode(address?.pincode) ??
        normalisePincode(ref.read(buyerPincodeProvider));
    if (pin != null && _pickupPincodeController.text != pin) {
      _pickupPincodeController.text = pin;
    }
    if (cart != null) {
      setState(() => _inlineError = null);
      // The coverage point is resolved against the buyer's pincode, so send the
      // entered/saved pincode instead of letting the server fall back to a
      // stale cart address.
      try {
        final updated = await ref.read(experienceApiProvider).applyPickup(
              cart.id,
              postalCode: pin,
            );
        await ref.read(cartProvider.notifier).replaceFromServer(updated);
      } catch (error) {
        if (!mounted) return;
        setState(() {
          _inlineError = checkoutFailureMessage(error);
        });
        return;
      }
    }
    await ref.read(fulfilmentPreferenceProvider.notifier).selectPickup();
    if (mounted) {
      setState(() {
        _inlineError = null;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final cart = ref.watch(cartProvider).value;
    final addresses = ref.watch(addressesProvider);
    final address = _resolveAddress(addresses);
    final fulfilment = ref.watch(fulfilmentPreferenceProvider);
    final effectiveMode = _effectiveMode(fulfilment, cart);
    final isPickup = effectiveMode == FulfilmentMode.pickup;
    final canDeliver = cart?.canDeliver ?? true;
    final canPickup = cart?.canPickup ?? true;
    // Always render the watched cart so a promo applied inside checkout updates
    // the summary immediately; shipping selections also replace this cart.
    final effectiveCart = cart;
    // Show product-only discounts alongside the net shipping fee so
    // Subtotal - Discount + Shipping reconciles with the server total even
    // when a shipping offer also applies (discountTotal includes both).
    final discount =
        effectiveCart?.itemDiscountTotal ?? effectiveCart?.discountTotal;
    final cartShipping = effectiveCart?.shippingTotal;
    final delivery = effectiveCart?.delivery;
    final cartTotal = effectiveCart?.total;
    final shippingMinor = cartShipping?.amount ?? 0;
    final pickupTotal = cartTotal == null
        ? null
        : Money(
            amount:
                (cartTotal.amount - shippingMinor).clamp(0, cartTotal.amount).toInt(),
            currencyCode: cartTotal.currencyCode);
    final summaryTotal = isPickup ? pickupTotal : cartTotal;
    final shipping = isPickup
        ? 'Free'
        : (cartShipping?.amount ?? 0) > 0
            ? ((effectiveCart?.shippingDiscountTotal?.amount ?? 0) > 0
                ? '${cartShipping!.formatted} · offer applied'
                : cartShipping!.formatted)
            : (delivery?.applied.isNotEmpty ?? false)
                ? ((effectiveCart?.shippingDiscountTotal?.amount ?? 0) > 0
                    ? 'Free · offer applied'
                    : 'Free')
                : 'Set a delivery address';

    return Scaffold(
      appBar: AppBar(title: const Text('Checkout')),
      bottomNavigationBar: _stickyCheckoutBar(
        context,
        totalLabel: summaryTotal?.formatted,
        isPickup: isPickup,
      ),
      body: ListView(
        padding: const EdgeInsets.all(AgencySpacing.md),
        children: <Widget>[
          _fulfilmentSelector(
            mode: effectiveMode,
            cart: cart,
            canDeliver: canDeliver,
            canPickup: canPickup,
          ),
          const SizedBox(height: AgencySpacing.md),
          if (isPickup) ...<Widget>[
            _pickupGate(),
            const SizedBox(height: AgencySpacing.md),
            _contactCard(address),
          ] else ...<Widget>[
            _addressCard(address),
            const SizedBox(height: AgencySpacing.md),
            _contactCard(address),
            // A refused place-order used to change nothing on screen. Show the
            // server/validation reason instead of leaving the buyer guessing.
            if (_inlineError != null) ...<Widget>[
              const SizedBox(height: AgencySpacing.md),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(AgencySpacing.sm),
                decoration: BoxDecoration(
                  color: Theme.of(context).colorScheme.errorContainer,
                  borderRadius: BorderRadius.circular(AgencyRadius.md),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Icon(Icons.error_outline,
                        size: 18,
                        color: Theme.of(context).colorScheme.onErrorContainer),
                    const SizedBox(width: AgencySpacing.xs),
                    Expanded(
                      child: Text(
                        _inlineError!,
                        style: TextStyle(
                          fontSize: 12,
                          color: Theme.of(context).colorScheme.onErrorContainer,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: AgencySpacing.lg),
            Text('Delivery', style: AgencyText.title),
            const SizedBox(height: AgencySpacing.sm),
            if (address == null)
              const Text('Select an address first.')
            else if (_loadingShipping)
              const LinearProgressIndicator()
            else if (_shippingError != null)
              Row(
                children: <Widget>[
                  Expanded(
                    child: Text(
                      'Delivery options unavailable.',
                      style:
                          TextStyle(color: Theme.of(context).colorScheme.error),
                    ),
                  ),
                  TextButton(
                    onPressed: _refreshDelivery,
                    child: const Text('Retry'),
                  ),
                ],
              )
            else if (delivery == null || delivery.lines.isEmpty)
              const Text('No delivery method is available for this cart.')
            else ...<Widget>[
              Text(
                'One flat fee per seller · pincode ${delivery.pincode ?? '—'}',
                style: AgencyText.label,
              ),
              const SizedBox(height: AgencySpacing.xs),
              Card(
                child: Column(
                  children: <Widget>[
                    for (final line in delivery.lines)
                      ListTile(
                        leading: const Icon(Icons.local_shipping_outlined),
                        title: Text('Delivery · ${line.label}'),
                        subtitle: Text(
                          line.isApplied
                              ? 'Read-only at checkout'
                              : 'Not available for this address',
                        ),
                        trailing: Text(
                          line.isApplied ? line.amount.formatted : '—',
                        ),
                      ),
                    if ((effectiveCart?.shippingDiscountTotal?.amount ?? 0) > 0)
                      ListTile(
                        title: const Text('Delivery offer'),
                        trailing: Text(
                            '-${effectiveCart!.shippingDiscountTotal!.formatted}'),
                      ),
                    if ((delivery.total?.amount ?? 0) > 0)
                      ListTile(
                        title: const Text('Delivery total'),
                        trailing: Text(delivery.total!.formatted),
                      ),
                  ],
                ),
              ),
            ],
          ],
          const SizedBox(height: AgencySpacing.lg),
          Text('Payment method', style: AgencyText.title),
          const SizedBox(height: AgencySpacing.sm),
          if (isPickup)
            const Card(
              child: ListTile(
                leading: Icon(Icons.payments_outlined),
                title: Text('Cash or UPI at pickup'),
                subtitle: Text(
                  'Pay the seller when you collect. No online payment is taken.',
                ),
                trailing: Text('Selected'),
              ),
            )
          else
            Card(
              child: RadioGroup<bool>(
                groupValue: _codSelected,
                onChanged: (value) =>
                    setState(() => _codSelected = value ?? false),
                child: Column(
                  children: <Widget>[
                    if (AppConfig.environment != 'production') ...<Widget>[
                      const RadioListTile<bool>(
                        value: false,
                        title: Text('Prepaid (staging simulated)'),
                        subtitle: Text(
                          'Bounded staging pilot only · no real charge or payment gateway',
                        ),
                      ),
                      const Divider(height: 1),
                    ],
                    const RadioListTile<bool>(
                      value: true,
                      title: Text('Cash on delivery'),
                      subtitle: Text(
                        'Pay the seller in cash when the order arrives. No online payment is taken.',
                      ),
                    ),
                  ],
                ),
              ),
            ),
          const SizedBox(height: AgencySpacing.md),
          if (effectiveCart != null) PromotionPanel(cart: effectiveCart),
          const SizedBox(height: AgencySpacing.md),
          _summary(
            effectiveCart,
            discount,
            shipping,
            shippingLabel: isPickup ? 'Pickup' : 'Shipping',
            // The bill total must match the sticky CTA: delivery totals include
            // every seller's shipping charge; only pickup removes shipping.
            totalOverride: summaryTotal,
          ),
          if (_inlineError != null) ...<Widget>[
            const SizedBox(height: AgencySpacing.md),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(AgencySpacing.sm),
              decoration: BoxDecoration(
                color:
                    Theme.of(context).extension<AgencyColors>()?.surfaceRaised,
                borderRadius: BorderRadius.circular(AgencyRadius.md),
                border: Border.all(color: Theme.of(context).colorScheme.error),
              ),
              child: Text(
                _inlineError!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
          ],
          const SizedBox(height: AgencySpacing.md),
          Text(
            isPickup
                ? 'Cash or UPI at pickup · pay the seller when you collect'
                : _codSelected
                    ? 'Cash on delivery · pay the seller when the order arrives'
                    : 'Simulated prepaid payment · staging only',
            textAlign: TextAlign.center,
            style: TextStyle(
                fontSize: 11,
                color: Theme.of(context)
                        .extension<AgencyColors>()
                        ?.contentSecondary ??
                    Colors.grey),
          ),
          const SizedBox(height: AgencySpacing.lg),
        ],
      ),
    );
  }

  Widget _fulfilmentSelector({
    required FulfilmentMode mode,
    required Cart? cart,
    required bool canDeliver,
    required bool canPickup,
  }) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final deliveryMessage = cart?.deliveryBlockedMessage;
    final pickupMessage = cart?.pickupBlockedMessage;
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
          Text('Fulfilment',
              style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w700,
                  color: colors.contentPrimary)),
          const SizedBox(height: AgencySpacing.sm),
          FulfilmentModeSelector(
            mode: mode,
            deliveryEnabled: canDeliver,
            pickupEnabled: canPickup,
            onChanged: (selected) {
              if (selected == FulfilmentMode.delivery) {
                _switchToDelivery();
              } else {
                _selectPickup();
              }
            },
          ),
          if (!canDeliver && deliveryMessage != null) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text(
              'Delivery unavailable: $deliveryMessage',
              style: TextStyle(fontSize: 11, color: colors.feedbackWarning),
            ),
          ],
          if (!canPickup && pickupMessage != null) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text(
              'Pickup unavailable: $pickupMessage',
              style: TextStyle(fontSize: 11, color: colors.feedbackWarning),
            ),
          ],
          if (!canDeliver && !canPickup) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text(
              'This cart has no valid fulfilment method. Remove pickup-only or delivery-only items and try again.',
              style: TextStyle(fontSize: 11, color: colors.feedbackWarning),
            ),
          ],
        ],
      ),
    );
  }

  Widget _pickupGate() {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final cart = ref.watch(cartProvider).value;
    final pickup = cart?.pickup;
    final seller = pickup?.sellerName?.trim();
    final pointName = (pickup?.pointName ?? '').trim();
    final needsPincode = cart?.pickupNeedsPincode == true;
    final blockedMessage = cart?.pickupBlockedMessage;
    final title = pointName.isNotEmpty
        ? pointName
        : (seller != null && seller.isNotEmpty)
            ? 'Pickup from $seller'
            : sellerPickupPoint.name;
    final subtitle = pickup == null
        ? '${sellerPickupPoint.location} · ${sellerPickupPoint.hours}'
        : '${pickup.location} · ${pickup.hours}';
    final note = pickup?.addressNote ??
        'The exact pickup address is shared after order confirmation.';
    return Container(
      width: double.infinity,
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
              Icon(Icons.storefront_outlined,
                  size: 18, color: colors.actionPrimary),
              const SizedBox(width: AgencySpacing.xs),
              Expanded(
                child: Text(title,
                    style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w700,
                        color: colors.contentPrimary)),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(subtitle,
              style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
          const SizedBox(height: AgencySpacing.sm),
          Text(
            '$note Pay the seller by cash or UPI when you collect the order. No online payment is taken.',
            style: TextStyle(
                fontSize: 12, height: 1.4, color: colors.contentSecondary),
          ),
          if (blockedMessage != null && !(cart?.canPickup ?? true)) ...<Widget>[
            const SizedBox(height: AgencySpacing.xs),
            Text(
              blockedMessage,
              style: TextStyle(fontSize: 12, color: colors.feedbackWarning),
            ),
          ],
          const SizedBox(height: AgencySpacing.sm),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Expanded(
                child: TextField(
                  controller: _pickupPincodeController,
                  enabled: !_submitting,
                  keyboardType: TextInputType.number,
                  inputFormatters: <TextInputFormatter>[
                    FilteringTextInputFormatter.digitsOnly,
                    LengthLimitingTextInputFormatter(6),
                  ],
                  decoration: InputDecoration(
                    labelText: 'Pickup pincode',
                    hintText: '327001',
                    isDense: true,
                    helperText: needsPincode
                        ? 'Enter a six-digit pincode to check pickup.'
                        : 'Used to find the pickup point serving you.',
                  ),
                  onChanged: (_) {
                    if (_inlineError != null) {
                      setState(() => _inlineError = null);
                    }
                  },
                ),
              ),
              const SizedBox(width: AgencySpacing.sm),
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: OutlinedButton(
                  onPressed: _submitting
                      ? null
                      : () =>
                          _selectPickup(pincode: _pickupPincodeController.text),
                  child: const Text('Update point'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }

  /// Read-only contact summary taken from the signed-in pilot and the chosen
  /// address. Checkout must not ask the buyer to retype identity details.
  Widget _contactCard(SavedAddress? address) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final profile = ref.watch(profileProvider);
    final api = ref.read(experienceApiProvider);
    final sessionName = api.sessionName?.trim();
    final sessionEmail = api.sessionEmail?.trim();
    final name = (sessionName != null && sessionName.isNotEmpty)
        ? sessionName
        : profile.name;
    final email = (sessionEmail != null && sessionEmail.isNotEmpty)
        ? sessionEmail
        : profile.email;
    final phone = (address?.phone.trim().isNotEmpty ?? false)
        ? address!.phone.trim()
        : profile.phone;
    return Container(
      padding: const EdgeInsets.all(AgencySpacing.md),
      decoration: BoxDecoration(
        color: colors.surfaceRaised,
        borderRadius: BorderRadius.circular(AgencyRadius.lg),
        border: Border.all(color: colors.borderDefault),
      ),
      child: Row(
        children: <Widget>[
          Icon(Icons.person_outline, size: 18, color: colors.actionPrimary),
          const SizedBox(width: AgencySpacing.sm),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(name,
                    style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: colors.contentPrimary)),
                const SizedBox(height: 2),
                Text('$email · $phone',
                    style: TextStyle(
                        fontSize: 12, color: colors.contentSecondary)),
                Text('Contact details from your account',
                    style: TextStyle(
                        fontSize: 10, color: colors.contentSecondary)),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _addressCard(SavedAddress? address) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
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
              Icon(Icons.location_on_outlined,
                  size: 18, color: colors.actionPrimary),
              const SizedBox(width: AgencySpacing.xs),
              Text('Delivery address',
                  style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                      color: colors.contentPrimary)),
              const Spacer(),
              TextButton(
                onPressed: _pickAddress,
                child: Text(address == null ? 'Add' : 'Change'),
              ),
            ],
          ),
          if (address == null)
            Text(
              _bootstrapped
                  ? 'No saved addresses yet — add one to check out faster.'
                  : 'Loading saved addresses…',
              style: TextStyle(fontSize: 13, color: colors.contentSecondary),
            )
          else ...<Widget>[
            Row(
              children: <Widget>[
                Text(address.label,
                    style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: colors.contentPrimary)),
                if (address.isDefault) ...<Widget>[
                  const SizedBox(width: AgencySpacing.xs),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                      color: colors.trust,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text('DEFAULT',
                        style: TextStyle(
                            fontSize: 9,
                            fontWeight: FontWeight.w600,
                            color: colors.contentInverse)),
                  ),
                ],
              ],
            ),
            const SizedBox(height: 2),
            Text(address.singleLine,
                style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
            const SizedBox(height: 2),
            Text(address.phone,
                style: TextStyle(fontSize: 12, color: colors.contentSecondary)),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: () => _editAddress(address),
                icon: const Icon(Icons.edit_outlined, size: 16),
                label: const Text('Edit address'),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _summary(
    Cart? cart,
    Money? discount,
    String shipping, {
    String shippingLabel = 'Shipping',
    Money? totalOverride,
  }) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Container(
      padding: const EdgeInsets.all(AgencySpacing.md),
      decoration: BoxDecoration(
        color: colors.surfaceRaised,
        borderRadius: BorderRadius.circular(AgencyRadius.lg),
        border: Border.all(color: colors.borderDefault),
      ),
      child: Column(
        children: <Widget>[
          _summaryRow('Subtotal', cart?.subtotal?.formatted ?? '—'),
          if ((discount?.amount ?? 0) > 0)
            _summaryRow('Discount', '-${discount!.formatted}',
                color: colors.feedbackSuccess),
          _summaryRow(shippingLabel, shipping),
          const Divider(),
          _summaryRow('Total', (totalOverride ?? cart?.total)?.formatted ?? '—',
              bold: true),
        ],
      ),
    );
  }

  Widget _summaryRow(String label, String value,
      {bool bold = false, Color? color}) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final style = TextStyle(
      fontSize: bold ? 16 : 13,
      fontWeight: bold ? FontWeight.w700 : FontWeight.w400,
      color: color ?? (bold ? colors.contentPrimary : colors.contentSecondary),
    );
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: <Widget>[
          Expanded(child: Text(label, style: style)),
          const SizedBox(width: AgencySpacing.sm),
          Flexible(
            child: Text(
              value,
              style: style,
              textAlign: TextAlign.end,
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }
}

/// Saved-address picker used at checkout.
///
/// Selection is immediate; add, edit and set-default are available without
/// leaving checkout. The sheet watches the provider so edits appear at once.
class _AddressPickerSheet extends ConsumerWidget {
  const _AddressPickerSheet({this.selectedId});

  static const String addNew = '__add_new__';

  final String? selectedId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final addresses = ref.watch(addressesProvider);
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.only(bottom: AgencySpacing.md),
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(
                AgencySpacing.md, 0, AgencySpacing.md, AgencySpacing.sm),
            child: Text('Delivery address',
                style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                    color: colors.contentPrimary)),
          ),
          if (addresses.isEmpty)
            const Padding(
              padding: EdgeInsets.all(AgencySpacing.md),
              child: Text('No saved addresses yet.'),
            ),
          for (final address in addresses)
            ListTile(
              leading: Icon(
                address.id == selectedId
                    ? Icons.radio_button_checked
                    : Icons.radio_button_unchecked,
                size: 20,
                color: address.id == selectedId
                    ? colors.actionPrimary
                    : colors.contentSecondary,
              ),
              title: Row(
                children: <Widget>[
                  Text(address.label,
                      style: const TextStyle(fontWeight: FontWeight.w600)),
                  if (address.isDefault) ...<Widget>[
                    const SizedBox(width: AgencySpacing.xs),
                    Text('Default',
                        style: TextStyle(fontSize: 10, color: colors.trust)),
                  ],
                ],
              ),
              subtitle: Text('${address.singleLine}\n${address.phone}'),
              isThreeLine: true,
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  if (!address.isDefault)
                    IconButton(
                      tooltip: 'Set as default',
                      icon: const Icon(Icons.star_border, size: 20),
                      onPressed: () => ref
                          .read(addressesProvider.notifier)
                          .setDefault(address.id),
                    ),
                  IconButton(
                    tooltip: 'Edit address',
                    icon: const Icon(Icons.edit_outlined, size: 20),
                    onPressed: () async {
                      final saved = await showAddressFormSheet(context,
                          existing: address);
                      if (saved == null) return;
                      await ref.read(addressesProvider.notifier).update(saved);
                    },
                  ),
                ],
              ),
              onTap: () => Navigator.of(context).pop(address.id),
            ),
          ListTile(
            leading: Icon(Icons.add, color: colors.actionPrimary),
            title: Text('Add a new address',
                style: TextStyle(color: colors.actionPrimary)),
            onTap: () => Navigator.of(context).pop(addNew),
          ),
        ],
      ),
    );
  }
}
