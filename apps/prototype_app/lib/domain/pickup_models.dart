/// Buyer-facing pickup data resolved server-side from the coverage register.
///
/// The Experience API resolves a pickup point for the buyer's pincode and
/// returns it on cart and order payloads. Only the point name and its
/// city/state/pincode/hours are exposed; the seller's street address is shared
/// after handoff. Payloads written before coverage existed carry none of the
/// Phase B fields, so those keep the previous Banswara defaults and nothing
/// regresses for legacy orders.
library;

/// The six digits of an Indian pincode, or null when it is not six digits.
///
/// Callers use this to decide whether a pincode is safe to send to the pickup
/// endpoints; the API rejects anything that is not exactly six digits.
String? normalisePincode(String? value) {
  final digits = (value ?? '').replaceAll(RegExp(r'\D'), '');
  return digits.length == 6 ? digits : null;
}

String? _pickupText(Object? value) {
  if (value is! String) return null;
  final text = value.trim();
  return text.isEmpty ? null : text;
}

String _pickupSource(Object? value) => switch (value) {
      'product' ||
      'exact' ||
      'pincode_default' ||
      'seller_default' =>
        value as String,
      _ => 'legacy',
    };

/// Product-level fulfilment policy from the Experience API (`fulfilment`).
///
/// Missing payloads mean legacy `both` behaviour; malformed explicit records
/// arrive with both modes disallowed and a configuration error.
class ProductFulfilmentPolicy {
  const ProductFulfilmentPolicy({
    this.mode = 'both',
    this.allowsDelivery = true,
    this.allowsPickup = true,
    this.configurationError,
  });

  factory ProductFulfilmentPolicy.fromJson(Object? raw) {
    if (raw is! Map<String, dynamic>) return const ProductFulfilmentPolicy();
    final mode = switch (raw['mode']) {
      'both' || 'delivery_only' || 'pickup_only' => raw['mode'] as String,
      _ => null,
    };
    final error = _pickupText(raw['configuration_error']);
    final delivery = raw['allows_delivery'] != false;
    final pickup = raw['allows_pickup'] != false;
    if (error != null || (!delivery && !pickup)) {
      return ProductFulfilmentPolicy(
        mode: mode,
        allowsDelivery: false,
        allowsPickup: false,
        configurationError:
            error ?? 'Fulfilment is not configured for this product.',
      );
    }
    return ProductFulfilmentPolicy(
      mode: mode ?? 'both',
      allowsDelivery: delivery,
      allowsPickup: pickup,
    );
  }

  /// `both`, `delivery_only`, `pickup_only`, or null for an invalid record.
  final String? mode;
  final bool allowsDelivery;
  final bool allowsPickup;
  final String? configurationError;

  bool get isMisconfigured => configurationError != null;
  bool get isPickupOnly => !allowsDelivery && allowsPickup;
  bool get isDeliveryOnly => allowsDelivery && !allowsPickup;
  bool get allowsBoth => allowsDelivery && allowsPickup;
}

String _pickupCoverageMode(Object? value) => switch (value) {
      'pilot' || 'enforced' => value as String,
      _ => 'legacy',
    };

/// Seller-location pickup details stored on a cart or confirmed order.
class PickupDetails {
  const PickupDetails({
    required this.city,
    required this.state,
    required this.postalCode,
    required this.hours,
    required this.addressNote,
    this.sellerId,
    this.sellerName,
    this.pointId,
    this.pointCode,
    this.pointName,
    this.customerPincode,
    this.source = 'legacy',
    this.batchId,
    this.coverageMode = 'legacy',
  });

  factory PickupDetails.fromJson(Map<String, dynamic> json) => PickupDetails(
        city: _pickupText(json['city']) ?? 'Banswara',
        state: _pickupText(json['state']) ?? 'Rajasthan',
        postalCode: _pickupText(json['postal_code']) ?? '327001',
        hours: _pickupText(json['hours']) ?? '10:00–19:00',
        addressNote: _pickupText(json['address_note']) ??
            'The seller will share the exact pickup address after order confirmation.',
        sellerId: _pickupText(json['seller_id']),
        sellerName: _pickupText(json['seller_name']),
        pointId: _pickupText(json['point_id']),
        pointCode: _pickupText(json['point_code']),
        pointName: _pickupText(json['point_name']),
        customerPincode: _pickupText(json['customer_pincode']),
        source: _pickupSource(json['source']),
        batchId: _pickupText(json['batch_id']),
        coverageMode: _pickupCoverageMode(json['coverage_mode']),
      );

  final String city;
  final String state;
  final String postalCode;
  final String hours;
  final String addressNote;
  final String? sellerId;
  final String? sellerName;

