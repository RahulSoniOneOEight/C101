// U-017 — PDP layout tests, updated for the production-content pass.
//
// The staging demo gallery, the "Demo content" chips, the fabricated price
// comparison and the blanket "In stock" claim are gone: a live product page
// shows only catalogue facts.
import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/providers/catalog_providers.dart';
import 'package:prototype_app/screens/product_detail_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _productId = 'prod_test_pdp';

Product _product({
  String? description = 'Floor-mount western commode with dual-flush cistern.',
  bool inStock = true,
}) =>
    Product(
      id: _productId,
      title: 'Western Toilet Commode',
      brand: 'AQUATEK',
      description: description,
      categoryLabel: 'Sanitaryware',
      thumbnail: 'https://images.example.test/commode.png',
      variants: <ProductVariant>[
        ProductVariant(
          id: 'variant_commode',
          label: 'STANDARD',
          sku: 'AQUATEK-COMMODE-STD',
          offerId: 'offer_commode',
          sellerName: 'AquaFlow Supplies',
          price: const Money(amount: 918000, currencyCode: 'INR'),
          inStock: inStock,
        ),
      ],
      price: const Money(amount: 918000, currencyCode: 'INR'),
    );

Widget _app(Product product, SharedPreferences prefs) => ProviderScope(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        productsProvider.overrideWith((ref) async => <Product>[product]),
        productProvider.overrideWith((ref, id) async => product),
      ],
      child: MaterialApp(
        theme: AgencyTheme.light(),
        home: const ProductDetailScreen(productId: _productId),
      ),
    );

late SharedPreferences _prefs;

void main() {
  setUp(() async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    _prefs = await SharedPreferences.getInstance();
  });

  testWidgets('PDP renders the catalogue description, not staging copy',
      (tester) async {
    tester.view.physicalSize = const Size(390, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app(_product(), _prefs));
    await tester.pumpAndSettle();

    expect(find.text('Floor-mount western commode with dual-flush cistern.'),
        findsWidgets);
    expect(find.textContaining('placeholder description copy'), findsNothing);
    expect(find.textContaining('real catalogue copy'), findsNothing);
    expect(find.text('Demo content'), findsNothing);
    expect(find.text('Demo value'), findsNothing);
  });

  testWidgets('PDP shows stock from the selected SKU', (tester) async {
    tester.view.physicalSize = const Size(390, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app(_product(inStock: false), _prefs));
    await tester.pumpAndSettle();

    expect(find.textContaining('Out of stock'), findsOneWidget);
    expect(find.textContaining('In stock'), findsNothing);
  });

  testWidgets('no fabricated price comparison or staging marker',
      (tester) async {
    tester.view.physicalSize = const Size(390, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app(_product(), _prefs));
    await tester.pumpAndSettle();

    expect(find.text('Price comparison'), findsNothing);
    expect(find.text('Price reference'), findsNothing);
    expect(find.textContaining('You save'), findsNothing);
    expect(find.text('Representative image'), findsNothing);
  });

  testWidgets('Discuss stays a secondary action', (tester) async {
    tester.view.physicalSize = const Size(390, 2400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app(_product(), _prefs));
    await tester.pumpAndSettle();

    final discuss = find.byKey(const Key('pdp-discuss'));
    expect(discuss, findsOneWidget);
    expect(tester.widget(discuss), isA<TextButton>());
    expect(find.widgetWithText(OutlinedButton, 'Discuss'), findsNothing);
  });

  testWidgets('sticky bar appears on scroll and carries Add/Buy only',
      (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);

    await tester.pumpWidget(_app(_product(), _prefs));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('pdp-sticky-bar')), findsNothing);

    await tester.drag(find.byType(ListView).first, const Offset(0, -700));
    await tester.pumpAndSettle();

    final sticky = find.byKey(const Key('pdp-sticky-bar'));
    expect(sticky, findsOneWidget);
    expect(find.descendant(of: sticky, matching: find.text('Add')), findsOneWidget);
    expect(find.descendant(of: sticky, matching: find.text('Buy')), findsOneWidget);
    expect(
      find.descendant(of: sticky, matching: find.text('Discuss this product')),
      findsNothing,
    );
  });
}
