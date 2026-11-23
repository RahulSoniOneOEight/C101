import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:prototype_app/widgets/auth_creatives.dart';

const String _fontDir =
    'C:/Users/LENOVO/Documents/flutter_windows_3.47.4-stable/flutter/bin/cache/artifacts/material_fonts';

const String _output = 'build/auth-b2c.png';

Future<void> _loadFont(String family, List<String> files) async {
  final loader = FontLoader(family);
  var loaded = false;
  for (final file in files) {
    final path = '$_fontDir/$file';
    if (!File(path).existsSync()) continue;
    final bytes = File(path).readAsBytesSync();
    loader.addFont(Future<ByteData>.value(ByteData.view(bytes.buffer)));
    loaded = true;
  }
  if (loaded) await loader.load();
}

/// Generates the 1200x632 B2C sign-in creative used by the CMS auth placement.
///
/// Run from apps/prototype_app:
///   flutter test tool/render_auth_banner.dart
///
/// Then convert the PNG to WebP with Pillow:
///   python -c "from PIL import Image; Image.open('build/auth-b2c.png').save('web/branding/banners/auth-b2c.webp', 'WEBP', quality=90, method=6)"
void main() {
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFont('Roboto', <String>[
      'roboto-regular.ttf',
      'roboto-medium.ttf',
      'roboto-bold.ttf',
      'roboto-black.ttf',
    ]);
  });

  testWidgets('render the auth banner', (tester) async {
    // Phone-width layout, 4x raster: 300x158 logical -> 1200x632 px.
    await tester.binding.setSurfaceSize(const Size(300, 158));
    addTearDown(() => tester.binding.setSurfaceSize(null));

    final key = GlobalKey();
    await tester.pumpWidget(
      MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData(fontFamily: 'Roboto', useMaterial3: true),
        home: Scaffold(
          body: RepaintBoundary(
            key: key,
            child: const BrandedBanner(
              borderRadius: 0,
              subtitle: 'Lighting · Décor · Paint · Tools',
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final boundary =
        key.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    final bytes = await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 4);
      final data = await image.toByteData(format: ui.ImageByteFormat.png);
      final result = data!.buffer.asUint8List();
      image.dispose();
      return result;
    });
    expect(bytes, isNotNull);

    final file = File(_output);
    file.parent.createSync(recursive: true);
    file.writeAsBytesSync(bytes!);
    // ignore: avoid_print
    print('wrote ${file.path} 1200x632');
  });
}
