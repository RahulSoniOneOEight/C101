import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../domain/account_models.dart';
import '../domain/models.dart';
import '../domain/related_deals.dart';
import '../domain/related_deals_copy.dart';
import '../providers/account_providers.dart';
import '../providers/cart_actions.dart';
import '../providers/related_deals_providers.dart';
import '../theme/related_deals_tokens.dart';
import 'cart_feedback.dart';

/// Compact, collapsed-by-default related-deals merchandising for one cart line.
///
/// The header teases savings and a thumbnail stack; expanding reveals a
/// horizontal lane of 118 px deal cards with an outline add action. The block
/// stays out of the page's primary-action hierarchy: only checkout is filled.
class RelatedDealsBlock extends ConsumerStatefulWidget {
  const RelatedDealsBlock({required this.item, this.hindi = false, super.key});

  final CartLineItem item;
  final bool hindi;

  @override
  ConsumerState<RelatedDealsBlock> createState() => _RelatedDealsBlockState();
}

class _RelatedDealsBlockState extends ConsumerState<RelatedDealsBlock>
    with TickerProviderStateMixin {
  late final AnimationController _shine = AnimationController(
    vsync: this,
    duration: RelatedDealsTokens.shimmer,
  );
  late final AnimationController _pulse = AnimationController(
    vsync: this,
    duration: RelatedDealsTokens.pulse * RelatedDealsTokens.pulseCount,
  );
  late final AnimationController _idle = AnimationController(
    vsync: this,
    duration: const Duration(seconds: 4),
  );
  late final AnimationController _cards = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 900),
  );
  late final AnimationController _peek = AnimationController(
    vsync: this,
    duration: RelatedDealsTokens.peek,
  );
  final ScrollController _lane = ScrollController();

  Timer? _shimmerTimer;
  Timer? _peekTimer;
  Timer? _collapseTimer;
  Timer? _idleShimmerTimer;
  ScrollPosition? _scrollPosition;
  bool _initialized = false;
  bool _shimmerScheduled = false;
  bool _open = false;
  bool _showLane = false;

  String get _lineId => widget.item.offerId ?? widget.item.id;

  @override
  void dispose() {
    _shimmerTimer?.cancel();
    _peekTimer?.cancel();
    _collapseTimer?.cancel();
    _idleShimmerTimer?.cancel();
    _scrollPosition?.removeListener(_checkShimmerVisibility);
    _shine.dispose();
    _pulse.dispose();
    _idle.dispose();
    _cards.dispose();
    _peek.dispose();
    _lane.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final productId = widget.item.productId;
    if (productId == null || productId.isEmpty) {
      return const SizedBox.shrink();
    }
    final reduceMotion = MediaQuery.of(context).disableAnimations;
    final settings = ref.watch(settingsProvider);
    final hindi = widget.hindi ||
        settings.language == AppLanguage.hindi ||
        Localizations.localeOf(context).languageCode.toLowerCase() == 'hi';
    final copy = hindi ? RelatedDealsCopy.hi : RelatedDealsCopy.en;
    final dataState = ref.watch(
      relatedDealsProvider(
        RelatedDealsRequest(
          lineId: _lineId,
          productId: productId,
          offerId: widget.item.offerId,
          locale: hindi ? 'hi-IN' : 'en-IN',
        ),
      ),
    );

    if (dataState.isLoading) {
      return const _RelatedDealsSkeleton();
    }

    final data = dataState.value;
    if (data == null || data.deals.length < 2) {
      return const SizedBox.shrink();
    }

    final stored = ref.watch(relatedDealsOpenProvider)[_lineId];
    _open = stored ?? data.autoExpand;

    if (!_initialized) {
      _initialized = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (_open) {
          _startOpen(reduceMotion);
        } else {
          _startIdle(reduceMotion);
        }
        _watchShimmer(reduceMotion);
      });
    }

    final added = ref.watch(relatedDealsAddedProvider);
    final showLane = _open || _showLane;

    return ClipRRect(
      borderRadius: BorderRadius.circular(RelatedDealsTokens.blockRadius),
      child: Container(
        decoration: BoxDecoration(
          color: RelatedDealsTokens.blockBackground,
          border: Border.all(color: RelatedDealsTokens.border, width: 0.5),
          borderRadius: BorderRadius.circular(RelatedDealsTokens.blockRadius),
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: <Widget>[
            _header(data, reduceMotion, copy),
            AnimatedSize(
              duration: reduceMotion
                  ? RelatedDealsTokens.collapseFade
                  : (_open
                      ? RelatedDealsTokens.expand
                      : RelatedDealsTokens.collapseHeight),
              curve: RelatedDealsTokens.expandCurve,
              alignment: Alignment.topCenter,
              child: showLane
                  ? AnimatedOpacity(
                      opacity: _open ? 1 : 0,
                      duration: RelatedDealsTokens.collapseFade,
                      child: _laneView(data, added, reduceMotion, copy),
                    )
                  : const SizedBox(width: double.infinity, height: 0),
            ),
          ],
        ),
      ),
    );
  }

  Widget _header(
    RelatedDealsData data,
    bool reduceMotion,
    RelatedDealsCopy copy,
  ) {
    final thumbnails = data.deals.take(RelatedDealsTokens.thumbMax).toList();
    final subtitle = copy.deals(data.deals.length, _money(data.maxSaving));

    return Material(
      color: Colors.transparent,
      child: Semantics(
        button: true,
        expanded: _open,
        label: copy.title,
        child: InkWell(
          onTap: _toggle,
          child: SizedBox(
            height: RelatedDealsTokens.headerHeight,
            child: Stack(
              fit: StackFit.expand,
              children: <Widget>[
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: RelatedDealsTokens.lanePaddingX,
                  ),
                  child: Row(
                    children: <Widget>[
                      if (!reduceMotion)
                        AnimatedBuilder(
                          animation: Listenable.merge(<Listenable>[
                            _pulse,
                            _idle,
                          ]),
                          builder: (context, child) {
                            final one = _pulse.isAnimating
                                ? math.sin(math.pi * 2 * _pulse.value).abs()
                                : 0.0;
                            final idleT = _idle.value;
                            final idle = idleT < 0.7
                                ? 0.0
                                : math.sin(((idleT - 0.7) / 0.3) * math.pi);
                            final pulse = math.max(one, idle);
                            return Transform.rotate(
                              angle: 20 * math.pi / 180 * pulse,
                              child: Transform.scale(
                                scale: 1 + 0.35 * pulse,
                                child: child,
                              ),
                            );
                          },
                          child: const Icon(
                            Icons.auto_awesome,
                            size: 16,
                            color: RelatedDealsTokens.sparkle,
                          ),
                        )
                      else
                        const Icon(
                          Icons.auto_awesome,
                          size: 16,
                          color: RelatedDealsTokens.sparkle,
                        ),
                      const SizedBox(width: RelatedDealsTokens.cardGap),
                      Expanded(
                        child: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(
                              copy.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: RelatedDealsTokens.headerTitleSize,
                                fontWeight: RelatedDealsTokens.titleWeight,
                                height: 1.3,
                              ),
                            ),
                            AnimatedOpacity(
                              opacity: _open ? 0 : 1,
                              duration: RelatedDealsTokens.thumbFade,
                              child: Text(
                                subtitle,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                  color: RelatedDealsTokens.success,
                                  fontSize:
                                      RelatedDealsTokens.headerSubtitleSize,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      AnimatedOpacity(
                        opacity: _open ? 0 : 1,
                        duration: RelatedDealsTokens.thumbFade,
                        child: _ThumbStack(deals: thumbnails),
                      ),
                      const SizedBox(width: RelatedDealsTokens.cardGap),
                      AnimatedRotation(
                        turns: _open ? 0.5 : 0,
                        duration: RelatedDealsTokens.expand,
                        curve: RelatedDealsTokens.expandCurve,
                        child: const Icon(Icons.expand_more, size: 18),
                      ),
                    ],
                  ),
                ),
                if (!reduceMotion)
                  Positioned.fill(
                    child: IgnorePointer(
                      child: AnimatedBuilder(
                        animation: _shine,
                        builder: (context, _) {
                          if (!_shine.isAnimating) {
                            return const SizedBox.shrink();
                          }
                          return FractionalTranslation(
                            translation: Offset(-1 + 2 * _shine.value, 0),
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  colors: <Color>[
                                    Colors.transparent,
                                    RelatedDealsTokens.shimmerTint,
                                    Colors.transparent,
                                  ],
                                  stops: const <double>[0.35, 0.5, 0.65],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _laneView(
    RelatedDealsData data,
    Set<String> added,
    bool reduceMotion,
    RelatedDealsCopy copy,
  ) {
    final wide = MediaQuery.sizeOf(context).width > 600;
    final cardWidth =
        wide ? RelatedDealsTokens.cardWidthWide : RelatedDealsTokens.cardWidth;

    return AnimatedBuilder(
      animation: _peek,
      builder: (context, child) {
        final offset = reduceMotion
            ? 0.0
            : RelatedDealsTokens.peekOffset * math.sin(math.pi * _peek.value);
        return Transform.translate(
          offset: Offset(offset, 0),
          child: child,
        );
      },
      child: SizedBox(
        height: RelatedDealsTokens.laneHeight,
        child: ListView.separated(
          controller: _lane,
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.fromLTRB(
            RelatedDealsTokens.lanePaddingX,
            0,
            RelatedDealsTokens.lanePaddingX,
            RelatedDealsTokens.lanePaddingBottom,
          ),
          itemCount: data.deals.length,
          separatorBuilder: (_, __) => const SizedBox(
            width: RelatedDealsTokens.cardGap,
          ),
          itemBuilder: (context, index) {
            final deal = data.deals[index];
            final isAdded = added.contains('$_lineId:${deal.offerId}');
            return _AnimatedDealCard(
              index: index,
              controller: _cards,
              reduceMotion: reduceMotion,
              child: SizedBox(
                width: cardWidth,
                child: _DealCard(
                  deal: deal,
                  added: isAdded,
                  copy: copy,
                  onAdd: () => _add(deal),
                  onOpen: () => context.push('/product/${deal.productId}'),
                ),
              ),
            );
          },
        ),
      ),
    );
  }

  void _toggle() {
    final reduceMotion = MediaQuery.of(context).disableAnimations;
    if (_open) {
      ref.read(relatedDealsOpenProvider.notifier).setOpen(_lineId, false);
      setState(() {
        _open = false;
        _showLane = true;
      });
      _collapseTimer?.cancel();
      _collapseTimer = Timer(RelatedDealsTokens.collapseFade, () {
        if (!mounted) return;
        setState(() => _showLane = false);
      });
      _peek.stop();
      _peekTimer?.cancel();
      _startIdle(reduceMotion);
    } else {
      _collapseTimer?.cancel();
      _stopIdle();
      ref.read(relatedDealsOpenProvider.notifier).setOpen(_lineId, true);
      setState(() {
        _open = true;
        _showLane = true;
      });
      _startOpen(reduceMotion);
    }
  }

  void _startIdle(bool reduceMotion) {
    if (reduceMotion || _open) return;
    if (!_idle.isAnimating) _idle.repeat();
    _idleShimmerTimer?.cancel();
    _idleShimmerTimer = Timer.periodic(const Duration(seconds: 7), (_) {
      if (!mounted || _open) return;
      _shine.forward(from: 0);
    });
  }

  void _stopIdle() {
    _idle.stop();
    _idle.value = 0;
    _idleShimmerTimer?.cancel();
    _idleShimmerTimer = null;
  }

  void _startOpen(bool reduceMotion) {
    if (reduceMotion) return;
    _cards.forward(from: 0);
    _peekTimer?.cancel();
    _peekTimer = Timer(RelatedDealsTokens.peekDelay, () {
      if (!mounted || !_open) return;
      if (_lane.hasClients && _lane.offset <= 0.5) {
        _peek.forward(from: 0);
      }
    });
  }

  void _watchShimmer(bool reduceMotion) {
    if (reduceMotion || _open || _shimmerScheduled) return;
    final scrollable = Scrollable.maybeOf(context);
    _scrollPosition = scrollable?.position;
    if (_scrollPosition == null) {
      _scheduleShimmerFire();
      return;
    }
    _scrollPosition!.addListener(_checkShimmerVisibility);
    _checkShimmerVisibility();
  }

  void _checkShimmerVisibility() {
    if (!mounted || _open || _shimmerScheduled) return;
    final box = context.findRenderObject() as RenderBox?;
    if (box == null || !box.hasSize) return;
    final top = box.localToGlobal(Offset.zero).dy;
    final height = box.size.height;
    final scrollBox = _scrollPosition?.context.notificationContext
        ?.findRenderObject() as RenderBox?;
    final viewportTop = scrollBox?.localToGlobal(Offset.zero).dy ?? 0.0;
    final viewportHeight =
        scrollBox?.size.height ?? MediaQuery.sizeOf(context).height;
    final viewportBottom = viewportTop + viewportHeight;
    final visible =
        math.min(top + height, viewportBottom) - math.max(top, viewportTop);
    if (visible < height * 0.5) return;
    _scrollPosition?.removeListener(_checkShimmerVisibility);
    _scheduleShimmerFire();
  }

  void _scheduleShimmerFire() {
    _shimmerScheduled = true;
    _shimmerTimer = Timer(RelatedDealsTokens.shimmerDelay, () {
      if (!mounted || _open) return;
      if (!ref.read(relatedDealsShimmerProvider.notifier).claim()) return;
      _shine.forward(from: 0);
      _pulse.forward(from: 0);
    });
  }

  Future<void> _add(RelatedDeal deal) async {
    final ok = await addToCartSafely(
      ref,
      offerId: deal.offerId,
      variantId: deal.variantId,
      unitPrice: Money(amount: deal.price * 100, currencyCode: 'INR'),
    );
    if (!mounted) return;
    if (!ok) {
      final hindi = widget.hindi ||
          ref.read(settingsProvider).language == AppLanguage.hindi ||
          Localizations.localeOf(context).languageCode.toLowerCase() == 'hi';
      showCartErrorToast(
        context,
        (hindi ? RelatedDealsCopy.hi : RelatedDealsCopy.en).addError,
      );
      return;
    }
    ref
        .read(relatedDealsAddedProvider.notifier)
        .add('$_lineId:${deal.offerId}');
  }

  String _money(int rupees) =>
      Money(amount: rupees * 100, currencyCode: 'INR').formatted;
}

class _ThumbStack extends StatelessWidget {
  const _ThumbStack({required this.deals});

  final List<RelatedDeal> deals;

  @override
  Widget build(BuildContext context) {
    if (deals.isEmpty) return const SizedBox.shrink();
    final step = RelatedDealsTokens.thumbSize - RelatedDealsTokens.thumbOverlap;
    final width = RelatedDealsTokens.thumbSize + step * (deals.length - 1);
    return SizedBox(
      width: width,
      height: RelatedDealsTokens.thumbSize,
      child: Stack(
        children: <Widget>[
          for (var index = 0; index < deals.length; index++)
            Positioned(
              left: index * step,
              child: Container(
                width: RelatedDealsTokens.thumbSize,
                height: RelatedDealsTokens.thumbSize,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: RelatedDealsTokens.white,
                  border: Border.all(
                    color: RelatedDealsTokens.white,
                    width: 1.5,
                  ),
                ),
                child: ClipOval(
                  child: deals[index].imageUrl == null
                      ? const Icon(
                          Icons.image_outlined,
                          size: 14,
                          color: RelatedDealsTokens.muted,
                        )
                      : Image.network(
                          deals[index].imageUrl!,
                          fit: BoxFit.contain,
                          excludeFromSemantics: true,
                          errorBuilder: (_, __, ___) => const Icon(
                            Icons.image_outlined,
                            size: 14,
                            color: RelatedDealsTokens.muted,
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

class _DealCard extends StatelessWidget {
  const _DealCard({
    required this.deal,
    required this.added,
    required this.copy,
    required this.onAdd,
    required this.onOpen,
  });

  final RelatedDeal deal;
  final bool added;
  final RelatedDealsCopy copy;
  final VoidCallback onAdd;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final labelStyle = Theme.of(context).textTheme.labelSmall?.copyWith(
          fontSize: RelatedDealsTokens.addSize,
          fontWeight: RelatedDealsTokens.titleWeight,
        );
    return Material(
      color: RelatedDealsTokens.white,
      borderRadius: BorderRadius.circular(RelatedDealsTokens.cardRadius),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onOpen,
        child: Container(
          padding: const EdgeInsets.all(RelatedDealsTokens.cardPadding),
          decoration: BoxDecoration(
            border: Border.all(
              color: RelatedDealsTokens.border,
              width: 0.5,
            ),
            borderRadius: BorderRadius.circular(RelatedDealsTokens.cardRadius),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              _media(),
              const SizedBox(height: 5),
              Text(
                deal.relationLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: RelatedDealsTokens.indigo,
                  fontSize: RelatedDealsTokens.relationSize,
                ),
              ),
              const SizedBox(height: 2),
              SizedBox(
                height: RelatedDealsTokens.cardTitleSize *
                    RelatedDealsTokens.cardTitleLineHeight *
                    2,
                child: Text(
                  deal.title,
                  maxLines: RelatedDealsTokens.cardTitleLines,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    fontSize: RelatedDealsTokens.cardTitleSize,
                    height: RelatedDealsTokens.cardTitleLineHeight,
                  ),
                ),
              ),
              const SizedBox(height: 3),
              Row(
                children: <Widget>[
                  Text(
                    _money(deal.price),
                    style: const TextStyle(
                      fontSize: RelatedDealsTokens.priceSize,
                      fontWeight: RelatedDealsTokens.priceWeight,
                    ),
                  ),
                  if (deal.mrp > deal.price) ...<Widget>[
                    const SizedBox(width: 3),
                    Expanded(
                      child: Text(
                        _money(deal.mrp),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: RelatedDealsTokens.muted,
                          fontSize: RelatedDealsTokens.mrpSize,
                          decoration: TextDecoration.lineThrough,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
              SizedBox(
                height: RelatedDealsTokens.saveSize * 1.3 + 2,
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    deal.saving > 0 ? copy.save(_money(deal.saving)) : '',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: RelatedDealsTokens.success,
                      fontSize: RelatedDealsTokens.saveSize,
                    ),
                  ),
                ),
              ),
              SizedBox(
                height: RelatedDealsTokens.addHeight,
                child: OutlinedButton(
                  onPressed: deal.inStock && !added ? onAdd : null,
                  style: OutlinedButton.styleFrom(
                    padding: EdgeInsets.zero,
                    minimumSize: const Size.fromHeight(
                      RelatedDealsTokens.addHeight,
                    ),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    visualDensity: VisualDensity.compact,
                    side: BorderSide(
                      color: added
                          ? RelatedDealsTokens.success
                          : RelatedDealsTokens.indigo,
                    ),
                    backgroundColor: added ? RelatedDealsTokens.success : null,
                    foregroundColor: added
                        ? RelatedDealsTokens.white
                        : RelatedDealsTokens.indigo,
                    disabledForegroundColor: added
                        ? RelatedDealsTokens.white
                        : RelatedDealsTokens.muted,
                    disabledBackgroundColor:
                        added ? RelatedDealsTokens.success : null,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(
                        RelatedDealsTokens.addRadius,
                      ),
                    ),
                    textStyle: labelStyle,
                  ),
                  child: Text(added ? copy.added : copy.add),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _media() {
    return ClipRRect(
      borderRadius: BorderRadius.circular(
        RelatedDealsTokens.cardImageRadius,
      ),
      child: SizedBox(
        height: RelatedDealsTokens.cardImageHeight,
        child: Stack(
          fit: StackFit.expand,
          children: <Widget>[
            const ColoredBox(color: RelatedDealsTokens.mediaBackground),
            if (deal.imageUrl != null)
              Padding(
                padding: const EdgeInsets.all(4),
                child: Image.network(
                  deal.imageUrl!,
                  fit: BoxFit.contain,
                  excludeFromSemantics: true,
                  errorBuilder: (_, __, ___) => const Icon(
                    Icons.image_not_supported_outlined,
                    color: RelatedDealsTokens.muted,
                  ),
                ),
              ),
            if (deal.discountPct > 0)
              Positioned(
                top: 4,
                left: 4,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 5),
                  decoration: BoxDecoration(
                    color: RelatedDealsTokens.tagBackground,
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: Text(
                    copy.discount(deal.discountPct),
                    style: const TextStyle(
                      color: RelatedDealsTokens.tagText,
                      fontSize: RelatedDealsTokens.tagSize,
                      height: 1.6,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }

  String _money(int rupees) =>
      Money(amount: rupees * 100, currencyCode: 'INR').formatted;
}

class _AnimatedDealCard extends StatelessWidget {
  const _AnimatedDealCard({
    required this.index,
    required this.controller,
    required this.reduceMotion,
    required this.child,
  });

  final int index;
  final AnimationController controller;
  final bool reduceMotion;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (reduceMotion) return child;
    final start = ((200 + 60 * index) / 900).clamp(0.0, 1.0);
    final end = ((200 + 60 * index + 350) / 900).clamp(0.0, 1.0);
    final animation = CurvedAnimation(
      parent: controller,
      curve: Interval(start, end, curve: RelatedDealsTokens.expandCurve),
    );
    return AnimatedBuilder(
      animation: animation,
      builder: (context, child) {
        final value = animation.value;
        return Opacity(
          opacity: value,
          child: Transform.translate(
            offset: Offset(20 * (1 - value), 0),
            child: child,
          ),
        );
      },
      child: child,
    );
  }
}

class _RelatedDealsSkeleton extends StatelessWidget {
  const _RelatedDealsSkeleton();

  @override
  Widget build(BuildContext context) {
    return Container(
      height: RelatedDealsTokens.headerHeight,
      decoration: BoxDecoration(
        color: RelatedDealsTokens.blockBackground,
        border: Border.all(color: RelatedDealsTokens.border, width: 0.5),
        borderRadius: BorderRadius.circular(RelatedDealsTokens.blockRadius),
      ),
      padding: const EdgeInsets.symmetric(
        horizontal: RelatedDealsTokens.lanePaddingX,
      ),
      child: Row(
        children: <Widget>[
          _dot(22),
          const SizedBox(width: RelatedDealsTokens.cardGap),
          Container(
            width: 120,
            height: 12,
            decoration: BoxDecoration(
              color: RelatedDealsTokens.skeleton,
              borderRadius: BorderRadius.circular(6),
            ),
          ),
          const Spacer(),
          _dot(RelatedDealsTokens.thumbSize),
          const SizedBox(width: 4),
          _dot(RelatedDealsTokens.thumbSize),
          const SizedBox(width: 4),
          _dot(RelatedDealsTokens.thumbSize),
        ],
      ),
    );
  }

  Widget _dot(double size) => Container(
        width: size,
        height: size,
        decoration: const BoxDecoration(
          color: RelatedDealsTokens.skeleton,
          shape: BoxShape.circle,
        ),
      );
}
