import 'dart:convert';

import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/domain/account_models.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/pickup_models.dart';
import 'package:prototype_app/providers/account_providers.dart';
import 'package:prototype_app/providers/cart_providers.dart';
import 'package:prototype_app/providers/catalog_providers.dart';
import 'package:prototype_app/screens/cart_screen.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _CountingApi extends ExperienceApi {
  _CountingApi() : super(Dio());
  int applyDeliveryCalls = 0;

  @override
  Future<Cart> applyDelivery(String cartId) async {
    applyDeliveryCalls++;
    throw StateError('Cart page must not switch a pickup cart to delivery');
  }
}

Future<Widget> _host(
  Map<String, Object> prefsValues, {
  ExperienceApi? api,
  SavedAddress? address,
}) async {
  SharedPreferences.setMockInitialValues(prefsValues);
  final prefs = await SharedPreferences.getInstance();
  return ProviderScope(
    overrides: [
      sharedPreferencesProvider.overrideWithValue(prefs),
      productsProvider.overrideWith((ref) async => demoProducts),
      if (api != null) experienceApiProvider.overrideWithValue(api),
      if (address != null)
        checkoutStartAddressProvider.overrideWithValue(address),
    ],
    child: MaterialApp(theme: AgencyTheme.light(), home: const CartScreen()),
  );
}