  /// Coverage point resolved for the buyer's pincode, when there is one.
  final String? pointId;
  final String? pointCode;
  final String? pointName;

  /// Buyer pincode this pickup decision was resolved against.
  final String? customerPincode;

  /// `exact`, `pincode_default`, `seller_default` or `legacy`.
  final String source;
  final String? batchId;

  /// `legacy`, `pilot` or `enforced`.
  final String coverageMode;

  bool get hasCoveragePoint => (pointName ?? '').isNotEmpty;

  String get location => '$city, $state $postalCode';

  String get sellerLabel =>
      (sellerName ?? '').trim().isEmpty ? 'Seller' : sellerName!.trim();

  /// Point name (when resolved), seller and location, for a single summary line.
  String get headline => <String>[
        if (hasCoveragePoint) pointName!,
        sellerLabel,
        location,
      ].join(' · ');

  Map<String, dynamic> toJson() => <String, dynamic>{
        'city': city,
        'state': state,
        'postal_code': postalCode,
        'hours': hours,
        'address_note': addressNote,
        'seller_id': sellerId,
        'seller_name': sellerName,
        'point_id': pointId,
        'point_code': pointCode,
        'point_name': pointName,
        'customer_pincode': customerPincode,
        'source': source,
        'batch_id': batchId,
        'coverage_mode': coverageMode,
        'address_shared_after_order': true,
      };
}

/// The public product-page answer from `GET /v1/pickup/availability`.
///
/// A product page calls this before a cart exists. Callers must treat it as
/// best-effort: any failure means the line is simply not shown.
class PickupAvailability {
  const PickupAvailability({
    required this.available,
    this.mode = 'legacy',
    this.sku,
    this.customerPincode,
    this.sellerId,
    this.source,
    this.batchId,
    this.reason,
    this.fulfilmentReason,
    this.message,
    this.point,
    this.productFulfilment,
  });

  factory PickupAvailability.fromJson(Map<String, dynamic> json) =>
      PickupAvailability(
        available: json['available'] == true,
        mode: _pickupCoverageMode(json['mode']),
        sku: _pickupText(json['sku']),
        customerPincode: _pickupText(json['customer_pincode']),
        sellerId: _pickupText(json['seller_id']),
        source: _pickupText(json['source']),
        batchId: _pickupText(json['batch_id']),
        reason: _pickupText(json['reason']),
        fulfilmentReason: _pickupText(json['fulfilment_reason']),
        message: _pickupText(json['message']),
        point: json['point'] is Map<String, dynamic>
            ? PickupAvailabilityPoint.fromJson(
                json['point'] as Map<String, dynamic>,
              )
            : null,
        productFulfilment: json['product_fulfilment'] == null
            ? null
            : ProductFulfilmentPolicy.fromJson(json['product_fulfilment']),
      );

  final bool available;

  /// `legacy`, `pilot` or `enforced`.
  final String mode;
  final String? sku;
  final String? customerPincode;
  final String? sellerId;
  final String? source;
  final String? batchId;

  /// Why pickup is unavailable: `no_coverage`, `coverage_disabled`, ...
  final String? reason;

  /// Stable structured fulfilment reason, e.g. `pickup_not_offered`.
  final String? fulfilmentReason;
  final String? message;

  /// Present only when [available] is true.
  final PickupAvailabilityPoint? point;

  /// Product-level policy returned alongside availability, when present.
  final ProductFulfilmentPolicy? productFulfilment;

  bool get pickupNotOffered => reason == 'pickup_not_offered';
}

/// The resolved pickup point returned by the availability endpoint.
class PickupAvailabilityPoint {
  const PickupAvailabilityPoint({
    this.id,
    this.code,
    this.name,
    this.city,
    this.state,
    this.pincode,
    this.hours,
    this.phone,
  });

  factory PickupAvailabilityPoint.fromJson(Map<String, dynamic> json) =>
      PickupAvailabilityPoint(
        id: _pickupText(json['id']),
        code: _pickupText(json['code']),
        name: _pickupText(json['name']),
        city: _pickupText(json['city']),
        state: _pickupText(json['state']),
        pincode: _pickupText(json['pincode']),
        hours: _pickupText(json['hours']),
        phone: _pickupText(json['phone']),
      );

  final String? id;
  final String? code;
  final String? name;
  final String? city;
  final String? state;
  final String? pincode;
  final String? hours;
  final String? phone;

  String get location {
    final region = <String?>[state, pincode]
        .where((part) => (part ?? '').isNotEmpty)
        .join(' ');
    return <String?>[city, region]
        .where((part) => (part ?? '').isNotEmpty)
        .join(', ');
  }
}
