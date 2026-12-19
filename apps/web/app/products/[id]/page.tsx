import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  formatMoney,
  getBoughtTogether,
  getProduct,
  resolveVariant,
  type ProductDetail,
} from "@/lib/experience-api";
import { deliveryPromise } from "@/lib/delivery-promise";
import { serializeJsonLd } from "@/lib/json-ld";
import { productDeliveryNote } from "@/lib/storefront";
import { ProductImage } from "../../components/product-image";
import { ProductMediaGallery } from "../../components/product-media-gallery";
import { ProductFulfilment } from "../../components/product-fulfilment";
import { DiscussProductButton } from "../../components/discuss-product-button";
import { RecordProductView } from "../../components/record-product-view";
import { RecentlyViewedRail } from "../../components/recently-viewed-rail";
import { WishlistButton } from "../../components/wishlist-button";
import { AddToCart } from "./add-to-cart";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  try {
    const { id } = await params;
    const product = await getProduct(id);
    const url = `/products/${encodeURIComponent(product.id)}`;
    const description =
      product.description?.trim() ||
      `Buy ${product.title} on BazarBee. Compare seller offers, GST invoices and doorstep delivery.`;
    const image =
      product.thumbnail && product.thumbnail.trim()
        ? product.thumbnail
        : "/branding/banners/bazarbee-og.webp";
    return {
      title: product.title,
      description,
      alternates: { canonical: url },
      openGraph: {
        type: "website",
        title: product.title,
        description,
        url,
        images: [{ url: image, alt: product.title }],
      },
      twitter: {
        card: "summary_large_image",
        title: product.title,
        description,
        images: [image],
      },
    };
  } catch {
    return { title: "Product" };
  }
}

