import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:prototype_app/app.dart';
import 'package:prototype_app/data/experience_api.dart';
import 'package:prototype_app/data/local_store.dart';
import 'package:prototype_app/domain/models.dart';
import 'package:prototype_app/domain/presentation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Fakes the Experience API client so the smoke test runs without a backend.
class _FakeExperienceApi extends ExperienceApi {
  _FakeExperienceApi() : super(Dio());

  @override
  Future<List<Product>> getComposedProducts({
    int limit = 50,
    int offset = 0,
    String? collectionId,
    String channel = 'b2c',
    String? catalogueImport,
  }) async {
    return const <Product>[];
  }

  @override
  Future<List<Product>> getAllComposedProducts({
    String channel = 'b2c',
    String? catalogueImport,
    int pageSize = 250,
    int maxPages = 20,
  }) async {
    return const <Product>[];
  }

  @override
  Future<List<StorefrontSection>> getLayoutSections(
      {String locale = 'en-IN', String channel = 'b2c'}) async {
    return const <StorefrontSection>[];
  }

  @override
  Future<Cart> createCart({String? channel}) async => const Cart(id: 'cart_test');
}

void main() {
  testWidgets('app renders the empty catalog', (tester) async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final prefs = await SharedPreferences.getInstance();

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          sharedPreferencesProvider.overrideWithValue(prefs),
          experienceApiProvider.overrideWithValue(_FakeExperienceApi()),
        ],
        child: const PinCommerceApp(),
      ),
    );
    await tester.pumpAndSettle();

    // Onboarding → Login. Both consumer and trade modes now require an
    // allowlisted OTP identity, so the consumer path no longer bypasses auth.
    await tester.ensureVisible(find.text('Get Started'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Get Started'));
    await tester.pumpAndSettle();

    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is Image &&
            widget.image is AssetImage &&
            (widget.image as AssetImage).assetName ==
                'assets/branding/bazarbee-logo-light.png',
      ),
      findsOneWidget,
    );
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.text('Email me a code'), findsOneWidget);
    expect(find.text('Sign In'), findsNothing);
  });
}
