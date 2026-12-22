import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/screens/checkout_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _CheckoutExperienceApi extends ExperienceApi {
  @override
  Future<String?> currentSessionEmail() async => 'pilot@example.com';

  _CheckoutExperienceApi() : super(Dio());

  int completeCalls = 0;
  int shippingSelections = 0;

  static const cart = Cart(
    id: 'cart_checkout',
    subtotal: Money(amount: 10000, currencyCode: 'INR'),
    total: Money(amount: 10000, currencyCode: 'INR'),
    items: [
      CartLineItem(id: 'line_1', title: 'Test cement', quantity: 1),
    ],
  );

  static const preparedCart = Cart(
    id: 'cart_checkout',
    subtotal: Money(amount: 10000, currencyCode: 'INR'),
    shippingTotal: Money(amount: 1200, currencyCode: 'INR'),
    total: Money(amount: 11200, currencyCode: 'INR'),
    items: [
      CartLineItem(id: 'line_1', title: 'Test cement', quantity: 1),
    ],
    delivery: CartDelivery(
      pincode: '302001',
      total: Money(amount: 1200, currencyCode: 'INR'),
      lines: [
        CartDeliveryLine(
          sellerId: 'seller_1',
          sellerName: 'Seller One',
          optionId: 'so_delivery_1',
          name: 'Delivery',
          amount: Money(amount: 500, currencyCode: 'INR'),
        ),
        CartDeliveryLine(
          sellerId: 'seller_2',
          sellerName: 'Seller Two',
          optionId: 'so_delivery_2',
          name: 'Delivery',
          amount: Money(amount: 700, currencyCode: 'INR'),
        ),
      ],
    ),
  );

  @override
  Future<Cart> applyDelivery(String cartId) async {
    shippingSelections++;
    return preparedCart;
  }

  @override
  Future<List<ShippingOption>> listShippingOptions(String cartId) async =>
      const [
        ShippingOption(
          id: 'so_standard_1',
          sellerId: 'seller_1',
          name: 'Standard delivery',
          price: Money(amount: 500, currencyCode: 'INR'),
          providerId: 'manual_manual',
          tier: 'standard',
        ),
        ShippingOption(
          id: 'so_express_1',
          sellerId: 'seller_1',
          name: 'Express delivery',
          price: Money(amount: 900, currencyCode: 'INR'),
          providerId: 'manual_manual',
          tier: 'express',
        ),
        ShippingOption(
          id: 'so_standard_2',
          sellerId: 'seller_2',
          name: 'Standard delivery',
          price: Money(amount: 700, currencyCode: 'INR'),
          providerId: 'manual_manual',
          tier: 'standard',
        ),
        ShippingOption(
          id: 'so_express_2',
          sellerId: 'seller_2',
          name: 'Express delivery',
          price: Money(amount: 1200, currencyCode: 'INR'),
          providerId: 'manual_manual',
          tier: 'express',
        ),
      ];

  @override
  Future<Cart> selectDeliveryTier(String cartId, String tier) async {
    shippingSelections++;
    return preparedCart;
  }

  @override
  Future<Cart> selectShippingMethod(String cartId, String optionId) async {
    shippingSelections++;
    return preparedCart;
  }

  @override
  Future<Cart> getCart(String cartId) async => cart;

  @override
  Future<Cart> updateCartCustomerDetails(
    String cartId, {
    required String email,
    required Address shippingAddress,
    String? fulfilment,
  }) async {
    return preparedCart;
  }

  @override
  Future<Map<String, dynamic>> completeCart(String cartId) async {
    completeCalls++;
    return <String, dynamic>{
      'type': 'order_group',
      'order_group': <String, dynamic>{'id': 'og_test'},
      'payment': <String, dynamic>{
        'payment_mode': 'simulated',
        'test_data': true,
      },
    };
  }
}

void main() {
  testWidgets('checkout succeeds only after canonical server completion',
      (tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final prefs = await SharedPreferences.getInstance();
    await LocalStore(prefs).writeCart(_CheckoutExperienceApi.cart);
    final api = _CheckoutExperienceApi();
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

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          experienceApiProvider.overrideWithValue(api),
        ],
        child: MaterialApp.router(
          theme: AgencyTheme.light(),
          routerConfig: router,
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Payment is the fixed simulated method; it is below the fold, so its copy
    // is asserted after scrolling rather than on first paint.
    expect(api.completeCalls, 0);
    // The default saved address is prefilled, so no address typing is required.
    expect(find.text('Home'), findsOneWidget);
    // Contact is a read-only account summary, not a form to retype.
    expect(find.textContaining('Contact details from your account'),
        findsOneWidget);

    await tester.scrollUntilVisible(
      find.textContaining('Delivery · Seller One'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();

    // U-009: delivery is read-only — one flat fee per seller, no tier choice.
    expect(find.textContaining('Delivery · Seller One'), findsOneWidget);
    expect(find.textContaining('Delivery · Seller Two'), findsOneWidget);
    expect(find.text('Standard'), findsNothing);
    expect(find.text('Express'), findsNothing);

    // The bill summary total must include every seller's delivery charge and
    // match the sticky CTA total (subtotal 100 + shipping 12 = total 112).
    final inrTotal = Money(amount: 11200, currencyCode: 'INR').formatted;
    await tester.scrollUntilVisible(
      find.text('Shipping'),
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(find.text(inrTotal), findsNWidgets(2));

    final prepaidCopy = find.textContaining('Simulated prepaid payment');
    await tester.scrollUntilVisible(
      prepaidCopy,
      300,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.pumpAndSettle();
    expect(prepaidCopy, findsOneWidget);
    expect(find.text('Prepaid (staging simulated)'), findsOneWidget);

    final placeOrder = find.widgetWithText(FilledButton, 'Place order');
    await tester.tap(placeOrder);
    await tester.pumpAndSettle();

    expect(api.shippingSelections, greaterThanOrEqualTo(1));
    expect(api.completeCalls, 1);
    expect(find.text('Canonical order confirmed'), findsOneWidget);
  });
}
