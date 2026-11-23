import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/domain/presentation.dart';
import 'package:prototype_app/providers/catalog_providers.dart';
import 'package:prototype_app/screens/b2c_flow_screens.dart';
import 'package:prototype_app/widgets/auth_creatives.dart';
import 'package:prototype_app/widgets/welcome_banner.dart';

const String _fontDir =
    'C:/Users/LENOVO/Documents/flutter_windows_3.47.4-stable/flutter/bin/cache/artifacts/material_fonts';

Future<void> _loadFont(String family, List<String> files) async {
  final loader = FontLoader(family);
  var loaded = false;
  for (final file in files) {
    final path = '$_fontDir/$file';
    if (!File(path).existsSync()) continue;
    final bytes = File(path).readAsBytesSync();
    loader.addFont(
      Future<ByteData>.value(ByteData.view(bytes.buffer)),
    );
    loaded = true;
  }
  if (loaded) await loader.load();
}

void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFont('Roboto', <String>[
      'roboto-regular.ttf',
      'roboto-medium.ttf',
      'roboto-bold.ttf',
      'roboto-black.ttf',
    ]);
    await _loadFont('MaterialIcons', <String>['materialicons-regular.otf']);
  });

  Future<void> pumpScreen(
    WidgetTester tester,
    Widget screen, {
    List<Object> overrides = const <Object>[],
  }) async {
    await tester.binding.setSurfaceSize(const Size(430, 932));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      ProviderScope(
        overrides: overrides.cast(),
        child: MaterialApp(
          debugShowCheckedModeBanner: false,
          theme: ThemeData(fontFamily: 'Roboto', useMaterial3: true),
          home: screen,
        ),
      ),
    );
    // Decode the brand images so the golden shows the real card, not a gap.
    await tester.runAsync(() async {
      final context = tester.element(find.byType(MaterialApp));
      for (final asset in const <String>[
        'assets/branding/bazarbee-app-icon.png',
        'assets/branding/bazarbee-logo-light.png',
      ]) {
        await precacheImage(AssetImage(asset), context);
      }
    });
    await tester.pump(const Duration(milliseconds: 400));
    await tester.pump(const Duration(milliseconds: 400));
  }

  testWidgets('onboarding creative', (tester) async {
    await pumpScreen(tester, const OnboardingScreen());
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('goldens/auth/onboarding.png'),
    );
  });

  testWidgets('sign-in creative', (tester) async {
    await pumpScreen(tester, const LoginScreen());
    await expectLater(
      find.byType(MaterialApp),
      matchesGoldenFile('goldens/auth/login.png'),
    );
  });

  testWidgets('sign-in reads the dedicated auth banner', (tester) async {
    const banner = StorefrontBanner(
      contentKey: 'auth-b2c-signin',
      placement: 'auth.banner',
      title: 'One app for home & trade',
      themeKey: 'brand',
      imageMobileUrl: 'https://example.test/auth-b2c.webp',
      imageDesktopUrl: 'https://example.test/auth-b2c.webp',
    );
    await pumpScreen(
      tester,
      const LoginScreen(),
      overrides: <Object>[
        presentationProvider.overrideWithValue(
          const StorefrontPresentation(
            banners: <StorefrontBanner>[banner],
            categories: <StorefrontCategory>[],
          ),
        ),
      ],
    );

    final welcome = tester.widget<WelcomeBanner>(find.byType(WelcomeBanner));
    expect(welcome.banner?.contentKey, 'auth-b2c-signin');
    expect(welcome.aspectRatio, 1.9);
  });

  testWidgets('branded banner renders without CMS content', (tester) async {
    await tester.binding.setSurfaceSize(const Size(400, 240));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: Padding(
            padding: EdgeInsets.all(16),
            child: BrandedBanner(
              titleTop: 'One app for',
              titleAccent: 'home & trade',
              subtitle: 'Lighting · Décor · Paint · Tools',
            ),
          ),
        ),
      ),
    );
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.text('One app for'), findsOneWidget);
    expect(find.text('home & trade'), findsOneWidget);
  });
}
