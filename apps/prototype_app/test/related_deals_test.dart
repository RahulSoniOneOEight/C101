import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/domain/account_models.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/related_deals.dart';
import 'package:prototype_app/providers/account_providers.dart';
import 'package:prototype_app/providers/cart_providers.dart';
import 'package:prototype_app/providers/related_deals_providers.dart';
import 'package:prototype_app/widgets/related_deals_block.dart';

const CartLineItem _lineItem = CartLineItem(
  id: 'line_1',
  title: 'Line product',
  quantity: 1,
  productId: 'p1',
  variantId: 'v1',
  unitPrice: Money(amount: 200000, currencyCode: 'INR'),
);

RelatedDeal _deal(
  String id, {
  required int price,
  required int mrp,
  required RelatedDealRelation relation,
}) {
  return RelatedDeal(
    offerId: 'of_$id',
    productId: id,
    variantId: 'v_$id',
    sku: 'SKU-$id',
    relation: relation,
    relationLabel: relation == RelatedDealRelation.cheaper
        ? 'Cheaper option'
        : 'Upgrade option',
    title: '$id title',
    seller: 'Seller',
    price: price,
    mrp: mrp,
    saving: mrp - price,
    discountPct: 18,
    inStock: true,
  );
}

final _data = RelatedDealsData(
  lineId: 'line_1',
  maxSaving: 195,
  autoExpand: true,
  deals: <RelatedDeal>[
    _deal('p2', price: 115, mrp: 140, relation: RelatedDealRelation.cheaper),
    _deal('p3', price: 955, mrp: 1150, relation: RelatedDealRelation.upgrade),
    _deal('p4', price: 845, mrp: 1010, relation: RelatedDealRelation.upgrade),
  ],
);

class _FakeExperienceApi extends ExperienceApi {
  _FakeExperienceApi() : super(Dio());

  @override
  Future<RelatedDealsData?> getRelatedDeals({
    required String lineId,
    required String productId,
    String? offerId,
    required int cartSize,
    Set<String> excludeProductIds = const <String>{},
    String locale = 'en-IN',
    String channel = 'b2c',
  }) async =>
      _data;
}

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

class _FakeSettingsNotifier extends SettingsNotifier {
  _FakeSettingsNotifier(this.language);

  final AppLanguage language;

  @override
  AppSettings build() => AppSettings(language: language);
}

void main() {
  test('parses the server contract with rupee amounts and relation labels', () {
    final data = RelatedDealsData.fromJson(<String, dynamic>{
      'lineId': 'cl_1',
      'maxSaving': 195,
      'autoExpand': true,
      'deals': <dynamic>[
        <String, dynamic>{
          'offerId': 'of_1',
          'productId': 'p1',
          'variantId': 'v1',
          'sku': 'SKU-1',
          'relation': 'cheaper',
          'relationLabel': 'Cheaper option',
          'title': 'Pump',
          'seller': 'Seller',
          'imageUrl': null,
          'price': 955,
          'mrp': 1150,
          'saving': 195,
          'discountPct': 17,
          'inStock': true,
        },
      ],
    });
    expect(data.autoExpand, isTrue);
    expect(data.maxSaving, 195);
    expect(data.deals.single.price, 955);
    expect(data.deals.single.relation, RelatedDealRelation.cheaper);
    expect(data.deals.single.relationLabel, 'Cheaper option');
  });

  test('manual close is remembered per line', () {
    final container = ProviderContainer();
    addTearDown(container.dispose);
    container.read(relatedDealsOpenProvider.notifier).setOpen('line_1', false);
    expect(container.read(relatedDealsOpenProvider)['line_1'], isFalse);
  });

  testWidgets('block auto-expands and confirms an add', (tester) async {
    final cart = const Cart(id: 'cart_1', items: <CartLineItem>[_lineItem]);
    final fake = _FakeCartNotifier(cart);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          experienceApiProvider.overrideWithValue(_FakeExperienceApi()),
          cartProvider.overrideWith(() => fake),
          settingsProvider.overrideWith(
            () => _FakeSettingsNotifier(AppLanguage.english),
          ),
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
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1200));

    expect(find.text('Related deals'), findsOneWidget);
    expect(find.text('+ Add'), findsWidgets);

    await tester.tap(find.text('+ Add').first);
    await tester.pump();
    expect(fake.addCount, 1);
    expect(find.text('✓ Added'), findsOneWidget);
  });

  testWidgets('block renders Hindi chrome when the app language is Hindi',
      (tester) async {
    final cart = const Cart(id: 'cart_1', items: <CartLineItem>[_lineItem]);
    final fake = _FakeCartNotifier(cart);
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          experienceApiProvider.overrideWithValue(_FakeExperienceApi()),
          cartProvider.overrideWith(() => fake),
          settingsProvider.overrideWith(
            () => _FakeSettingsNotifier(AppLanguage.hindi),
          ),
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
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1200));

    expect(find.text('संबंधित ऑफ़र'), findsOneWidget);
    expect(find.text('+ जोड़ें'), findsWidgets);
    expect(find.textContaining('तक बचत'), findsOneWidget);
    expect(find.textContaining('छूट'), findsWidgets);
  });
}
