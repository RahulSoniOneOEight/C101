import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';

import '../domain/presentation.dart';

/// Optional CMS welcome creative. When the CMS has no image (or the image
/// fails) the caller can pass a branded `fallback`, so the auth card always
/// carries a creative instead of collapsing to empty space.
class WelcomeBanner extends StatelessWidget {
  const WelcomeBanner({this.banner, this.fallback, super.key});

  final StorefrontBanner? banner;
  final Widget? fallback;

  String? _url(bool wide) {
    final value = banner;
    if (value == null) return null;
    return wide
        ? (value.imageDesktopUrl ??
            value.imageTabletUrl ??
            value.imageMobileUrl ??
            value.imageUrl)
        : (value.imageMobileUrl ??
            value.imageTabletUrl ??
            value.imageDesktopUrl ??
            value.imageUrl);
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final wide = constraints.maxWidth >= 700;
        final url = _url(wide);
        if (url == null || url.trim().isEmpty) {
          return _withSpacing(fallback);
        }
        return Padding(
          padding: const EdgeInsets.only(bottom: AgencySpacing.lg),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(AgencyRadius.lg),
            child: AspectRatio(
              aspectRatio: wide ? 16 / 7 : 16 / 9,
              child: Image.network(
                url,
                fit: BoxFit.cover,
                semanticLabel: banner?.imageAlt,
                errorBuilder: (context, error, stackTrace) =>
                    _withSpacing(fallback, compact: true),
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _withSpacing(Widget? child, {bool compact = false}) {
    if (child == null) return const SizedBox.shrink();
    return Padding(
      padding: EdgeInsets.only(bottom: compact ? 0 : AgencySpacing.lg),
      child: child,
    );
  }
}
