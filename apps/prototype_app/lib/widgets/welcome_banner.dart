import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';

import '../domain/presentation.dart';

/// Optional CMS welcome creative. When the CMS has no image (or the image
/// fails) the caller can pass a branded `fallback`, so the auth card always
/// carries a creative instead of collapsing to empty space.
class WelcomeBanner extends StatelessWidget {
  const WelcomeBanner({
    this.banner,
    this.fallback,
    this.aspectRatio,
    this.borderRadius = AgencyRadius.lg,
    super.key,
  });

  final StorefrontBanner? banner;
  final Widget? fallback;

  /// Fixed creative ratio. Auth uses a taller card ratio (~1.9); other
  /// surfaces keep the wide 16:7 / mobile 16:9 defaults.
  final double? aspectRatio;

  /// Corner radius applied to the CMS creative. The built-in banner owns its
  /// own radius, so pass the same value on both paths for a consistent card.
  final double borderRadius;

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
          return fallback ?? const SizedBox.shrink();
        }
        // Spacing belongs to the caller: auth cards add their own gap.
        return ClipRRect(
          borderRadius: BorderRadius.circular(borderRadius),
          child: AspectRatio(
            aspectRatio: aspectRatio ?? (wide ? 16 / 7 : 16 / 9),
            child: Image.network(
              url,
              fit: BoxFit.cover,
              semanticLabel: banner?.imageAlt,
              loadingBuilder: (context, child, progress) {
                if (progress == null) return child;
                final colors = Theme.of(context).extension<AgencyColors>() ??
                    AgencyColors.light;
                return ColoredBox(color: colors.surfaceInteractive);
              },
              errorBuilder: (context, error, stackTrace) =>
                  fallback ?? const SizedBox.shrink(),
            ),
          ),
        );
      },
    );
  }
}
