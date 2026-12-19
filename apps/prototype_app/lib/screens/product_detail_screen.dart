import 'package:agency_flutter_ui/agency_flutter_ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:video_player/video_player.dart';

import '../domain/models.dart';
import '../domain/conversation_models.dart';
import '../widgets/cart_feedback.dart';
import '../widgets/cart_product_card.dart';
import '../widgets/bought_together_section.dart';
import '../widgets/fulfilment_promise_card.dart';
import '../providers/account_providers.dart';
import '../providers/cart_actions.dart';
import '../providers/catalog_providers.dart';
import '../providers/conversation_dock_provider.dart';
import '../providers/storefront_ux_providers.dart';
import '../widgets/conversation_bell.dart';
import '../widgets/pickup_availability_line.dart';
import '../widgets/status_views.dart';

/// Product detail with an add-to-cart action against the default variant.
class ProductDetailScreen extends ConsumerWidget {
  const ProductDetailScreen({super.key, required this.productId});

  final String productId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final product = ref.watch(productProvider(productId));
    ref.listen(productProvider(productId), (previous, next) {
      final value = next.value;
      if (value != null) {
        ref.read(recentlyViewedProvider.notifier).add(value.id);
      }
    });
    // A direct PDP load can already have the product resolved before this
    // screen subscribes. Record it once after the first frame so the in-chat
    // Recently viewed swimlane is populated in that path too.
    if (product.value != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        final value = ref.read(productProvider(productId)).value;
        if (value != null) {
          ref.read(recentlyViewedProvider.notifier).add(value.id);
        }
      });
    }
    return Scaffold(
      appBar: AppBar(
        actions: <Widget>[
          const ConversationBellButton(
              audience: ConversationAudience.household),
          Consumer(builder: (context, ref, _) {
            final saved = ref.watch(wishlistProvider).contains(productId);
            return IconButton(
              tooltip: saved ? 'Remove from wishlist' : 'Save to wishlist',
              onPressed: () =>
                  ref.read(wishlistProvider.notifier).toggle(productId),
              icon: Icon(saved ? Icons.favorite : Icons.favorite_border,
                  color: saved
                      ? Theme.of(context).extension<AgencyColors>()?.promotion
                      : null),
            );
          }),
        ],
      ),
      body: product.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorView(
          error: error,
          onRetry: () => ref.invalidate(productProvider(productId)),
        ),
        data: (p) => _ProductDetail(product: p),
      ),
    );
  }
}

class _ProductDetail extends ConsumerStatefulWidget {
  const _ProductDetail({required this.product});

  final Product product;

  @override
  ConsumerState<_ProductDetail> createState() => _ProductDetailState();
}

class _ProductDetailState extends ConsumerState<_ProductDetail> {
  /// Selected seller offer id. Defaults to the best-price offer.
  String? _selectedSellerId;

  /// Selected SKU of a grouped product. Defaults to the product's first
  /// sellable variant.
  String? _selectedVariantId;

  /// Selected gallery item (image index, or the trailing video tile).
  int _mediaIndex = 0;