void main() {
  test('Cart JSON keeps item and shipping discount parts separate', () {
    final delivery = Cart.fromJson(<String, dynamic>{
      'id': 'cart_live_quote',
      'currency_code': 'INR',
      'subtotal': 11000,
      'item_subtotal': 11000,
      'discount_total': 550,
      'item_discount_total': 550,
      'shipping_discount_total': 0,
      'shipping_total': 9900,
      'total': 20350,
      'fulfilment_mode': 'delivery',
      'promotions': <dynamic>[
        <String, dynamic>{'code': 'FLAT5', 'label': 'Flat5%', 'is_automatic': true},
      ],
    });
    expect(delivery.itemDiscountTotal!.amount, 550);
    expect(delivery.discountTotal!.amount, 550);
    expect(delivery.shippingTotal!.amount, 9900);
    expect(delivery.total!.amount, 20350);
    expect(delivery.isPickup, isFalse);

    final pickup = Cart.fromJson(<String, dynamic>{
      'id': 'cart_pickup',
      'children': <dynamic>[],
      'subtotal': 11000,
      'discount_total': 550,
      'item_discount_total': 550,
      'shipping_total': 0,
      'total': 10450,
      'fulfilment_mode': 'pickup',
      'pickup': <String, dynamic>{'city': 'Banswara', 'postal_code': '327001'},
    });
    expect(pickup.isPickup, isTrue);
    expect(pickup.shippingTotal!.amount, 0);
    expect(pickup.total!.amount, 10450);
  });

  testWidgets('Cart page shows product subtotal, discount, shipping and total',
      (tester) async {
    const cart = Cart(
      id: 'cart_flt5',
      subtotal: Money(amount: 11000, currencyCode: 'INR'),
      discountTotal: Money(amount: 550, currencyCode: 'INR'),
      itemDiscountTotal: Money(amount: 550, currencyCode: 'INR'),
      shippingTotal: Money(amount: 9900, currencyCode: 'INR'),
      total: Money(amount: 20350, currencyCode: 'INR'),
      promotions: [AppliedPromotion(code: 'FLAT5', label: 'Flat5%', isAutomatic: true)],
      items: [
        CartLineItem(
          id: 'line_1',
          title: 'EPCOS 2.5 uF capacitor',
          quantity: 1,
          unitPrice: Money(amount: 11000, currencyCode: 'INR'),
        ),
      ],
      delivery: CartDelivery(
        pincode: '302001',
        total: Money(amount: 9900, currencyCode: 'INR'),
        lines: [
          CartDeliveryLine(
            sellerId: 'seller_1',
            sellerName: 'Arihant Trader',
            optionId: 'so_delivery',
            name: 'Delivery',
            amount: Money(amount: 9900, currencyCode: 'INR'),
          ),
        ],
      ),
    );
    await tester.pumpWidget(await _host(
      <String, Object>{'cart_v1': jsonEncode(cart.toJson())},
    ));
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.text('Subtotal'), findsOneWidget);
    // Unit price on the cart line plus the summary subtotal.
    expect(find.text(Money(amount: 11000, currencyCode: 'INR').formatted),
        findsNWidgets(2));
    expect(find.textContaining('Discount · Flat5%'), findsOneWidget);
    expect(
      find.text('-${Money(amount: 550, currencyCode: 'INR').formatted}'),
      findsOneWidget,
    );
    expect(find.text('Shipping'), findsOneWidget);
    expect(find.text(Money(amount: 9900, currencyCode: 'INR').formatted),
        findsOneWidget);
    expect(find.text(Money(amount: 20350, currencyCode: 'INR').formatted),
        findsOneWidget);
  });

  testWidgets('Pickup cart shows Pickup Free and is not switched to delivery',
      (tester) async {
    final api = _CountingApi();
    const address = SavedAddress(
      id: 'addr_1',
      label: 'Home',
      fullName: 'Buyer One',
      phone: '9876543210',
      line1: '12 Street',
      city: 'Jaipur',
      state: 'Rajasthan',
      pincode: '302001',
      isDefault: true,
    );
    const cart = Cart(
      id: 'cart_pickup',
      subtotal: Money(amount: 11000, currencyCode: 'INR'),
      discountTotal: Money(amount: 550, currencyCode: 'INR'),
      itemDiscountTotal: Money(amount: 550, currencyCode: 'INR'),
      shippingTotal: Money(amount: 0, currencyCode: 'INR'),
      total: Money(amount: 10450, currencyCode: 'INR'),
      promotions: [AppliedPromotion(code: 'FLAT5', label: 'Flat5%', isAutomatic: true)],
      fulfilmentMode: 'pickup',
      pickup: PickupDetails(
        city: 'Banswara',
        state: 'Rajasthan',
        postalCode: '327001',
        hours: '10:00-19:00',
        addressNote: 'Address shared after order',
      ),
      items: [
        CartLineItem(
          id: 'line_1',
          title: 'EPCOS 2.5 uF capacitor',
          quantity: 1,
          unitPrice: Money(amount: 11000, currencyCode: 'INR'),
        ),
      ],
    );
    await tester.pumpWidget(await _host(
      <String, Object>{'cart_v1': jsonEncode(cart.toJson())},
      api: api,
      address: address,
    ));
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.text('Pickup'), findsOneWidget);
    expect(find.text('Free'), findsOneWidget);
    expect(find.text('Set a delivery address'), findsNothing);
    expect(find.text('Check delivery fee'), findsNothing);
    expect(find.text(Money(amount: 10450, currencyCode: 'INR').formatted),
        findsOneWidget);
    expect(api.applyDeliveryCalls, 0);
  });

  test('failed quantity update keeps server-authoritative totals intact',
      () async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final prefs = await SharedPreferences.getInstance();
    final api = _CountingApi();
    final container = ProviderContainer(
      overrides: [
        sharedPreferencesProvider.overrideWithValue(prefs),
        productsProvider.overrideWith((ref) async => demoProducts),
        experienceApiProvider.overrideWithValue(api),
      ],
    );
    addTearDown(container.dispose);

    const cart = Cart(
      id: 'cart_server_1',
      subtotal: Money(amount: 11000, currencyCode: 'INR'),
      discountTotal: Money(amount: 550, currencyCode: 'INR'),
      itemDiscountTotal: Money(amount: 550, currencyCode: 'INR'),
      shippingTotal: Money(amount: 9900, currencyCode: 'INR'),
      total: Money(amount: 20350, currencyCode: 'INR'),
      items: [
        CartLineItem(
          id: 'line_1',
          title: 'Capacitor',
          quantity: 1,
          unitPrice: Money(amount: 11000, currencyCode: 'INR'),
        ),
      ],
    );
    await container.read(cartProvider.notifier).replaceFromServer(cart);
    await container.read(cartProvider.notifier).updateQuantity('line_1', 2);

    final after = container.read(cartProvider).value!;
    expect(after.items.single.quantity, 1);
    expect(after.subtotal!.amount, 11000);
    expect(after.discountTotal!.amount, 550);
    expect(after.shippingTotal!.amount, 9900);
    expect(after.total!.amount, 20350);
  });
}
