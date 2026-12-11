import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/related_deals.dart';
import 'package:prototype_app/providers/cart_providers.dart';
import 'package:prototype_app/providers/catalog_providers.dart';
import 'package:prototype_app/screens/cart_screen.dart';
import 'package:prototype_app/screens/d2c_shell.dart';
import 'package:prototype_app/widgets/notification_bell.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A client that always fails, standing in for "no backend reachable".
class _UnreachableClient extends ExperienceApi {
  _UnreachableClient() : super(Dio());

  @override
  Future<Cart> createCart({String? channel}) async =>
      throw Exception('offline');
}

Future<Widget> _host(Widget child) async {
  SharedPreferences.setMockInitialValues(<String, Object>{});
  final prefs = await SharedPreferences.getInstance();
  return ProviderScope(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      productsProvider.overrideWith((ref) async => demoProducts),
    ],
    child: MaterialApp(theme: AgencyTheme.light(), home: child),
  );
}

void main() {
  test('cart reports unavailability instead of creating a fake local cart',
      () async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final prefs = await SharedPreferences.getInstance();
    final container = ProviderContainer(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        productsProvider.overrideWith((ref) async => demoProducts),
        experienceApiProvider.overrideWithValue(_UnreachableClient()),
      ],
    );
    addTearDown(container.dispose);

    await expectLater(
      container
          .read(cartProvider.notifier)
          .addItem(offerId: '', variantId: 'prod_plywood', quantity: 1),
      throwsA(isA<CartUnavailable>()),
    );

    expect(container.read(cartProvider).value?.id, isNot('local_cart'));
  });

  testWidgets('Cart page is available and shows related merchandising',
      (tester) async {
    await tester.pumpWidget(await _host(const CartScreen()));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.text('Cart'), findsOneWidget);
    // Related-product merchandising unit renders (even with an empty cart).
    expect(find.text('You may also like'), findsOneWidget);
    expect(find.byType(ProductCard), findsWidgets);
    // Quick link to Orders (Orders lives under Account).
    expect(find.text('My Orders'), findsWidgets);
  });

  test('per-line related deals exclude the item and prefer its aisle', () {
    const line = CartLineItem(
      id: 'cali_1',
      title: 'Jaquar Cistern',
      quantity: 1,
      productId: 'p_jaquar',
      variantId: 'v_jaquar',
      unitPrice: Money(amount: 200000, currencyCode: 'INR'),
    );
    const catalogue = <Product>[
      Product(
        id: 'p_jaquar',
        title: 'Jaquar Cistern',
        variantId: 'v_jaquar',
        offerId: 'of_jaquar',
        price: Money(amount: 200000, currencyCode: 'INR'),
        brand: 'Jaquar',
        categoryLabel: 'Sanitary & Bath Fittings',
        categoryPath: <String>[
          'Bathroom & Plumbing',
          'Sanitary & Bath Fittings'
        ],
      ),
      Product(
        id: 'p_jaquar2',
        title: 'Jaquar Spout',
        variantId: 'v_jaquar2',
        offerId: 'of_jaquar2',
        price: Money(amount: 180000, currencyCode: 'INR'),
        brand: 'Jaquar',
        categoryLabel: 'Sanitary & Bath Fittings',
        categoryPath: <String>[
          'Bathroom & Plumbing',
          'Sanitary & Bath Fittings'
        ],
      ),
      Product(
        id: 'p_havells',
        title: 'Havells Wire',
        variantId: 'v_havells',
        offerId: 'of_havells',
        price: Money(amount: 100000, currencyCode: 'INR'),
        brand: 'Havells',
        categoryPath: <String>['Lighting & Electrical', 'Wires'],
      ),
    ];

    final data = relatedDealsForLine(
      line: line,
      catalogue: catalogue,
      cartSize: 2,
      cartProductIds: const <String>{'p_jaquar'},
    );
    expect(data, isNotNull);
    expect(
        data!.deals.map((deal) => deal.productId), isNot(contains('p_jaquar')));
    expect(data.deals.first.productId, 'p_jaquar2');
  });

  testWidgets('Browse tab uses the icon-led category rail', (tester) async {
    await tester.pumpWidget(await _host(const BrowseScreen()));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    expect(find.byType(CategoryIconRail), findsOneWidget);
    expect(find.byType(CategoryIconItem), findsWidgets);
    expect(find.text('Relevance'), findsOneWidget);
    expect(find.text('Price ↑'), findsOneWidget);
    expect(find.text('Filters'), findsOneWidget);
    expect(find.text('Flash Deal'), findsOneWidget);
    // The B2C header exposes the notification centre.
    expect(find.byType(NotificationBell), findsOneWidget);
  });
}
