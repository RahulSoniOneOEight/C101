import 'dart:async';

import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:app_links/app_links.dart';
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'router/app_router.dart';
import 'notifications/push_notification_coordinator.dart';
import 'data/experience_api.dart';
import 'core/app_config.dart';
import 'core/session_route_policy.dart';
import 'providers/notifications_providers.dart';
import 'widgets/staging_strip.dart';

/// Root widget of the PinCommerce storefront.
class PinCommerceApp extends ConsumerStatefulWidget {
  const PinCommerceApp({super.key});

  @override
  ConsumerState<PinCommerceApp> createState() => _PinCommerceAppState();
}

class _PinCommerceAppState extends ConsumerState<PinCommerceApp> {
  StreamSubscription<String>? _deepLinkSubscription;
  StreamSubscription<void>? _refreshSubscription;
  StreamSubscription<Uri>? _appLinkSubscription;

  @override
  void initState() {
    super.initState();
    final push = ref.read(pushNotificationCoordinatorProvider);
    _deepLinkSubscription = push.deepLinks.listen((location) {
      ref.read(appRouterProvider).go(location);
    });
    _refreshSubscription = push.inboxRefreshes.listen((_) {
      ref.read(notificationsProvider.notifier).refresh().catchError((_) {});
    });
    _listenForMagicLinks();
    Future<void>.microtask(() async {
      try {
        final api = ref.read(experienceApiProvider);
        final restored = await api.restoreSession();
        if (!restored) return;
        await push.activate();
        await ref.read(notificationsProvider.notifier).refresh();
        final contexts = await api.getMyContexts();
        final roles = contexts
            .expand(
                (context) => (context['roles'] as List? ?? const <dynamic>[]))
            .map((role) => role.toString())
            .toSet();
        final router = ref.read(appRouterProvider);
        final redirect = restoredSessionRedirect(
          currentPath: router.routeInformationProvider.value.uri.path,
          roles: roles,
        );
        if (redirect != null) router.go(redirect);
      } catch (_) {
        // Startup stays usable when secure storage, FCM or the staging API is unavailable.
      }
    });
  }

  /// Android App Links hand the emailed https URL to the app. The token is
  /// routed through the same /auth/email screen the web build uses.
  void _listenForMagicLinks() {
    if (kIsWeb) return;
    final links = AppLinks();
    _appLinkSubscription = links.uriLinkStream.listen(_openMagicLink);
    links.getInitialLink().then((uri) {
      if (uri != null) _openMagicLink(uri);
    }).catchError((_) {});
  }

  void _openMagicLink(Uri uri) {
    if (uri.path != '/auth/email') return;
    final token = uri.queryParameters['token']?.trim() ?? '';
    if (token.isEmpty) return;
    ref
        .read(appRouterProvider)
        .go('/auth/email?token=${Uri.encodeComponent(token)}');
  }

  @override
  void dispose() {
    _deepLinkSubscription?.cancel();
    _refreshSubscription?.cancel();
    _appLinkSubscription?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final router = ref.watch(appRouterProvider);
    return MaterialApp.router(
      title: 'BazarBee',
      theme: AgencyTheme.light(),
      routerConfig: router,
      builder: (context, child) {
        final body = child ?? const SizedBox.shrink();
        if (AppConfig.environment != 'staging') return body;

        // A corner ribbon always sits on top of a control (here, the cart). A full-width strip can
        // never cover a tap target, and it disappears outside staging.
        return Column(
          children: <Widget>[
            const StagingStrip(),
            Expanded(child: body),
          ],
        );
      },
    );
  }
}