  /// Sticky buy bar appears once the buy box scrolls away.
  final ScrollController _scroll = ScrollController();
  bool _showSticky = false;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      final show = _scroll.offset > 420;
      if (show != _showSticky) setState(() => _showSticky = show);
    });
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Product get product => widget.product;

  @override
  Widget build(BuildContext context) {
    final related = ref.watch(productsProvider).value ?? const <Product>[];
    final relatedProducts =
        related.where((p) => p.id != product.id).take(6).toList();

    // A product can be offered by multiple sellers; the best-price offer is the
    // default selection.
    final sellers = ref.watch(productSellersProvider(product.id));
    if (sellers.isNotEmpty) {
      final ids = sellers.map((s) => s.id).toSet();
      if (_selectedSellerId == null || !ids.contains(_selectedSellerId)) {
        _selectedSellerId = sellers
            .firstWhere((s) => s.isBestPrice, orElse: () => sellers.first)
            .id;
      }
    }
    ProductSeller? selected;
    for (final s in sellers) {
      if (s.id == _selectedSellerId) selected = s;
    }

    // A grouped product owns several SKUs. The selected variant drives price,
    // offer and add-to-cart identity so no SKU inherits another SKU's price.
    final variants = product.variants;
    final selectedVariant = variants.isEmpty
        ? null
        : variants.firstWhere(
            (v) => v.id == _selectedVariantId,
            orElse: () => product.defaultVariant ?? variants.first,
          );
    final effectivePrice =
        selectedVariant?.price ?? selected?.price ?? product.price;
    // Add/Buy follow the price the page actually shows. A detail payload may
    // price the offer through the selected seller while the product-level price
    // is absent; that used to grey out the buy buttons on a purchasable SKU.
    final canAdd = effectivePrice != null;
    final effectiveOfferId =
        selectedVariant?.offerId ?? selected?.id ?? product.offerId ?? '';
    final effectiveVariantId =
        selectedVariant?.id ?? product.variantId ?? product.id;

    // Pickup availability is keyed on the SKU the page is showing. It is a
    // public, best-effort check: no pincode known means no request, and the
    // line renders nothing unless a point actually covers the buyer.
    final pickupSku = selectedVariant?.sku?.trim() ?? '';
    final buyerPincode = ref.watch(buyerPincodeProvider);

    return Stack(
      children: <Widget>[
        ListView(
          controller: _scroll,
          padding: const EdgeInsets.all(AgencySpacing.md),
          children: <Widget>[
            _gallery(context, selectedVariant),
            const SizedBox(height: AgencySpacing.md),
            _identity(context, selectedVariant),
            const SizedBox(height: AgencySpacing.sm),
            _priceRow(context, selectedVariant, selected),
            _availability(context, selectedVariant),
            if (product.fulfilment.allowsPickup &&
                pickupSku.isNotEmpty &&
                buyerPincode != null)
              PickupAvailabilityLine(
                sku: pickupSku,
                pincode: buyerPincode,
                sellerId: selected?.id,
              ),
            const SizedBox(height: AgencySpacing.md),
            if (variants.isNotEmpty) ...<Widget>[
              _variantSection(context, variants, selectedVariant),
              const SizedBox(height: AgencySpacing.md),
            ],
            _actions(context, ref, canAdd, selected,
                variant: selectedVariant,
                offerId: effectiveOfferId,
                variantId: effectiveVariantId,
                unitPrice: effectivePrice,
                priceAvailable: effectivePrice != null),
            const SizedBox(height: AgencySpacing.md),
            FulfilmentPromiseCard(
              fulfilment: product.fulfilment,
              sku: pickupSku.isNotEmpty ? pickupSku : null,
              sellerId: selected?.id,
            ),
            const SizedBox(height: AgencySpacing.lg),
            _keySpecs(context, selectedVariant),
            const SizedBox(height: AgencySpacing.lg),
            _description(context),
            const SizedBox(height: AgencySpacing.lg),
            _fullSpecs(context, selectedVariant),
            const SizedBox(height: AgencySpacing.lg),
            // A grouped product's seller is shown per SKU above; repeating the
            // list would print the same seller once per variant as if they
            // competed.
            if (sellers.isNotEmpty && variants.isEmpty) ...<Widget>[
              _sellerSection(context, sellers, selected),
              const SizedBox(height: AgencySpacing.lg),
            ],
            BoughtTogetherSection(current: product, sku: selectedVariant?.sku),
            if (relatedProducts.isNotEmpty) ...<Widget>[
              const SizedBox(height: AgencySpacing.lg),
              _related(context, relatedProducts),
            ],
            const SizedBox(height: 96),
          ],
        ),
        if (_showSticky)
          Positioned(
            left: 0,
            right: 0,
            bottom: 0,
            child: _stickyBar(context, ref, canAdd, selected,
                variant: selectedVariant,
                offerId: effectiveOfferId,
                variantId: effectiveVariantId,
                unitPrice: effectivePrice,
                priceAvailable: effectivePrice != null),
          ),
      ],
    );
  }

  /// Brand -> name -> catalogue detail -> SKU/variant (U-017 §2).
  Widget _identity(BuildContext context, ProductVariant? selectedVariant) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final detail = product.description?.trim() ?? '';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (product.brand != null)
          Text(product.brand!,
              style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: colors.contentSecondary)),
        const SizedBox(height: 2),
        Text(product.title,
            style: TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        if (detail.isNotEmpty) ...<Widget>[
          const SizedBox(height: 2),
          Text(
            detail,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 12, color: colors.contentSecondary),
          ),
        ],
        if (selectedVariant?.sku != null) ...<Widget>[
          const SizedBox(height: 4),
          Text(
            'SKU ${selectedVariant!.sku}'
            '${selectedVariant.label.isNotEmpty ? ' · ${selectedVariant.label}' : ''}',
            style: TextStyle(fontSize: 11, color: colors.contentSecondary),
          ),
        ],
      ],
    );
  }

  /// Stock and delivery, from the selected SKU. Never a blanket "in stock":
  /// when the payload carries no availability the line says so instead of
  /// promising a product the buyer may not get.
  Widget _availability(BuildContext context, ProductVariant? selectedVariant) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final bool? inStock = selectedVariant?.inStock;
    final note = product.deliveryNote?.trim();
    final String label;
    final Color dot;
    if (inStock == true) {
      label = 'In stock';
      dot = colors.trust;
    } else if (inStock == false) {
      label = 'Out of stock';
      dot = Theme.of(context).colorScheme.error;
    } else {
      label = 'Availability confirmed at checkout';
      dot = colors.contentSecondary;
    }
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        children: <Widget>[
          Container(
            width: 7,
            height: 7,
            decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
          ),
          const SizedBox(width: 6),
          Expanded(
            child: Text(
              note != null && note.isNotEmpty ? '$label · $note' : label,
              style: TextStyle(fontSize: 12, color: colors.contentSecondary),
            ),
          ),
        ],
      ),
    );
  }

  Widget _keySpecs(BuildContext context, ProductVariant? selectedVariant) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final rows = <(String, String)>[
      if (product.brand != null) ('Brand', product.brand!),
      if (product.categoryLabel != null) ('Category', product.categoryLabel!),
      if (selectedVariant?.sku != null) ('SKU', selectedVariant!.sku!),
      if (selectedVariant?.sellerName != null)
        ('Seller', selectedVariant!.sellerName!),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Key specifications',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.sm),
        for (final row in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              children: <Widget>[
                SizedBox(
                  width: 110,
                  child: Text(row.$1,
                      style: TextStyle(
                          fontSize: 12, color: colors.contentSecondary)),
                ),
                Expanded(
                  child: Text(row.$2,
                      style: TextStyle(
                          fontSize: 12, color: colors.contentPrimary)),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _description(BuildContext context) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final copy = product.description?.trim() ?? '';
    if (copy.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Description',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.sm),
        Text(
          copy,
          style: TextStyle(
              fontSize: 12, height: 1.5, color: colors.contentSecondary),
        ),
      ],
    );
  }

  Widget _fullSpecs(BuildContext context, ProductVariant? selectedVariant) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final rows = <(String, String)>[
      if (product.brand != null) ('Brand', product.brand!),
      if (product.categoryLabel != null) ('Category', product.categoryLabel!),
      if (selectedVariant?.sku != null) ('SKU', selectedVariant!.sku!),
      if (selectedVariant?.sellerName != null)
        ('Seller', selectedVariant!.sellerName!),
    ];
    if (rows.isEmpty) return const SizedBox.shrink();
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Full specifications',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.sm),
        for (final row in rows)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: 3),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SizedBox(
                  width: 130,
                  child: Text(row.$1,
                      style: TextStyle(
                          fontSize: 12, color: colors.contentSecondary)),
                ),
                Expanded(
                  child: Text(row.$2,
                      style: TextStyle(
                          fontSize: 12, color: colors.contentPrimary)),
                ),
              ],
            ),
          ),
      ],
    );
  }

  /// Per-SKU gallery: up to 3 images + one short video. Falls back to the product
  /// thumbnail for legacy rows without variant media.
  Widget _gallery(BuildContext context, ProductVariant? selectedVariant) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final variantImages = selectedVariant?.images ?? const <String>[];
    final images = variantImages.isNotEmpty
        ? variantImages
        : (product.thumbnail?.trim().isNotEmpty == true
            ? <String>[product.thumbnail!.trim()]
            : const <String>[]);
    final videoUrl = selectedVariant?.videoUrl?.trim() ?? '';
    final hasVideo = videoUrl.isNotEmpty;
    final total = images.length + (hasVideo ? 1 : 0);
    if (total == 0) {
      return AspectRatio(
        aspectRatio: 4 / 3,
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: colors.surfacePage,
            borderRadius: BorderRadius.circular(AgencyRadius.lg),
          ),
          child: Center(
            child: Icon(Icons.image_outlined,
                size: 56, color: colors.contentSecondary),
          ),
        ),
      );
    }
    final activeIndex = _mediaIndex >= 0 && _mediaIndex < total ? _mediaIndex : 0;
    final showingVideo = hasVideo && activeIndex == images.length;
    final posterUrl = (selectedVariant?.videoPosterUrl?.trim().isNotEmpty == true)
        ? selectedVariant!.videoPosterUrl!.trim()
        : (images.isNotEmpty
            ? images.first
            : (product.thumbnail?.trim() ?? ''));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: <Widget>[
        AspectRatio(
          aspectRatio: 4 / 3,
          child: ClipRRect(
            borderRadius: BorderRadius.circular(AgencyRadius.lg),
            child: ColoredBox(
              color: showingVideo ? Colors.black : colors.surfacePage,
              child: showingVideo
                  ? _SkuVideoPlayer(
                      key: ValueKey<String>('video-$videoUrl'),
                      url: videoUrl,
                      posterUrl: posterUrl,
                      title: product.title,
                    )
                  : Semantics(
                      image: true,
                      label: '${product.title} image ${activeIndex + 1}',
                      child: Image.network(
                        images[activeIndex],
                        fit: BoxFit.contain,
                        errorBuilder: (_, __, ___) => Center(
                          child: Icon(Icons.image_outlined,
                              size: 56, color: colors.contentSecondary),
                        ),
                      ),
                    ),
            ),
          ),
        ),
        if (total > 1)
          Padding(
            padding: const EdgeInsets.only(top: AgencySpacing.sm),
            child: SizedBox(
              height: 64,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: total,
                separatorBuilder: (_, __) => const SizedBox(width: 8),
                itemBuilder: (context, index) {
                  final isVideoTile = hasVideo && index == images.length;
                  final active = index == activeIndex;
                  final thumbUrl = isVideoTile
                      ? posterUrl
                      : images[index];
                  return Semantics(
                    button: true,
                    selected: active,
                    label: isVideoTile
                        ? 'Play ${product.title} video'
                        : 'Show ${product.title} image ${index + 1}',
                    child: GestureDetector(
                      onTap: () => setState(() => _mediaIndex = index),
                      child: Container(
                        width: 64,
                        decoration: BoxDecoration(
                          color: colors.surfacePage,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: active
                                ? colors.contentPrimary
                                : colors.contentSecondary.withValues(alpha: 0.35),
                            width: active ? 2 : 1,
                          ),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: Stack(
                          fit: StackFit.expand,
                          children: <Widget>[
                            if (thumbUrl.isNotEmpty)
                              Image.network(
                                thumbUrl,
                                fit: BoxFit.contain,
                                errorBuilder: (_, __, ___) =>
                                    const SizedBox.shrink(),
                              ),
                            if (isVideoTile)
                              Center(
                                child: Icon(
                                  Icons.play_circle_fill,
                                  size: 28,
                                  color: Colors.white.withValues(alpha: 0.92),
                                  shadows: const <Shadow>[
                                    Shadow(color: Colors.black54, blurRadius: 6),
                                  ],
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  );
                },
              ),
            ),
          ),
      ],
    );
  }


  Future<void> _addToCart(
    BuildContext context,
    WidgetRef ref, {
    required bool buy,
    required String offerId,
    required String variantId,
    required Money? unitPrice,
  }) async {
    final added = await addToCartSafely(
      ref,
      offerId: offerId,
      variantId: variantId,
      unitPrice: unitPrice,
    );
    if (!context.mounted) return;
    if (buy) {
      if (added) {
        context.push('/checkout');
      } else {
        showCartErrorToast(
          context,
          'Could not start checkout. Please retry.',
        );
      }
      return;
    }
    added ? showCartAddedToast(context) : showCartErrorToast(context);
  }

  /// Sticky buy bar: price + Add + Buy only. Discuss never enters this bar.
  Widget _stickyBar(
    BuildContext context,
    WidgetRef ref,
    bool canAdd,
    ProductSeller? seller, {
    required ProductVariant? variant,
    required String offerId,
    required String variantId,
    required Money? unitPrice,
    required bool priceAvailable,
  }) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Material(
      key: const Key('pdp-sticky-bar'),
      elevation: 18,
      color: colors.surfaceRaised,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(
              AgencySpacing.md, AgencySpacing.sm, AgencySpacing.md, AgencySpacing.sm),
          child: Row(
            children: <Widget>[
              Text(unitPrice?.formatted ?? 'Price on request',
                  style: TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: colors.contentPrimary)),
              const Spacer(),
              SizedBox(
                height: 40,
                child: OutlinedButton(
                  onPressed: priceAvailable && canAdd
                      ? () => _addToCart(
                            context,
                            ref,
                            buy: false,
                            offerId: offerId,
                            variantId: variantId,
                            unitPrice: unitPrice,
                          )
                      : null,
                  style: OutlinedButton.styleFrom(
                    side: BorderSide(color: colors.borderDefault),
                    foregroundColor: colors.actionPrimary,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                  ),
                  child: const Text('Add'),
                ),
              ),
              const SizedBox(width: AgencySpacing.sm),
              SizedBox(
                height: 40,
                child: FilledButton(
                  onPressed: priceAvailable && canAdd
                      ? () => _addToCart(
                            context,
                            ref,
                            buy: true,
                            offerId: offerId,
                            variantId: variantId,
                            unitPrice: unitPrice,
                          )
                      : null,
                  style: FilledButton.styleFrom(
                    backgroundColor: colors.actionPrimary,
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                  ),
                  child: const Text('Buy'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _priceRow(
      BuildContext context, ProductVariant? variant, ProductSeller? seller) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    final price = variant?.price ?? seller?.price ?? product.price;
    final mrp = variant?.mrp ?? seller?.mrp ?? product.mrp;
    final int? discount;
    if (price != null && mrp != null && mrp.amount > price.amount) {
      discount = (((mrp.amount - price.amount) / mrp.amount) * 100).round();
    } else {
      discount = seller?.discountPercent ?? product.discountPercent;
    }
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: <Widget>[
        Text(price?.formatted ?? 'Price on request',
            style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.w700,
                color: colors.contentPrimary)),
        if (mrp != null) ...<Widget>[
          const SizedBox(width: AgencySpacing.sm),
          Text(mrp.formatted,
              style: TextStyle(
                  fontSize: 13,
                  color: colors.contentSecondary,
                  decoration: TextDecoration.lineThrough)),
        ],
        if (discount != null) ...<Widget>[
          const SizedBox(width: AgencySpacing.sm),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
            decoration: BoxDecoration(
              color: colors.promotion,
              borderRadius: BorderRadius.circular(999),
            ),
            child: Text('$discount% off',
                style: TextStyle(
                    fontSize: 11,
                    color: colors.promotionInverse,
                    fontWeight: FontWeight.w600)),
          ),
        ],
      ],
    );
  }

  Widget _actions(
    BuildContext context,
    WidgetRef ref,
    bool canAdd,
    ProductSeller? seller, {
    required ProductVariant? variant,
    required String offerId,
    required String variantId,
    required Money? unitPrice,
    required bool priceAvailable,
  }) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Column(
      children: <Widget>[
        Row(
          children: <Widget>[
            Expanded(
              child: OutlinedButton.icon(
                onPressed: priceAvailable && canAdd
                    ? () => _addToCart(context, ref,
                          buy: false,
                          offerId: offerId,
                          variantId: variantId,
                          unitPrice: unitPrice)
                    : null,
                icon: const Icon(Icons.add_shopping_cart, size: 18),
                label: const Text('Add to Cart'),
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size.fromHeight(48),
                  side: BorderSide(color: colors.borderDefault),
                  foregroundColor: colors.actionPrimary,
                ),
              ),
            ),
            const SizedBox(width: AgencySpacing.sm),
            Expanded(
              child: FilledButton(
                onPressed: priceAvailable && canAdd
                    ? () => _addToCart(context, ref,
                          buy: true,
                          offerId: offerId,
                          variantId: variantId,
                          unitPrice: unitPrice)
                    : null,
                style: FilledButton.styleFrom(
                  backgroundColor: colors.actionPrimary,
                  minimumSize: const Size.fromHeight(48),
                ),
                child: const Text('Buy Now'),
              ),
            ),
          ],
        ),
        // Discuss is a secondary action under the buy controls — deliberately
        // not a third full-width button and never in the sticky bar (U-017 R2).
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            key: const Key('pdp-discuss'),
            onPressed: () =>
                ref.read(conversationDockProvider.notifier).discuss(
                      ConversationAudience.household,
                      ConversationProductCapture.fromProduct(
                        product,
                        variant: variant,
                        sellerName: seller?.name,
                        unitPrice: unitPrice,
                        variantId: variantId,
                        offerId: offerId,
                      ),
                    ),
            icon: const Icon(Icons.forum_outlined, size: 16),
            label: const Text('Discuss this product'),
            style: TextButton.styleFrom(
              foregroundColor: colors.actionPrimary,
              padding: const EdgeInsets.symmetric(horizontal: 4),
              minimumSize: const Size(0, 32),
              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
              textStyle: const TextStyle(fontSize: 12),
            ),
          ),
        ),
      ],
    );
  }


  /// Every SKU of a grouped product, each with its own price and SKU code.
  Widget _variantSection(BuildContext context, List<ProductVariant> variants,
      ProductVariant? selected) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Variants (${variants.length})',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.xs),
        Wrap(
          spacing: AgencySpacing.xs,
          runSpacing: AgencySpacing.xs,
          children: <Widget>[
            for (final variant in variants)
              ChoiceChip(
                // The SKU is printed on the chip, not only in a tooltip: on a
                // phone there is no hover, and the SKU is how a buyer identifies
                // one of the 500 source items inside a grouped card.
                label: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      variant.price == null
                          ? variant.label
                          : '${variant.label} · ${variant.price!.formatted}',
                      style: const TextStyle(fontSize: 12),
                    ),
                    if (variant.sku != null)
                      Text(
                        variant.sku!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 9, color: colors.contentSecondary),
                      ),
                  ],
                ),
                selected: variant.id == selected?.id,
                onSelected: (_) => setState(() {
                  _selectedVariantId = variant.id;
                  _mediaIndex = 0;
                }),
              ),
          ],
        ),
        if (selected?.sku != null) ...<Widget>[
          const SizedBox(height: AgencySpacing.xs),
          Text(
              'Selected SKU: ${selected!.sku}'
              '${selected.sellerName == null ? '' : ' · ${selected.sellerName}'}',
              style: TextStyle(fontSize: 11, color: colors.contentSecondary)),
        ],
      ],
    );
  }

  Widget _sellerSection(BuildContext context, List<ProductSeller> sellers,
      ProductSeller? selected) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Sold by (${sellers.length} sellers)',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.sm),
        for (final s in sellers)
          _sellerRow(context, colors, s, s.id == selected?.id),
      ],
    );
  }

  Widget _sellerRow(BuildContext context, AgencyColors colors,
      ProductSeller seller, bool isSelected) {
    return InkWell(
      onTap: () => setState(() => _selectedSellerId = seller.id),
      borderRadius: BorderRadius.circular(AgencyRadius.lg),
      child: Container(
        margin: const EdgeInsets.only(bottom: AgencySpacing.sm),
        padding: const EdgeInsets.all(AgencySpacing.sm),
        decoration: BoxDecoration(
          color: isSelected ? colors.surfaceInteractive : colors.surfaceRaised,
          borderRadius: BorderRadius.circular(AgencyRadius.lg),
          border: Border.all(
              color: isSelected ? colors.actionPrimary : colors.borderDefault),
        ),
        child: Row(
          children: <Widget>[
            Icon(
              isSelected
                  ? Icons.radio_button_checked
                  : Icons.radio_button_unchecked,
              size: 18,
              color:
                  isSelected ? colors.actionPrimary : colors.contentSecondary,
            ),
            const SizedBox(width: AgencySpacing.sm),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Row(
                    children: <Widget>[
                      Flexible(
                        child: Text(seller.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: colors.contentPrimary)),
                      ),
                      if (seller.isBestPrice) ...<Widget>[
                        const SizedBox(width: AgencySpacing.xs),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 6, vertical: 2),
                          decoration: BoxDecoration(
                            color: colors.trust,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text('Best price',
                              style: TextStyle(
                                  fontSize: 9,
                                  fontWeight: FontWeight.w600,
                                  color: colors.contentInverse)),
                        ),
                      ],
                    ],
                  ),
                  const SizedBox(height: 2),
                  Row(
                    children: <Widget>[
                      if (seller.verified) ...<Widget>[
                        Icon(Icons.verified, size: 13, color: colors.trust),
                        const SizedBox(width: 4),
                      ],
                      if (seller.rating != null) ...<Widget>[
                        Icon(Icons.star,
                            size: 12, color: colors.feedbackWarning),
                        const SizedBox(width: 2),
                        Text(seller.rating!.toStringAsFixed(1),
                            style: TextStyle(
                                fontSize: 11, color: colors.contentSecondary)),
                        const SizedBox(width: AgencySpacing.sm),
                      ],
                      if (seller.deliveryNote != null)
                        Flexible(
                          child: Text(seller.deliveryNote!,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                  fontSize: 11,
                                  color: colors.contentSecondary)),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(width: AgencySpacing.sm),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: <Widget>[
                Text(seller.price.formatted,
                    style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        color: isSelected
                            ? colors.actionPrimary
                            : colors.contentPrimary)),
                if (seller.discountPercent != null)
                  Text('${seller.discountPercent}% off',
                      style: TextStyle(fontSize: 10, color: colors.promotion)),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _related(BuildContext context, List<Product> products) {
    final colors =
        Theme.of(context).extension<AgencyColors>() ?? AgencyColors.light;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Text('Related products',
            style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: colors.contentPrimary)),
        const SizedBox(height: AgencySpacing.sm),
        SizedBox(
          height: 300,
          child: ListView.separated(
            scrollDirection: Axis.horizontal,
            itemCount: products.length,
            separatorBuilder: (_, __) =>
                const SizedBox(width: AgencySpacing.sm),
            itemBuilder: (context, i) => SizedBox(
              width: 150,
              child: CartProductCard(
                product: products[i],
                title: products[i].title,
                priceLabel: products[i].price?.formatted ?? '',
                previousPriceLabel: products[i].mrp?.formatted,
                discountLabel: products[i].discountPercent == null
                    ? null
                    : '${products[i].discountPercent}% OFF',
                imageUrl: products[i].thumbnail,
                brand: products[i].brand,
                badges: products[i].badges,
                variant: ProductCardVariant.compact,
                onPressed: () => context.push('/product/${products[i].id}'),
                onDiscuss: () =>
                    ref.read(conversationDockProvider.notifier).discuss(
                          ConversationAudience.household,
                          ConversationProductCapture.fromProduct(products[i]),
                        ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// Short, muted-safe SKU video player: initializes lazily, shows the poster (or first image)
/// while loading, and toggles play/pause on tap. Used only when a SKU has a video URL.
class _SkuVideoPlayer extends StatefulWidget {
  const _SkuVideoPlayer({
    super.key,
    required this.url,
    this.posterUrl,
    required this.title,
  });

  final String url;
  final String? posterUrl;
  final String title;

  @override
  State<_SkuVideoPlayer> createState() => _SkuVideoPlayerState();
}

class _SkuVideoPlayerState extends State<_SkuVideoPlayer> {
  VideoPlayerController? _controller;
  bool _initializing = true;
  bool _showPlay = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _initialize();
  }

  Future<void> _initialize() async {
    final uri = Uri.tryParse(widget.url);
    if (uri == null || uri.scheme.isEmpty) {
      setState(() {
        _initializing = false;
        _error = 'Video unavailable';
      });
      return;
    }
    final controller = VideoPlayerController.networkUrl(uri);
    _controller = controller;
    controller.addListener(_onControllerUpdate);
    try {
      await controller.initialize();
      if (!mounted) {
        await controller.dispose();
        return;
      }
      setState(() => _initializing = false);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _initializing = false;
        _error = 'Video unavailable';
      });
    }
  }

  /// Restores the play overlay when a clip reaches its natural end or errors.
  void _onControllerUpdate() {
    if (!mounted) return;
    final controller = _controller;
    if (controller == null) return;
    final value = controller.value;
    if (value.hasError) {
      if (_error == null) {
        setState(() {
          _initializing = false;
          _error = 'Video unavailable';
        });
      }
      return;
    }
    if (!value.isInitialized || _showPlay) return;
    final finished = value.duration > Duration.zero &&
        value.position >= value.duration;
    if (finished && !value.isPlaying) {
      setState(() => _showPlay = true);
    }
  }

  Future<void> _toggle() async {
    final controller = _controller;
    if (controller == null || !controller.value.isInitialized) return;
    if (controller.value.isPlaying) {
      await controller.pause();
      if (mounted) setState(() => _showPlay = true);
      return;
    }
    if (controller.value.position >= controller.value.duration) {
      await controller.seekTo(Duration.zero);
    }
    await controller.play();
    if (mounted) setState(() => _showPlay = false);
  }

  @override
  void dispose() {
    _controller?.removeListener(_onControllerUpdate);
    _controller?.dispose();
    super.dispose();
  }

  Widget _poster() {
    final poster = widget.posterUrl?.trim() ?? '';
    if (poster.isEmpty) {
      return const ColoredBox(color: Colors.black);
    }
    return Image.network(
      poster,
      fit: BoxFit.contain,
      errorBuilder: (_, __, ___) => const ColoredBox(color: Colors.black),
    );
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    if (_initializing || controller == null) {
      return Stack(
        fit: StackFit.expand,
        children: <Widget>[
          _poster(),
          Center(
            child: _initializing
                ? const CircularProgressIndicator()
                : const Icon(Icons.videocam_off_outlined,
                    size: 48, color: Colors.white70),
          ),
        ],
      );
    }
    if (_error != null || !controller.value.isInitialized) {
      return Stack(
        fit: StackFit.expand,
        children: <Widget>[
          _poster(),
          Center(
            child: Text(
              _error ?? 'Video unavailable',
              style: const TextStyle(color: Colors.white, fontSize: 12),
            ),
          ),
        ],
      );
    }
    final aspect = controller.value.aspectRatio > 0
        ? controller.value.aspectRatio
        : 16 / 9;
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTap: _toggle,
      child: ColoredBox(
        color: Colors.black,
        child: Stack(
          alignment: Alignment.center,
          children: <Widget>[
            Center(
              child: AspectRatio(
                aspectRatio: aspect,
                child: VideoPlayer(controller),
              ),
            ),
            if (_showPlay)
              Container(
                color: Colors.black26,
                alignment: Alignment.center,
                child: const Icon(Icons.play_circle_fill,
                    size: 56, color: Colors.white),
              ),
          ],
        ),
      ),
    );
  }
}