function ProductView({
  product,
  variantSku,
  pair,
}: {
  product: ProductDetail;
  variantSku?: string;
  pair: Awaited<ReturnType<typeof getBoughtTogether>>;
}) {
  const { variant, offer } = resolveVariant(product, variantSku);
  const variants = product.variants ?? [];
  const galleryImages =
    variant?.images && variant.images.length > 0
      ? variant.images
      : product.thumbnail
        ? [product.thumbnail]
        : [];
  const galleryVideo = variant?.video ?? null;
  const galleryImageUrls = galleryImages.map((url) =>
    url.startsWith("http") ? url : `https://gobazarbee.com${url}`,
  );
  // Breadcrumbs and structured data use the product's real catalogue category, and the
  // canonical category URL when the payload carries its handle.
  const category = product.categories?.[0] ?? null;
  const categoryHref = category
    ? category.handle
      ? `/search?cat=${encodeURIComponent(category.handle)}`
      : `/search?q=${encodeURIComponent(category.name)}`
    : null;
  const discount =
    offer?.discount_percent ??
    (offer?.list_amount_minor && offer.list_amount_minor > offer.unit_amount_minor
      ? Math.round(
          ((offer.list_amount_minor - offer.unit_amount_minor) / offer.list_amount_minor) * 100,
        )
      : 0);
  const paired = pair?.paired ?? null;
  const pairedOffer = paired?.best_price ?? null;
  const pairedOutOfStock = pair?.paired_availability === "out_of_stock";
  const deliveryText =
    productDeliveryNote(product) ?? `Standard · ${deliveryPromise(product).label}`;
  const brand =
    typeof product.metadata?.brand === "string" && product.metadata.brand.trim()
      ? product.metadata.brand.trim()
      : null;
  // The detail endpoint does not repeat `offer_count`; derive it from priced variants.
  const offerCount =
    product.offer_count ??
    (variants.filter((candidate) => Boolean(candidate.best_price?.id)).length || (offer ? 1 : 0));

  const productUrl = `https://gobazarbee.com/products/${encodeURIComponent(product.id)}`;
  const imageUrl = product.thumbnail
    ? product.thumbnail.startsWith("http")
      ? product.thumbnail
      : `https://gobazarbee.com${product.thumbnail}`
    : undefined;
  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.title,
    ...(product.description ? { description: product.description } : {}),
    ...(galleryImageUrls.length > 0
      ? { image: galleryImageUrls }
      : imageUrl
        ? { image: [imageUrl] }
        : {}),
    sku: variant?.sku ?? product.id,
    ...(brand ? { brand: { "@type": "Brand", name: brand } } : {}),
    ...(offer
      ? {
          offers: {
            "@type": "Offer",
            url: productUrl,
            priceCurrency: offer.currency_code.toUpperCase(),
            price: (offer.unit_amount_minor / 100).toFixed(2),
            availability:
              offer.in_stock === false
                ? "https://schema.org/OutOfStock"
                : "https://schema.org/InStock",
            itemCondition: "https://schema.org/NewCondition",
            ...(offer.seller_name
              ? {
                  seller: {
                    "@type": "Organization",
                    name: offer.seller_name,
                  },
                }
              : {}),
          },
        }
      : {}),
  };
  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      "@type": "ListItem",
      position: 1,
      name: "Home",
      item: "https://gobazarbee.com/",
    },
  ];
  if (category) {
    breadcrumbItems.push({
      "@type": "ListItem",
      position: 2,
      name: category.name,
      item: `https://gobazarbee.com${categoryHref}`,
    });
  }
  breadcrumbItems.push({
    "@type": "ListItem",
    position: breadcrumbItems.length + 1,
    name: product.title,
    item: productUrl,
  });
  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: breadcrumbItems,
  };

  return (
    <section className="product-page">
      <RecordProductView productId={product.id} />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: serializeJsonLd([productJsonLd, breadcrumbJsonLd]),
        }}
      />
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        <span aria-hidden="true">/</span>
        {category ? (
          <>
            <Link href={categoryHref ?? "/search"}>{category.name}</Link>
            <span aria-hidden="true">/</span>
          </>
        ) : null}
        <span className="breadcrumb-current">{product.title}</span>
      </nav>

      <div className="product-detail-grid">
        <div className="product-gallery">
          <ProductMediaGallery
            key={variant?.id ?? product.id}
            images={galleryImages}
            video={galleryVideo}
            alt={product.title}
            fallbackThumbnail={product.thumbnail}
            eager
          />
          <ul className="product-assurance">
            <li>
              <span aria-hidden="true">✓</span> Authoritative seller pricing
            </li>
            <li>
              <span aria-hidden="true">✓</span> GST invoice available
            </li>
            <li>
              <span aria-hidden="true">✓</span> Doorstep delivery
            </li>
          </ul>
        </div>

        <div className="product-info">
          <span className="eyebrow">{category?.name ?? "BazarBee catalogue"}</span>
          <h1>{product.title}</h1>
          {product.description ? <p className="product-lede">{product.description}</p> : null}

          <div className="product-meta-row">
            <span>{offer?.seller_name ?? "Multiple sellers"}</span>
            <span aria-hidden="true">·</span>
            <span>{offerCount === 1 ? "1 offer" : `${offerCount} offers`}</span>
            {variant?.sku ? (
              <>
                <span aria-hidden="true">·</span>
                <span>SKU {variant.sku}</span>
              </>
            ) : null}
          </div>

          {variants.length > 1 ? (
            <nav className="variants" aria-label="Choose a variant">
              {variants.map((candidate) => {
                const active = candidate.id === variant?.id;
                const label = candidate.title || candidate.sku || candidate.id;
                return (
                  <Link
                    key={candidate.id}
                    className={active ? "variant-link active" : "variant-link"}
                    aria-current={active ? "true" : undefined}
                    href={`/products/${encodeURIComponent(product.id)}?sku=${encodeURIComponent(
                      candidate.sku ?? "",
                    )}`}
                  >
                    {label}
                    {candidate.best_price?.id ? "" : " (no offer)"}
                  </Link>
                );
              })}
            </nav>
          ) : null}

          {offer ? (
            <>
              <div className="price-block">
                <span className="price price-hero">
                  {formatMoney(offer.unit_amount_minor, offer.currency_code)}
                </span>
                {offer.list_amount_minor && offer.list_amount_minor > offer.unit_amount_minor ? (
                  <span className="price-was price-was-lg">
                    {formatMoney(offer.list_amount_minor, offer.currency_code)}
                  </span>
                ) : null}
                {discount > 0 ? <span className="deal-badge deal-badge-lg">{discount}% off</span> : null}
              </div>
              <p className="stock-line">
                <span className={offer.in_stock === false ? "stock-dot out" : "stock-dot"} />
                {offer.in_stock === false ? "Out of stock" : "In stock"}
                {typeof offer.inventory_quantity === "number"
                  ? ` · ${offer.inventory_quantity} available`
                  : ""}
                {" · "}
                inclusive of applicable taxes
              </p>

              <AddToCart
                item={{
                  offerId: offer.id,
                  productId: product.id,
                  sku: variant?.sku ?? "",
                  title: product.title,
                  seller: offer.seller_name ?? offer.seller_id,
                  priceMinor: offer.unit_amount_minor,
                  currency: offer.currency_code,
                  image: product.thumbnail ?? null,
                }}
                maxQuantity={offer.inventory_quantity ?? 99}
              />
              <div className="product-save-row">
                <WishlistButton
                  variant="pill"
                  item={{
                    productId: product.id,
                    offerId: offer.id,
                    sku: variant?.sku ?? "",
                    title: product.title,
                    seller: offer.seller_name ?? "",
                    priceMinor: offer.unit_amount_minor,
                    currency: offer.currency_code,
                    image: product.thumbnail ?? null,
                  }}
                />
                <DiscussProductButton
                  title={product.title}
                  sku={variant?.sku}
                  productId={product.id}
                  variantId={variant?.id}
                  offerId={offer.id}
                  sellerId={offer.seller_id}
                  sellerName={offer.seller_name}
                  quantity={1}
                  unitPriceMinor={offer.unit_amount_minor}
                  currency={offer.currency_code}
                />
              </div>
              <ProductFulfilment
                sku={offer?.sku ?? variant?.sku ?? null}
                sellerId={offer?.seller_id ?? null}
                fulfilment={product.fulfilment ?? null}
              />
            </>
          ) : (
            <div className="notice err">
              {variantSku
                ? `No eligible seller offer for SKU ${variantSku}.`
                : "No eligible seller offer for this product right now."}
            </div>
          )}

          <div className="seller-panel">
            <div>
              <span className="seller-label">Sold by</span>
              <strong>{offer?.seller_name ?? "Seller pending"}</strong>
            </div>
            <div>
              <span className="seller-label">Delivery</span>
              <strong>{deliveryText}</strong>
            </div>
            <div>
              <span className="seller-label">Returns</span>
              <strong>Owner-scoped, simple</strong>
            </div>
          </div>
          {product.offers && product.offers.length > 1 ? (
            <div className="seller-offers">
              <span className="eyebrow">Seller offers</span>
              <h2>Compare sellers</h2>
              <div className="seller-offer-list">
                {product.offers.map((candidate) => (
                  <div
                    className={candidate.id === offer?.id ? "seller-offer selected" : "seller-offer"}
                    key={candidate.id}
                  >
                    <div>
                      <strong>{candidate.seller_name ?? candidate.seller_id}</strong>
                      <small>{candidate.in_stock === false ? "Out of stock" : "In stock"}</small>
                    </div>
                    <span>{formatMoney(candidate.unit_amount_minor, candidate.currency_code)}</span>
                  </div>
                ))}
              </div>
              <p className="field-hint">Best-price offer is selected for this page.</p>
            </div>
          ) : null}
        </div>
      </div>

      <section className="product-about">
        <div>
          <span className="eyebrow">Product details</span>
          <h2>About this product</h2>
          {product.description ? (
            <p>{product.description}</p>
          ) : (
            <p className="muted">Full catalogue copy is being prepared for this line.</p>
          )}
        </div>
        <dl className="product-specs">
            <div>
              <dt>Brand</dt>
              <dd>{brand ?? "—"}</dd>
            </div>
            <div>
              <dt>Category</dt>
              <dd>{category?.name ?? "—"}</dd>
            </div>
            <div>
              <dt>SKU</dt>
              <dd>{variant?.sku ?? "—"}</dd>
            </div>
            <div>
              <dt>Seller</dt>
              <dd>{offer?.seller_name ?? offer?.seller_id ?? "—"}</dd>
            </div>
            <div>
              <dt>Offers</dt>
              <dd>{offerCount}</dd>
            </div>
            <div>
              <dt>Delivery</dt>
              <dd>{deliveryText}</dd>
            </div>
            <div>
              <dt>Payment</dt>
              <dd>{(product.commercial?.payment_eligibility ?? []).join(", ") || "Simulated prepaid"}</dd>
            </div>
          </dl>
        </section>

      {paired ? (
        <section className="pair-block">
          <span className="eyebrow">Complete the job</span>
          <h2>Bought together</h2>
          <p className="muted">Recommended with this item.</p>
          <div className="pair-grid">
            <div className="card pair-card">
              <p className="muted">This item</p>
              <p className="card-title">{product.title}</p>
              {variant?.sku ? <p className="muted">SKU {variant.sku}</p> : null}
              {offer ? (
                <p className="price">{formatMoney(offer.unit_amount_minor, offer.currency_code)}</p>
              ) : null}
            </div>
            <p className="pair-plus" aria-hidden="true">
              +
            </p>
            <div className="card pair-card">
              <p className="muted">Pair with</p>
              <p className="card-title">{paired.title}</p>
              {pairedOutOfStock || !pairedOffer ? (
                <p className="muted">Out of stock</p>
              ) : (
                <>
                  <p className="price">
                    {formatMoney(pairedOffer.unit_amount_minor, pairedOffer.currency_code)}
                  </p>
                  <p className="muted">{pairedOffer.seller_name ?? pairedOffer.seller_id}</p>
                </>
              )}
              <p>
                <Link className="button" href={`/products/${encodeURIComponent(paired.id)}`}>
                  View product
                </Link>
              </p>
            </div>
          </div>
        </section>
      ) : null}

      <RecentlyViewedRail excludeId={product.id} />

      {process.env.NODE_ENV !== "production" ? (
        <div className="markers product-markers">
          <span className="marker">environment: {product.environment ?? "—"}</span>
          <span className="marker">test_data: {String(product.test_data ?? false)}</span>
          {(product.freshness ?? []).map((freshness) => (
            <span className="marker" key={freshness.source}>
              {freshness.source}: {freshness.stale ? "stale" : "fresh"}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sku?: string }>;
}) {
  const { id } = await params;
  const { sku: requestedSku } = await searchParams;
  // A product that is deleted, unpublished or outside the channel is a 404. Letting the
  // ExperienceApiError bubble turned a dead link into a 500.
  let product: Awaited<ReturnType<typeof getProduct>>;
  try {
    product = await getProduct(id);
  } catch {
    notFound();
  }
  const { variant } = resolveVariant(product, requestedSku);
  const pair = await getBoughtTogether(product.id, variant?.sku ?? null, "b2c").catch(
    () => null,
  );
  return <ProductView product={product} variantSku={requestedSku} pair={pair} />;
}
