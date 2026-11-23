import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';

import 'hexagon_backdrop.dart';

const Color _ink = Color(0xFF1C2260);
const Color _honey = Color(0xFFF5A800);
const Color _pageNavy = Color(0xFF10164A);

/// Shared shell for the onboarding and sign-in surfaces: navy hexagon backdrop,
/// a white headline block and a raised white card holding the actual content.
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({
    required this.headline,
    required this.subtitle,
    required this.child,
    super.key,
  });

  final String headline;
  final String subtitle;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _pageNavy,
      body: Stack(
        fit: StackFit.expand,
        children: <Widget>[
          const HexagonBackdrop(radius: 28),
          SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(
                horizontal: AgencySpacing.lg,
                vertical: AgencySpacing.lg,
              ),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 460),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: <Widget>[
                      const SizedBox(height: AgencySpacing.lg),
                      Text(
                        headline,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 30,
                          height: 1.16,
                          fontWeight: FontWeight.w800,
                          color: Colors.white,
                          letterSpacing: -0.4,
                        ),
                      ),
                      const SizedBox(height: AgencySpacing.sm),
                      Text(
                        subtitle,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 15,
                          height: 1.35,
                          color: Colors.white.withValues(alpha: 0.82),
                        ),
                      ),
                      const SizedBox(height: AgencySpacing.xl),
                      Container(
                        padding: const EdgeInsets.all(AgencySpacing.lg),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(28),
                          border: Border.all(
                            color: const Color(0xFFC9CEF5),
                            width: 1.5,
                          ),
                          boxShadow: <BoxShadow>[
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.18),
                              blurRadius: 30,
                              offset: const Offset(0, 14),
                            ),
                            BoxShadow(
                              color: const Color(0xFF5B6EE1)
                                  .withValues(alpha: 0.22),
                              blurRadius: 22,
                              spreadRadius: 2,
                            ),
                          ],
                        ),
                        child: child,
                      ),
                      const SizedBox(height: AgencySpacing.lg),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Branded hero used inside the auth card. Two variants: the wordmark hero on
/// onboarding and the "one app" hero on sign-in.
class BrandedBanner extends StatelessWidget {
  const BrandedBanner({
    this.titleTop,
    this.titleAccent,
    this.subtitle,
    this.showWordmark = false,
    this.borderRadius = 24,
    super.key,
  });

  final String? titleTop;
  final String? titleAccent;
  final String? subtitle;
  final bool showWordmark;

  /// Corner radius. Set to zero when exporting the artwork as a full-bleed
  /// CMS asset; the consuming banner applies its own clip.
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(borderRadius),
      child: AspectRatio(
        aspectRatio: showWordmark ? 1.85 : 1.9,
        child: Stack(
          fit: StackFit.expand,
          children: <Widget>[
            const HexagonBackdrop(radius: 22, showAccents: true),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 18),
              child: Center(
                // The banner keeps its mock aspect ratio; on narrow cards the
                // copy scales down instead of overflowing the fixed height.
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: showWordmark ? _wordmark() : _tagline(),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _wordmark() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Image.asset(
          'assets/branding/bazarbee-app-icon.png',
          height: 56,
          width: 56,
          fit: BoxFit.contain,
        ),
        const SizedBox(height: 10),
        Row(
          mainAxisSize: MainAxisSize.min,
          children: const <Widget>[
            Text(
              'Bazar',
              style: TextStyle(
                color: Colors.white,
                fontSize: 28,
                fontWeight: FontWeight.w800,
              ),
            ),
            Text(
              'Bee',
              style: TextStyle(
                color: _honey,
                fontSize: 28,
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _tagline() {
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: <Widget>[
        Text(
          titleTop ?? 'One app for',
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 22,
            fontWeight: FontWeight.w700,
          ),
        ),
        Text(
          titleAccent ?? 'home & trade',
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: _honey,
            fontSize: 25,
            fontWeight: FontWeight.w800,
            height: 1.1,
          ),
        ),
        if ((subtitle ?? '').trim().isNotEmpty) ...<Widget>[
          const SizedBox(height: 8),
          Text(
            subtitle!,
            textAlign: TextAlign.center,
            style: TextStyle(
              color: Colors.white.withValues(alpha: 0.85),
              fontSize: 13,
            ),
          ),
        ],
      ],
    );
  }
}

/// A single value proposition on the onboarding card.
class AuthBenefit extends StatelessWidget {
  const AuthBenefit({
    required this.icon,
    required this.title,
    required this.subtitle,
    super.key,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: const Color(0xFFEEF0FF),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(icon, size: 21, color: const Color(0xFF5B6EE1)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  title,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: _ink,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: const TextStyle(
                    fontSize: 13,
                    height: 1.35,
                    color: Color(0xFF5B6478),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
