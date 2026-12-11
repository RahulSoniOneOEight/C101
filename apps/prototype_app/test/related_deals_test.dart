import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/related_deals.dart';
import 'package:prototype_app/providers/cart_providers.dart';
import 'package:prototype_app/providers/catalog_providers.dart';
import 'package:prototype_app/providers/related_deals_providers.dart';
import 'package:prototype_app/widgets/related_deals_block.dart';

CartLineItem _line({String productId = 'p1', String variantId = 'v1'}) {
  return CartLineItem(
    id: 'line_1',
    title: 'Line product',
    quantity: 1,
    productId: productId,
    variantId: variantId,
    unitPrice: const Money(amount: 200000, currencyCode: 'INR'),
  );
}

const _catalogue = <Product>[
  Product(
    id: 'p1',
    title: 'p1 title',
    variantId: 'v1',
    offerId: 'of_p1',
    price: Money(amount: 200000, currencyCode: 'INR'),
    categoryPath: <String>['Bath', 'Leaf'],
  ),
  Product(
    id: 'p2',
    title: 'p2 title',
    variantId: 'v_p2',
    offerId: 'of_p2',
    price: Money(amount: 180000, currencyCode: 'INR'),
    mrp: Money(amount: 200000, currencyCode: 'INR'),
    categoryPath: <String>['Bath', 'Leaf'],
  ),
  Product(
    id: 'p3',
    title: 'p3 title',
    variantId: 'v_p3',
    offerId: 'of_p3',
    price: Money(amount: 90000, currencyCode: 'INR'),
    mrp: Money(amount: 110000, currencyCode: 'INR'),
    categoryPath: <String>['Bath', 'Leaf'],
  ),
  Product(
    id: 'p4',
    title: 'p4 title',
    variantId: 'v_p4',
    offerId: 'of_p4',
    price: Money(amount: 220000, currencyCode: 'INR'),
    categoryPath: <String>['Bath', 'Leaf'],
  ),
  Product(
    id: 'p5',
    title: 'p5 title',
    variantId: 'v_p5',
    offerId: 'of_p5',
    price: Money(amount: 90000, currencyCode: 'INR'),
    categoryPath: <String>['Tools', 'Leaf'],
  ),
  Product(
    id: 'p6',
    title: 'p6 title',
    variantId: 'v_p6',
    offerId: 'of_p6',
    price: Money(amount: 70000, currencyCode: 'INR'),
    categoryPath: <String>['Tools', 'Leaf'],
  ),
  Product(
    id: 'p7',
    title: 'p7 title',
    variantId: 'v_p7',
    offerId: 'of_p7',
    price: Money(amount: 60000, currencyCode: 'INR'),
    categoryPath: <String>['Tools', 'Leaf'],
  ),
];

class _FakeCartNotifier extends CartNotifier {
  _FakeCartNotifier(this.cart);

  final Cart cart;
  int addCount = 0;

  @override
  AsyncValue<Cart?> build() => AsyncValue<Cart?>.data(cart);

  @override
  Future<void> addItem({
    required String offerId,
    required String variantId,
    required int quantity,
    Money? unitPrice,
  }) async {
    addCount += 1;
  }
}

void main() {
  test('related deals hide when fewer than two candidates exist', () {
    final data = relatedDealsForLine(
      line: _line(),
      catalogue: const <Product>[
        Product(
            id: 'p1',
            title: 'p1',
            offerId: 'of_p1',
            price: Money(amount: 100, currencyCode: 'INR')),
        Product(
            id: 'p2',
            title: 'p2',
            offerId: 'of_p2',
            price: Money(amount: 90, currencyCode: 'INR')),
      ],
      cartSize: 2,
    );
    expect(data, isNull);
  });

  test('single-line cart auto-expands and caps at six deals', () {
    final data = relatedDealsForLine(
      line: _line(),
      catalogue: _catalogue,
      cartSize: 1,
    );
    expect(data, isNotNull);
    expect(data!.autoExpand, isTrue);
    expect(data.deals.length, lessThanOrEqualTo(6));
    expect(data.deals.map((deal) => deal.productId), isNot(contains('p1')));
    expect(data.deals.first.productId, 'p2');
    expect(data.deals.first.relation, RelatedDealRelation.cheaper);
  });

  test('a cheaper deal at least ₹1,000 below the line auto-expands', () {
    final data = relatedDealsForLine(
      line: _line(),
      catalogue: _catalogue,
      cartSize: 2,
    );
    expect(data, isNotNull);
    expect(data!.autoExpand, isTrue);
  });

  test('manual close is remembered per line', () {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(relatedDealsOpenProvider.notifier).setOpen('line_1', false);
    expect(container.read(relatedDealsOpenProvider)['line_1'], isFalse);
  });

  testWidgets('block auto-expands for one cart line and confirms an add',
      (tester) async {
    final cart = Cart(id: 'cart_1', items: <CartLineItem>[_line()]);
    final fake = _FakeCartNotifier(cart);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          productsProvider.overrideWith((ref) async => _catalogue),
          cartProvider.overrideWith(() => fake),
        ],
        child: MaterialApp(
          theme: AgencyTheme.light(),
          home: const Scaffold(
            body: Padding(
              padding: EdgeInsets.all(16),
              child: RelatedDealsBlock(item: _lineItem),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 700));

    expect(find.text('Related deals'), findsOneWidget);
    expect(find.text('+ Add'), findsWidgets);

    await tester.tap(find.text('+ Add').first);
    await tester.pump();
    expect(fake.addCount, 1);
    expect(find.text('✓ Added'), findsOneWidget);
  });
}

const CartLineItem _lineItem = CartLineItem(
  id: 'line_1',
  title: 'Line product',
  quantity: 1,
  productId: 'p1',
  variantId: 'v1',
  unitPrice: Money(amount: 200000, currencyCode: 'INR'),
);
