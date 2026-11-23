import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_web_plugins/url_strategy.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/app_config.dart';
import 'data/local_store.dart';

@pragma('vm:entry-point')
Future<void> _firebaseMessagingBackgroundHandler(RemoteMessage message) async {
  if (Firebase.apps.isEmpty) await Firebase.initializeApp();
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (kIsWeb) usePathUrlStrategy();
  AppConfig.validateForRelease();
  AppConfig.enableLiveCatalogue();
  if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
    // Push is optional for a store build: without a google-services.json the
    // Firebase app cannot initialise, and that must not stop the storefront
    // from launching. A staging build still enforces its own project.
    try {
      final firebase = await Firebase.initializeApp();
      if (AppConfig.environment == 'staging' &&
          firebase.options.projectId != 'buildkart-staging') {
        throw StateError(
            'Only the buildkart-staging Firebase project is permitted in staging.');
      }
      FirebaseMessaging.onBackgroundMessage(_firebaseMessagingBackgroundHandler);
    } catch (error) {
      debugPrint('Push notifications unavailable: $error');
    }
  }
  final prefs = await SharedPreferences.getInstance();
  runApp(
    ProviderScope(
      overrides: [sharedPreferencesProvider.overrideWithValue(prefs)],
      child: const PinCommerceApp(),
    ),
  );
}
