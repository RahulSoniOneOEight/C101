import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/order_models.dart';
import 'package:prototype_app/providers/pilot_providers.dart';
import 'package:prototype_app/widgets/pickup_availability_line.dart';

Map<String, dynamic> _coveredPickupJson() => <String, dynamic>{
      'city': 'Udaipur',
      'state': 'Rajasthan',
      'postal_code': '313001',
      'hours': '09:00–18:00',
      'address_note':
          'The seller will share the exact pickup address after order confirmation.',
      'seller_id': 'sel_1',
      'seller_name': 'Sharma Traders',
      'point_id': 'pp_1',
      'point_code': 'SH-UDR-1',
      'point_name': 'Bharat Hardware Udaipur',
      'customer_pincode': '313001',
      'source': 'exact',
      'batch_id': 'pcb_1',
      'coverage_mode': 'pilot',
      'address_shared_after_order': true,
    };

void main() {
  group('PickupDetails', () {
    test('parses the coverage pickup payload with the Phase B fields', () {
      final pickup = PickupDetails.fromJson(_coveredPickupJson());

      expect(pickup.city, 'Udaipur');
      expect(pickup.state, 'Rajasthan');
      expect(pickup.postalCode, '313001');
      expect(pickup.hours, '09:00–18:00');
      expect(pickup.sellerId, 'sel_1');
      expect(pickup.sellerName, 'Sharma Traders');
      expect(pickup.pointId, 'pp_1');
      expect(pickup.pointCode, 'SH-UDR-1');
      expect(pickup.pointName, 'Bharat Hardware Udaipur');
      expect(pickup.customerPincode, '313001');
      expect(pickup.source, 'exact');
      expect(pickup.batchId, 'pcb_1');
      expect(pickup.coverageMode, 'pilot');
      expect(pickup.hasCoveragePoint, isTrue);
      expect(pickup.location, 'Udaipur, Rajasthan 313001');
      expect(
        pickup.headline,
        'Bharat Hardware Udaipur · Sharma Traders · Udaipur, Rajasthan 313001',
      );
    });

    test('keeps the Banswara defaults for a legacy payload', () {
      final pickup = PickupDetails.fromJson(<String, dynamic>{
        'seller_name': 'Legacy Seller',
      });

      expect(pickup.city, 'Banswara');
      expect(pickup.state, 'Rajasthan');
      expect(pickup.postalCode, '327001');
      expect(pickup.hours, '10:00–19:00');
      expect(pickup.pointId, isNull);
      expect(pickup.pointName, isNull);
      expect(pickup.customerPincode, isNull);
      expect(pickup.source, 'legacy');
      expect(pickup.coverageMode, 'legacy');
      expect(pickup.hasCoveragePoint, isFalse);
      expect(pickup.location, 'Banswara, Rajasthan 327001');
      expect(pickup.headline, 'Legacy Seller · Banswara, Rajasthan 327001');
    });

    test('parses pickup on an order payload', () {
      final order = CustomerOrder.fromApi(<String, dynamic>{
        'order_id': 'cart_test',
        'status': 'confirmed',
        'fulfilment_mode': 'pickup',
        'pickup': _coveredPickupJson(),
        'lines': <Map<String, dynamic>>[],
      });

      expect(order.isPickup, isTrue);
      expect(order.pickup, isNotNull);
      expect(order.pickup!.pointName, 'Bharat Hardware Udaipur');
      expect(order.pickup!.hours, '09:00–18:00');
    });
  });

  group('Cart pickup', () {
    test('parses the pickup block and the top-level coverage mode', () {
      final cart = Cart.fromJson(<String, dynamic>{
        'id': 'cart_test',
        'pickup_coverage_mode': 'pilot',
        'pickup': _coveredPickupJson(),
      });

      expect(cart.pickupCoverageMode, 'pilot');
      expect(cart.pickup, isNotNull);
      expect(cart.pickup!.pointName, 'Bharat Hardware Udaipur');
      expect(cart.pickupSellerName, 'Sharma Traders');
    });

    test('a cart without a pickup block stays nullable', () {
      final cart = Cart.fromJson(<String, dynamic>{'id': 'cart_test'});

      expect(cart.pickup, isNull);
      expect(cart.pickupSellerName, isNull);
      expect(cart.pickupCoverageMode, 'legacy');
    });
  });

  group('PickupAvailability', () {
    test('parses an available response with its point', () {
      final availability = PickupAvailability.fromJson(<String, dynamic>{
        'available': true,
        'mode': 'pilot',
        'sku': 'SKU-1',
        'customer_pincode': '313001',
        'seller_id': 'sel_1',
        'source': 'exact',
        'batch_id': 'pcb_1',
        'point': <String, dynamic>{
          'id': 'pp_1',
          'code': 'SH-UDR-1',
          'name': 'Bharat Hardware Udaipur',
          'city': 'Udaipur',
          'state': 'Rajasthan',
          'pincode': '313001',
          'hours': '09:00–18:00',
          'phone': '+91 90000 00000',
        },
      });

      expect(availability.available, isTrue);
      expect(availability.mode, 'pilot');
      expect(availability.sku, 'SKU-1');
      expect(availability.customerPincode, '313001');
      expect(availability.source, 'exact');
      expect(availability.batchId, 'pcb_1');
      expect(availability.reason, isNull);
      expect(availability.point, isNotNull);
      expect(availability.point!.name, 'Bharat Hardware Udaipur');
      expect(availability.point!.hours, '09:00–18:00');
      expect(availability.point!.location, 'Udaipur, Rajasthan 313001');
    });

    test('parses an unavailable response', () {
      final availability = PickupAvailability.fromJson(<String, dynamic>{
        'available': false,
        'mode': 'pilot',
        'sku': 'SKU-1',
        'customer_pincode': '313001',
        'reason': 'no_coverage',
        'message': 'Pickup is not available for this pincode.',
      });

      expect(availability.available, isFalse);
      expect(availability.reason, 'no_coverage');
      expect(availability.message, 'Pickup is not available for this pincode.');
      expect(availability.point, isNull);
    });
  });

  group('PickupAvailabilityLine', () {
    Future<void> pumpLine(
      WidgetTester tester, {
      required Future<PickupAvailability?> Function() result,
    }) async {
      await tester.pumpWidget(
        ProviderScope(
          overrides: [
            pickupAvailabilityProvider.overrideWith((ref, key) => result()),
          ],
          child: MaterialApp(
            theme: AgencyTheme.light(),
            home: const Scaffold(
              body: PickupAvailabilityLine(sku: 'SKU-1', pincode: '313001'),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
    }

    testWidgets('shows the resolved point and hours', (tester) async {
      await pumpLine(
        tester,
        result: () async => PickupAvailability.fromJson(<String, dynamic>{
          'available': true,
          'mode': 'pilot',
          'sku': 'SKU-1',
          'customer_pincode': '313001',
          'point': <String, dynamic>{
            'name': 'Bharat Hardware Udaipur',
            'city': 'Udaipur',
            'state': 'Rajasthan',
            'pincode': '313001',
            'hours': '09:00–18:00',
          },
        }),
      );

      expect(
        find.textContaining(
          'Pickup available at Bharat Hardware Udaipur, Udaipur',
        ),
        findsOneWidget,
      );
      expect(find.textContaining('09:00–18:00'), findsOneWidget);
    });

    testWidgets('renders nothing when pickup is unavailable', (tester) async {
      await pumpLine(
        tester,
        result: () async => PickupAvailability.fromJson(<String, dynamic>{
          'available': false,
          'reason': 'no_coverage',
        }),
      );

      expect(find.textContaining('Pickup available'), findsNothing);
      expect(tester.takeException(), isNull);
    });

    testWidgets('renders nothing and never throws when the lookup fails',
        (tester) async {
      await pumpLine(
        tester,
        result: () async => throw Exception('offline'),
      );

      expect(find.textContaining('Pickup available'), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });
}
