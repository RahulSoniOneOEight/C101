import 'package:flutter/foundation.dart' show kDebugMode, kReleaseMode;

/// Static runtime configuration for the BuildKart storefront.
///
/// Values are supplied at build time via `--dart-define` and fall back to
/// localhost defaults that match the local staging stack.
///
/// Example:
/// ```sh
/// flutter run \
///   --dart-define=MEDUSA_BASE_URL=http://localhost:9010 \
///   --dart-define=MEDUSA_PUBLISHABLE_KEY=pk_... \
///   --dart-define=EXPERIENCE_API_BASE_URL=http://localhost:9020
/// ```
class AppConfig {
  const AppConfig._();

  static const String environment = String.fromEnvironment(
    'BUILDKART_ENVIRONMENT',
    defaultValue: 'development',
  );

  /// Commerce/Marketplace backend (Medusa + Mercur), staging port 9010.
  static const String medusaBaseUrl = String.fromEnvironment(
    'MEDUSA_BASE_URL',
    defaultValue: 'http://localhost:9010',
  );

  /// Composed Experience API (shared backend), staging port 9020.
  static const String experienceApiBaseUrl = String.fromEnvironment(
    'EXPERIENCE_API_BASE_URL',
    defaultValue: 'http://localhost:9020',
  );

  /// Only the unused direct-Medusa client needs this. The app's live traffic
  /// goes through the Experience API, which holds the server-side key, so a
  /// production build must not bake a staging publishable key.
  static const String medusaPublishableKey = String.fromEnvironment(
    'MEDUSA_PUBLISHABLE_KEY',
    defaultValue: '',
  );

  /// Whether the storefront may fall back to the seeded demo catalog when the
  /// API is unreachable.
  ///
  /// This is a **dev-only** convenience for UI review: it is tied to
  /// [kDebugMode], so it is always `false` in release/profile builds and can
  /// never silently serve demo data to production users.
  static const bool useMockData = kDebugMode;

  /// Explicit opt-in for the prototype's offline cart.
  ///
  /// The offline cart is disabled by default. A failed API call must never
  /// persist a fake `local_cart` id, because every later add/checkout against
  /// that id returns 404 and the order silently never reaches the backend.
  static const bool allowOfflineCart = bool.fromEnvironment(
    'ALLOW_OFFLINE_CART',
    defaultValue: false,
  );

  /// Short build identifier shown in the staging strip. Pass the commit SHA at
  /// build time so a stale tab or an older cached bundle is immediately obvious.
  static const String buildId = String.fromEnvironment(
    'BUILD_ID',
    defaultValue: 'dev',
  );

  /// Whether this process bootstrapped remote catalogue reads.
  ///
  /// Set by [main] before the app is mounted. Widget tests mount the app without
  /// running [main], so they render the deterministic local fallback instead of
  /// starting an HTTP request that would outlive the test binding.
  static bool _liveCatalogueEnabled = false;

  static bool get liveCatalogueEnabled => _liveCatalogueEnabled;

  static void enableLiveCatalogue() => _liveCatalogueEnabled = true;

  static void validateForRelease() {
    if (!kReleaseMode) return;
    if (environment != 'staging' && environment != 'production') {
      throw StateError(
          'Release builds must set BUILDKART_ENVIRONMENT=staging or production.');
    }
    for (final entry in <String, String>{
      'EXPERIENCE_API_BASE_URL': experienceApiBaseUrl,
      'MEDUSA_BASE_URL': medusaBaseUrl,
    }.entries) {
      final uri = Uri.tryParse(entry.value);
      if (uri == null ||
          uri.scheme != 'https' ||
          uri.host.isEmpty ||
          uri.host == 'localhost' ||
          uri.host == '127.0.0.1') {
        throw StateError(
            '${entry.key} must be a non-local HTTPS URL in release builds.');
      }
    }
  }
}
