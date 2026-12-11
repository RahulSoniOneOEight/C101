import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';

import 'hexagon_backdrop.dart';

/// Auth-surface brand constants.
///
/// The navy page, honey accent and lavender card edge belong to the auth
/// surface only. Text, action and surface tints resolve through [AgencyColors]
/// so the card follows the governed palette.
const Color _pageNavy = Color(0xFF10164A);
const Color _honey = Color(0xFFF5A800);
const Color _cardBorder = Color(0xFFC9CEF5);

/// Shared shell for the onboarding and sign-in surfaces: navy hexagon backdrop,
/// a white headline block and a raised white card holding the actual content.
///
/// When [footer] is supplied the card keeps that action area visible while the
/// card body scrolls, so the primary action never falls below the fold. Without
/// a footer the whole page scrolls as one unit (used by the sign-in form).
class AuthScaffold extends StatelessWidget {
  const AuthScaffold({
    required this.headline,
    required this.subtitle,
    required this.child,
    this.footer,
    super.key,
  });

  final String headline;
  final String subtitle;
  final Widget child;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: _pageNavy,
      body: Stack(
        fit: StackFit.expand,
        children: <Widget>[
          const HexagonBackdrop(radius: 28),
          SafeArea(
            child: LayoutBuilder(
              builder: (context, constraints) {
                // The pinned welcome card gets the denser layout earlier than
                // the sign-in page so its full value proposition can fit.
                final compact =
                    constraints.maxHeight < (footer == null ? 760 : 900);
                final horizontal =
                    compact ? AgencySpacing.md : AgencySpacing.lg;
                final vertical = compact ? AgencySpacing.md : AgencySpacing.lg;

                final pageVertical = compact
                    ? AgencySpacing.md
                    : AgencySpacing.md + AgencySpacing.xs;

                final header = _AuthHeader(
                  headline: headline,
                  subtitle: subtitle,
                  compact: compact,
                );

                if (footer == null) {
                  return SingleChildScrollView(
                    padding: EdgeInsets.symmetric(
                      horizontal: horizontal,
                      vertical: vertical,
                    ),
                    child: Center(
                      child: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 460),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[
                            SizedBox(
                              height:
                                  compact ? AgencySpacing.md : AgencySpacing.lg,
                            ),
                            header,
                            SizedBox(
                              height:
                                  compact ? AgencySpacing.md : AgencySpacing.xl,
                            ),
                            _AuthCard(
                              padding:
                                  compact ? AgencySpacing.md : AgencySpacing.lg,
                              child: child,
                            ),
                            SizedBox(
                              height:
                                  compact ? AgencySpacing.md : AgencySpacing.lg,
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }

                return Padding(
                  padding: EdgeInsets.symmetric(
                    horizontal: horizontal,
                    vertical: pageVertical,
                  ),
                  child: Center(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(maxWidth: 460),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: <Widget>[
                          SizedBox(
                            height:
                                compact ? AgencySpacing.sm : AgencySpacing.md,
                          ),
                          header,
                          SizedBox(
                            height: compact
                                ? AgencySpacing.md
                                : AgencySpacing.md + AgencySpacing.xs,
                          ),
                          Flexible(
                            child: _AuthCard(
                              padding: compact
                                  ? AgencySpacing.md
                                  : AgencySpacing.md + AgencySpacing.xs,
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  Flexible(
                                    child: _ScrollableBody(child: child),
                                  ),
                                  SizedBox(
                                    height: compact
                                        ? AgencySpacing.sm
                                        : AgencySpacing.md - AgencySpacing.xs,
                                  ),
                                  footer!,
                                ],
                              ),
                            ),
                          ),
                          SizedBox(
                            height:
                                compact ? AgencySpacing.xs : AgencySpacing.md,
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _AuthHeader extends StatelessWidget {
  const _AuthHeader({
    required this.headline,
    required this.subtitle,
    required this.compact,
  });

  final String headline;
  final String subtitle;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        Text(
          headline,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: compact ? 26 : 30,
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
            fontSize: compact ? 14 : 15,
            height: 1.35,
            color: Colors.white.withValues(alpha: 0.82),
          ),
        ),
      ],
    );
  }
}

class _AuthCard extends StatelessWidget {
  const _AuthCard({required this.child, required this.padding});

  final Widget child;
  final double padding;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(padding),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(28),
        border: Border.all(color: _cardBorder, width: 1.5),
        boxShadow: <BoxShadow>[
          BoxShadow(
            color: Colors.black.withValues(alpha: 0.18),
            blurRadius: 30,
            offset: const Offset(0, 14),
          ),
          BoxShadow(
            color: const Color(0xFF5B6EE1).withValues(alpha: 0.22),
            blurRadius: 22,
            spreadRadius: 2,
          ),
        ],
      ),
      child: child,
    );
  }
}

/// Scrolls the card body and fades its bottom edge while more content exists.
///
/// The fade is a scroll affordance: the pinned footer stays put, so without it
/// the last line would be cut off with no visual cue that the card scrolls.
class _ScrollableBody extends StatefulWidget {
  const _ScrollableBody({required this.child});

  final Widget child;

  @override
  State<_ScrollableBody> createState() => _ScrollableBodyState();
}

class _ScrollableBodyState extends State<_ScrollableBody> {
  final ScrollController _controller = ScrollController();
  bool _hasMore = false;

  @override
  void initState() {
    super.initState();
    _controller.addListener(_sync);
    WidgetsBinding.instance.addPostFrameCallback((_) => _sync());
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _sync() {
    if (!mounted || !_controller.hasClients) return;
    final position = _controller.position;
    final hasMore = position.maxScrollExtent > 0.5 &&
        position.pixels < position.maxScrollExtent - 0.5;
    if (hasMore != _hasMore) {
      setState(() => _hasMore = hasMore);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: <Widget>[
        NotificationListener<ScrollMetricsNotification>(
          onNotification: (_) {
            WidgetsBinding.instance.addPostFrameCallback((_) => _sync());
            return false;
          },
          child: SingleChildScrollView(
            controller: _controller,
            child: widget.child,
          ),
        ),
        Positioned(
          left: 0,
          right: 0,
          bottom: 0,
          child: IgnorePointer(
            child: AnimatedOpacity(
              opacity: _hasMore ? 1 : 0,
              duration: const Duration(milliseconds: 180),
              child: Container(
                height: 28,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: <Color>[
                      Colors.white.withValues(alpha: 0),
                      Colors.white,
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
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
    this.aspectRatio,
    this.borderRadius = 24,
    super.key,
  });

  final String? titleTop;
  final String? titleAccent;
  final String? subtitle;
  final bool showWordmark;

  /// Optional creative ratio. Defaults to the wordmark/tagline mock ratios.
  final double? aspectRatio;

  /// Corner radius. Set to zero when exporting the artwork as a full-bleed
  /// CMS asset; the consuming banner applies its own clip.
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.circular(borderRadius),
      child: AspectRatio(
        aspectRatio: aspectRatio ?? (showWordmark ? 1.85 : 1.9),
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
    return Semantics(
      label: 'BazarBee',
      excludeSemantics: true,
      child: Column(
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
      ),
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
    this.dense = false,
    super.key,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool dense;

  @override
  Widget build(BuildContext context) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Padding(
      padding: EdgeInsets.symmetric(vertical: dense ? 8 : 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Container(
            width: 44,
            height: 44,
            decoration: BoxDecoration(
              color: colors.surfaceInteractive,
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(icon, size: 21, color: colors.actionPrimary),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text(
                  title,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: colors.contentPrimary,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  subtitle,
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.35,
                    color: colors.contentSecondary,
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
