import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/misc.dart' show Override;
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/pickup_models.dart';
import 'package:prototype_app/providers/account_providers.dart';
import 'package:prototype_app/providers/pilot_providers.dart';
import 'package:prototype_app/providers/storefront_ux_providers.dart';
import 'package:prototype_app/screens/checkout_screen.dart';
import 'package:prototype_app/widgets/fulfilment_promise_card.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> _composedProductJson({
  Object? fulfilment,
  String sku = 'SKU-1',
}) =>
    <String, dynamic>{
      'id': 'prod_1',
      'title': 'Test drill',
      'best_price': <String, dynamic>{
        'id': 'offer_1',
        'seller_id': 'sel_1',
        'sku': 'OFFER-1',
        'variant_id': 'var_1',
        'unit_amount_minor': 100000,
        'currency_code': 'INR',
      },
      'variants': <Map<String, dynamic>>[
        <String, dynamic>{
          'id': 'var_1',
          'title': 'Standard',
          'sku': sku,
          'in_stock': true,
        },
      ],
      if (fulfilment != null) 'fulfilment': fulfilment,
    };

void main() {
  group('Product fulfilment policy parsing', () {
    test('missing payload keeps legacy both behaviour', () {
      final product = Product.fromComposedJson(_composedProductJson());
      expect(product.fulfilment.mode, 'both');
      expect(product.fulfilment.allowsDelivery, isTrue);
      expect(product.fulfilment.allowsPickup, isTrue);
      expect(product.fulfilment.isMisconfigured, isFalse);
    });

    test('parses pickup_only and delivery_only modes', () {
      final pickupOnly = Product.fromComposedJson(_composedProductJson(
        fulfilment: <String, dynamic>{
          'mode': 'pickup_only',
          'allows_delivery': false,
          'allows_pickup': true,
          'configuration_error': null,
        },
      ));
      expect(pickupOnly.fulfilment.isPickupOnly, isTrue);
      expect(pickupOnly.fulfilment.allowsDelivery, isFalse);
      expect(pickupOnly.fulfilment.allowsPickup, isTrue);

      final deliveryOnly = Product.fromComposedJson(_composedProductJson(
        fulfilment: <String, dynamic>{
          'mode': 'delivery_only',
          'allows_delivery': true,
          'allows_pickup': false,
          'configuration_error': null,
        },
      ));
      expect(deliveryOnly.fulfilment.isDeliveryOnly, isTrue);
      expect(deliveryOnly.fulfilment.allowsPickup, isFalse);
    });

    test('malformed explicit record fails closed as misconfigured', () {
      final broken = Product.fromComposedJson(_composedProductJson(
        fulfilment: <String, dynamic>{
          'mode': null,
          'allows_delivery': false,
          'allows_pickup': false,
          'configuration_error': 'mode must be canonical',
        },
      ));
      expect(broken.fulfilment.isMisconfigured, isTrue);
      expect(broken.fulfilment.allowsDelivery, isFalse);
      expect(broken.fulfilment.allowsPickup, isFalse);
    });
  });

  group('Cart fulfilment statuses', () {
    test('pickup_only cart blocks delivery but permits pickup with pincode prompt', () {
      final cart = Cart.fromJson(<String, dynamic>{
        'id': 'cart_1',
        'delivery_eligible': false,
        'pickup_eligible': false,
        'fulfilment': <String, dynamic>{
          'delivery': <String, dynamic>{
            'eligible': false,
            'status': 'ineligible',
            'reasons': <String>['delivery_not_offered'],
            'message': 'One or more items in this cart are pickup-only.',
            'affected_line_ids': <String>['line_1'],
          },
          'pickup': <String, dynamic>{
            'eligible': false,
            'status': 'requires_pincode',
            'reasons': <String>['pickup_pincode_missing'],
            'message': 'A six-digit pincode is required for pickup.',
            'affected_line_ids': <String>['line_1'],
          },
        },
      });
      expect(cart.canDeliver, isFalse);
      expect(cart.deliveryBlockedMessage,
          'One or more items in this cart are pickup-only.');
      expect(cart.canPickup, isTrue);
      expect(cart.pickupNeedsPincode, isTrue);
      expect(cart.pickupBlockedMessage, isNull);
    });

    test('delivery_only cart blocks pickup with the server reason', () {
      final cart = Cart.fromJson(<String, dynamic>{
        'id': 'cart_2',
        'fulfilment': <String, dynamic>{
          'delivery': <String, dynamic>{
            'eligible': true,
            'status': 'eligible',
            'reasons': <String>[],
          },
          'pickup': <String, dynamic>{
            'eligible': false,
            'status': 'ineligible',
            'reasons': <String>['pickup_not_offered'],
            'message': 'One or more items in this cart are delivery-only.',
          },
        },
      });
      expect(cart.canDeliver, isTrue);
      expect(cart.canPickup, isFalse);
      expect(cart.pickupBlockedMessage,
          'One or more items in this cart are delivery-only.');
    });

    test('mixed cart blocks both modes', () {
      final cart = Cart.fromJson(<String, dynamic>{
        'id': 'cart_3',
        'fulfilment': <String, dynamic>{
          'delivery': <String, dynamic>{
            'eligible': false,
            'status': 'ineligible',
            'reasons': <String>['delivery_not_offered'],
          },
          'pickup': <String, dynamic>{
            'eligible': false,
            'status': 'ineligible',
            'reasons': <String>['pickup_not_offered'],
          },
        },
      });
      expect(cart.canDeliver, isFalse);
      expect(cart.canPickup, isFalse);
      expect(cart.deliveryBlockedMessage, isNotNull);
      expect(cart.pickupBlockedMessage, isNotNull);
    });

    test('legacy cart payload without fulfilment stays usable for both modes', () {
      final cart = Cart.fromJson(<String, dynamic>{'id': 'cart_legacy'});
      expect(cart.canDeliver, isTrue);
      expect(cart.canPickup, isTrue);
      expect(cart.pickupNeedsPincode, isFalse);
    });
  });

  group('PickupAvailability fulfilment fields', () {
    test('parses product_fulfilment and product pin source', () {
      final availability = PickupAvailability.fromJson(<String, dynamic>{
        'available': true,
        'mode': 'pilot',
        'sku': 'SKU-1',
        'customer_pincode': '313001',
        'source': 'product',
        'product_fulfilment': <String, dynamic>{
          'mode': 'pickup_only',
          'allows_delivery': false,
          'allows_pickup': true,
          'configuration_error': null,
        },
        'point': <String, dynamic>{
          'id': 'pp_1',
          'name': 'Main Store',
          'city': 'Udaipur',
          'state': 'Rajasthan',
          'pincode': '313001',
          'hours': '10:00-19:00',
        },
      });
      expect(availability.available, isTrue);
      expect(availability.source, 'product');
      expect(availability.productFulfilment?.mode, 'pickup_only');
      expect(availability.productFulfilment?.allowsPickup, isTrue);
      expect(availability.productFulfilment?.allowsDelivery, isFalse);
    });

    test('carries delivery_only pickup_not_offered reason', () {
      final availability = PickupAvailability.fromJson(<String, dynamic>{
        'available': false,
        'mode': 'pilot',
        'reason': 'pickup_not_offered',
        'fulfilment_reason': 'pickup_not_offered',
        'message': 'This product is available for delivery only.',
        'product_fulfilment': <String, dynamic>{
          'mode': 'delivery_only',
          'allows_delivery': true,
          'allows_pickup': false,
          'configuration_error': null,
        },
      });
      expect(availability.available, isFalse);
      expect(availability.pickupNotOffered, isTrue);
      expect(availability.reason, 'pickup_not_offered');
      expect(availability.productFulfilment?.isDeliveryOnly, isTrue);
    });

    test('PickupDetails accepts product-assigned pin source', () {
      final details = PickupDetails.fromJson(<String, dynamic>{
        'city': 'Udaipur',
        'state': 'Rajasthan',
        'postal_code': '313001',
        'source': 'product',
        'point_name': 'Main Store',
      });
      expect(details.source, 'product');
      expect(details.hasCoveragePoint, isTrue);
    });
  });

  group('FulfilmentPromiseCard modes', () {
    Future<SharedPreferences> prefs([Map<String, Object> values = const {}]) async {
      SharedPreferences.setMockInitialValues(values);
      return SharedPreferences.getInstance();
    }

    testWidgets('pickup-only product defaults to pickup and disables delivery',
        (tester) async {
      final preferences = await prefs();
      await tester.pumpWidget(ProviderScope(
        overrides: <Override>[
          sharedPreferencesProvider.overrideWithValue(preferences),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: FulfilmentPromiseCard(
              fulfilment: ProductFulfilmentPolicy(
                mode: 'pickup_only',
                allowsDelivery: false,
                allowsPickup: true,
              ),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.textContaining('Pickup only'), findsOneWidget);
      final deliveryButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text('Delivery'),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(deliveryButton.onPressed, isNull);
      final pickupButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text('Pickup'),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(pickupButton.onPressed, isNotNull);
    });

    testWidgets('delivery-only product disables pickup and shows delivery',
        (tester) async {
      final preferences = await prefs();
      await tester.pumpWidget(ProviderScope(
        overrides: <Override>[
          sharedPreferencesProvider.overrideWithValue(preferences),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: FulfilmentPromiseCard(
              fulfilment: ProductFulfilmentPolicy(
                mode: 'delivery_only',
                allowsDelivery: true,
                allowsPickup: false,
              ),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.textContaining('Delivery only'), findsOneWidget);
      final pickupButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text('Pickup'),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(pickupButton.onPressed, isNull);
    });

    testWidgets('pickup mode shows resolved point locality and no street address',
        (tester) async {
      final preferences = await prefs(<String, Object>{
        'fulfilment_preference_v1': '{"mode":"pickup"}',
      });
      await tester.pumpWidget(ProviderScope(
        overrides: <Override>[
          sharedPreferencesProvider.overrideWithValue(preferences),
          buyerPincodeProvider.overrideWithValue('313001'),
          pickupAvailabilityProvider.overrideWith((ref, key) async =>
              PickupAvailability.fromJson(<String, dynamic>{
                'available': true,
                'mode': 'pilot',
                'sku': 'OFFER-1',
                'customer_pincode': '313001',
                'source': 'product',
                'point': <String, dynamic>{
                  'id': 'pp_1',
                  'name': 'Main Store',
                  'city': 'Udaipur',
                  'state': 'Rajasthan',
                  'pincode': '313001',
                  'hours': '10:00-19:00',
                },
              })),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: FulfilmentPromiseCard(
              fulfilment: ProductFulfilmentPolicy(
                mode: 'pickup_only',
                allowsDelivery: false,
                allowsPickup: true,
              ),
              sku: 'OFFER-1',
              sellerId: 'sel_1',
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.text('Main Store'), findsOneWidget);
      expect(find.textContaining('Udaipur, Rajasthan 313001'), findsOneWidget);
      expect(find.textContaining('10:00-19:00'), findsOneWidget);
      expect(find.textContaining('exact pickup address'), findsOneWidget);
    });

    testWidgets('pickup mode surfaces server unavailability reason',
        (tester) async {
      final preferences = await prefs(<String, Object>{
        'fulfilment_preference_v1': '{"mode":"pickup"}',
      });
      await tester.pumpWidget(ProviderScope(
        overrides: <Override>[
          sharedPreferencesProvider.overrideWithValue(preferences),
          buyerPincodeProvider.overrideWithValue('313001'),
          pickupAvailabilityProvider.overrideWith((ref, key) async =>
              PickupAvailability.fromJson(<String, dynamic>{
                'available': false,
                'mode': 'pilot',
                'reason': 'pin_mismatch',
                'message':
                    "This product's pickup point differs from the pickup point serving your pincode.",
              })),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: FulfilmentPromiseCard(
              fulfilment: ProductFulfilmentPolicy(
                mode: 'both',
                allowsDelivery: true,
                allowsPickup: true,
              ),
              sku: 'OFFER-1',
              sellerId: 'sel_1',
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(
        find.textContaining("pickup point differs from the pickup point serving"),
        findsOneWidget,
      );
      expect(find.text('Change pincode'), findsOneWidget);
    });

    testWidgets('pickup mode prompts for a pincode when none is known',
        (tester) async {
      final preferences = await prefs(<String, Object>{
        'fulfilment_preference_v1': '{"mode":"pickup"}',
      });
      await tester.pumpWidget(ProviderScope(
        overrides: <Override>[
          sharedPreferencesProvider.overrideWithValue(preferences),
          defaultAddressProvider.overrideWithValue(null),
          buyerPincodeProvider.overrideWithValue(null),
          pickupAvailabilityProvider.overrideWith((ref, key) async => null),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: FulfilmentPromiseCard(
              fulfilment: ProductFulfilmentPolicy(
                mode: 'pickup_only',
                allowsDelivery: false,
                allowsPickup: true,
              ),
              sku: 'OFFER-1',
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Add a delivery pincode to check pickup availability'),
        findsOneWidget,
      );
    });
  });

  group('Checkout fulfilment gating', () {
    testWidgets('delivery-only cart disables pickup and explains why',
        (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      final prefs = await SharedPreferences.getInstance();
      const deliveryOnlyCart = Cart(
        id: 'cart_checkout',
        subtotal: Money(amount: 10000, currencyCode: 'INR'),
        total: Money(amount: 10000, currencyCode: 'INR'),
        items: <CartLineItem>[
          CartLineItem(id: 'line_1', title: 'Delivery only item', quantity: 1),
        ],
        deliveryEligible: true,
        pickupEligible: false,
        deliveryStatus: CartFulfilmentStatus(
          eligible: true,
          status: 'eligible',
        ),
        pickupStatus: CartFulfilmentStatus(
          eligible: false,
          status: 'ineligible',
          reasons: <String>['pickup_not_offered'],
          message: 'One or more items in this cart are delivery-only.',
        ),
      );
      final api = _FakeCheckoutApi(deliveryOnlyCart);
      await LocalStore(prefs).writeCart(deliveryOnlyCart);
      final router = GoRouter(
        initialLocation: '/checkout',
        routes: [
          GoRoute(
            path: '/checkout',
            builder: (_, __) => const CheckoutScreen(),
          ),
          GoRoute(
            path: '/order-confirmed',
            builder: (_, __) =>
                const Scaffold(body: Text('Canonical order confirmed')),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          experienceApiProvider.overrideWithValue(api),
        ],
        child: MaterialApp.router(
          theme: AgencyTheme.light(),
          routerConfig: router,
        ),
      ));
      await tester.pumpAndSettle();
      expect(
        find.textContaining(
            'Pickup unavailable: One or more items in this cart are delivery-only.'),
        findsOneWidget,
      );
      final pickupButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text('Pickup'),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(pickupButton.onPressed, isNull);
    });

    testWidgets('pickup-only cart defaults to pickup, resolves point for pincode',
        (tester) async {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      final prefs = await SharedPreferences.getInstance();
      const pickupOnlyCart = Cart(
        id: 'cart_checkout',
        subtotal: Money(amount: 10000, currencyCode: 'INR'),
        total: Money(amount: 10000, currencyCode: 'INR'),
        items: <CartLineItem>[
          CartLineItem(id: 'line_1', title: 'Pickup only item', quantity: 1, offerId: 'offer_1'),
        ],
        deliveryEligible: false,
        pickupEligible: false,
        deliveryStatus: CartFulfilmentStatus(
          eligible: false,
          status: 'ineligible',
          reasons: <String>['delivery_not_offered'],
          message: 'One or more items in this cart are pickup-only.',
        ),
        pickupStatus: CartFulfilmentStatus(
          eligible: false,
          status: 'requires_pincode',
          reasons: <String>['pickup_pincode_missing'],
        ),
      );
      const preparedCart = Cart(
        id: 'cart_checkout',
        subtotal: Money(amount: 10000, currencyCode: 'INR'),
        total: Money(amount: 10000, currencyCode: 'INR'),
        items: <CartLineItem>[
          CartLineItem(id: 'line_1', title: 'Pickup only item', quantity: 1, offerId: 'offer_1'),
        ],
        deliveryEligible: false,
        pickupEligible: true,
        deliveryStatus: CartFulfilmentStatus(
          eligible: false,
          status: 'ineligible',
          reasons: <String>['delivery_not_offered'],
          message: 'One or more items in this cart are pickup-only.',
        ),
        pickupStatus: CartFulfilmentStatus(
          eligible: true,
          status: 'eligible',
        ),
        pickup: PickupDetails(
          city: 'Udaipur',
          state: 'Rajasthan',
          postalCode: '313001',
          hours: '10:00-19:00',
          addressNote:
              'The seller will share the exact pickup address after order confirmation.',
          sellerName: 'Sharma Traders',
          pointName: 'Main Store',
          customerPincode: '313001',
          source: 'product',
          coverageMode: 'pilot',
        ),
      );
      final api = _FakeCheckoutApi(pickupOnlyCart, pickupCart: preparedCart);
      await LocalStore(prefs).writeCart(pickupOnlyCart);
      final router = GoRouter(
        initialLocation: '/checkout',
        routes: [
          GoRoute(
            path: '/checkout',
            builder: (_, __) => const CheckoutScreen(),
          ),
          GoRoute(
            path: '/order-confirmed',
            builder: (_, __) =>
                const Scaffold(body: Text('Canonical order confirmed')),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpWidget(ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          experienceApiProvider.overrideWithValue(api),
        ],
        child: MaterialApp.router(
          theme: AgencyTheme.light(),
          routerConfig: router,
        ),
      ));
      await tester.pumpAndSettle();
      expect(api.pickupCalls, greaterThanOrEqualTo(1));
      expect(find.text('Place pickup order'), findsOneWidget);
      expect(find.text('Main Store'), findsWidgets);
      expect(find.textContaining('Udaipur, Rajasthan 313001'), findsWidgets);
      final deliveryButton = tester.widget<OutlinedButton>(
        find.ancestor(
          of: find.text('Delivery'),
          matching: find.byType(OutlinedButton),
        ),
      );
      expect(deliveryButton.onPressed, isNull);

      await tester.tap(find.text('Place pickup order'));
      await tester.pumpAndSettle();
      expect(api.codCalls, 1);
      expect(api.lastCod?['fulfilment'], 'pickup');
      expect(api.lastCod?['postalCode'], isNotNull);
      expect(find.text('Canonical order confirmed'), findsOneWidget);
    });
  });
}

class _FakeCheckoutApi extends ExperienceApi {
  _FakeCheckoutApi(this.cart, {Cart? pickupCart})
      : pickupCart = pickupCart ?? cart,
        super(Dio());

  final Cart cart;
  final Cart pickupCart;
  int pickupCalls = 0;
  int codCalls = 0;
  Map<String, dynamic>? lastCod;

  @override
  Future<String?> currentSessionEmail() async => 'pilot@example.com';

  @override
  Future<Cart> getCart(String cartId) async => cart;

  @override
  Future<Cart> applyPickup(String cartId, {String? postalCode}) async {
    pickupCalls++;
    return pickupCart;
  }

  @override
  Future<Cart> applyDelivery(String cartId) async => cart;

  @override
  Future<Cart> updateCartCustomerDetails(
    String cartId, {
    required String email,
    required Address shippingAddress,
    String? fulfilment,
  }) async =>
      cart;

  @override
  Future<Map<String, dynamic>> placeCodOrder({
    required List<Map<String, dynamic>> lines,
    required String email,
    required String firstName,
    required String lastName,
    required String address1,
    required String city,
    required String postalCode,
    String? mobile,
    String? fulfilment,
    String channel = 'b2c',
  }) async {
    codCalls++;
    lastCod = <String, dynamic>{
      'lines': lines,
      'email': email,
      'postalCode': postalCode,
      'fulfilment': fulfilment,
      'channel': channel,
    };
    return <String, dynamic>{
      'type': 'order_group',
      'order_group': <String, dynamic>{'id': 'og_pickup_qc'},
      'order_number': 'BK-QC-PICKUP',
      'total_minor': 10000,
      'payment': <String, dynamic>{
        'payment_mode': 'cod',
        'payment_method': 'pay_at_pickup',
        'fulfilment_mode': 'pickup',
        'test_data': true,
      },
    };
  }
}
