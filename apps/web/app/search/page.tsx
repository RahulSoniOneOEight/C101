import Link from "next/link";
import type { Metadata } from "next";
import {
  getCatalogueCounts,
  getStorefrontPresentation,
  listAllProducts,
  listCategories,
  listCategoryProducts,
  type CatalogueCategory,
  type ComposedProduct,
  type StorefrontCategory,
} from "@/lib/experience-api";
import { searchProducts } from "@/lib/catalogue";
import {
  DISCOUNT_BANDS,
  FLAG_OPTIONS,
  PRICE_BANDS,
  brandLabel,
  brandOf,
  catalogueHref,
  discountInBand,
  discountPercent,
  matchesCatalogueFilters,
  matchesFlag,
  parseList,
  priceInBand,
  type CatalogueFilterState,
  type CatalogueHrefState,
  type FilterOption,
} from "@/lib/catalogue-filters";
import { guidedSearchHref, promptsFromPresentation, resolveGuidedPrompt } from "@/lib/discovery";
import { deliveryPromise, deliveryRank } from "@/lib/delivery-promise";
import { getStorefrontLocale } from "@/lib/locale";
import { imageSources } from "@/lib/storefront";
import { CategoryIcon } from "../components/category-icon";
import { CatalogueFilters } from "../components/catalogue-filters";
import { DragScroll } from "../components/drag-scroll";
import { ProductCard } from "../components/product-card";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; cat?: string }>;
}): Promise<Metadata> {
  const { q, cat } = await searchParams;
  const query = q?.trim();
  if (query) {
    return {
      title: `Search: ${query}`,
      description: `Search results for “${query}” on BazarBee.`,
      robots: { index: false, follow: true },
      alternates: { canonical: `/search?q=${encodeURIComponent(query)}` },
    };
  }

  const categorySlug = cat?.trim();
  if (categorySlug) {
    let categoryName: string | null = null;
    try {
      categoryName =
        (await listCategories()).find((item) => item.handle === categorySlug)
          ?.name ?? null;
    } catch {
      // Fall back to the generic shop metadata.
    }
    if (categoryName) {
      return {
        title: `${categoryName} products`,
        description: `Shop ${categoryName.toLowerCase()} on BazarBee — seller offers, GST invoices and doorstep delivery.`,
        alternates: {
          canonical: `/search?cat=${encodeURIComponent(categorySlug)}`,
        },
      };
    }
  }

  return {
    title: "Shop seeds, pumps, irrigation, roofing and electricals",
    description:
      "Browse seeds and fertilizers, water pumps, irrigation pipes, roofing sheets, cement and motor capacitors. Compare seller offers and get doorstep delivery.",
    alternates: { canonical: "/search" },
  };
}

function sorted(products: ComposedProduct[], sort: string | undefined): ComposedProduct[] {
  // Deterministic base order so pagination slices are stable across requests.
  const copy = [...products].sort((a, b) => a.id.localeCompare(b.id));
  if (sort === "price-asc") {
    copy.sort((a, b) => (a.best_price?.unit_amount_minor ?? Infinity) - (b.best_price?.unit_amount_minor ?? Infinity));
  } else if (sort === "price-desc") {
    copy.sort((a, b) => (b.best_price?.unit_amount_minor ?? -1) - (a.best_price?.unit_amount_minor ?? -1));
  } else if (sort === "name") {
    copy.sort((a, b) => a.title.localeCompare(b.title));
  } else if (sort === "discount") {
    copy.sort((a, b) => discountPercent(b) - discountPercent(a));
  } else if (sort === "fastest") {
    copy.sort(
      (a, b) =>
        deliveryRank(a) - deliveryRank(b) ||
        discountPercent(b) - discountPercent(a),
    );
  }
  return copy;
}

function brandOptions(products: ComposedProduct[]): FilterOption[] {
  const counts = new Map<string, number>();
  for (const product of products) {
    const brand = brandOf(product);
    if (brand) counts.set(brand, (counts.get(brand) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: brandLabel(value), count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
}

export default async function SearchPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    cat?: string;
    sort?: string;
    mode?: string;
    page?: string | string[];
    brand?: string | string[];
    price?: string | string[];
    discount?: string | string[];
    flag?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const { q = "", cat, sort, mode } = params;
  const activeFilters: CatalogueFilterState = {
    brands: parseList(params.brand),
    prices: parseList(params.price),
    discounts: parseList(params.discount),
    flags: parseList(params.flag),
  };
  const locale = await getStorefrontLocale();

  // Guided search maps a household task to the closest stocked aisle. It is deterministic and
  // never claims to be a generative answer; the banner says exactly what was matched. The prompt
  // list comes from the console, so a task added there resolves here without a deploy.
  const presentationResult = await getStorefrontPresentation("b2c", locale).catch(() => null);
  const cmsCategoriesEarly = presentationResult?.categories ?? [];
  const guidedPrompts = promptsFromPresentation(presentationResult);
  const guided =
    mode === "guided" || mode === "ai" ? resolveGuidedPrompt(q, guidedPrompts) : null;
  const requestedCat = cat ?? guided?.categorySlug;

  // One source of truth: the catalogue tree. Presentation only decorates it.
  let catalogueCategories: CatalogueCategory[] = [];
  try {
    catalogueCategories = await listCategories();
  } catch {
    catalogueCategories = [];
  }
  const catalogueCategory = requestedCat
    ? (catalogueCategories.find((candidate) => candidate.handle === requestedCat) ?? null)
    : null;
  // A parent page includes its children, matching the rollup counts.
  const categoryFilterIds = catalogueCategory
    ? [
        catalogueCategory.id,
        ...catalogueCategories
          .filter((candidate) => candidate.parent_id === catalogueCategory.id)
          .map((candidate) => candidate.id),
      ]
    : [];

  let products: ComposedProduct[] = [];
  const cmsCategories: StorefrontCategory[] = cmsCategoriesEarly;
  let loadError = "";

  const [productsResult, countsResult] = await Promise.allSettled([
    categoryFilterIds.length > 0
      ? listCategoryProducts(categoryFilterIds)
      : listAllProducts(),
    getCatalogueCounts(),
  ]);
  if (productsResult.status === "fulfilled") products = productsResult.value;
  if (productsResult.status === "rejected") loadError = (productsResult.reason as Error).message;
  const counts = new Map(
    Object.entries(
      countsResult.status === "fulfilled" ? countsResult.value.categories : {},
    ),
  );

  const cmsCategory = cmsCategories.find((candidate) => candidate.slug === requestedCat);
  const categoryLabel = cmsCategory?.label ?? catalogueCategory?.name;
  const categorySlug = catalogueCategory?.handle ?? cmsCategory?.slug;
  // A slug that matches nothing must not silently show the whole catalogue.
  const categoryMissing = Boolean(requestedCat && !catalogueCategory && !cmsCategory);
  const effectiveQuery = guided?.query ?? q;
  const displayQuery = guided ? "" : q;

  const scope = catalogueCategory ? products : categoryMissing ? [] : products;
  const searched = searchProducts(scope, effectiveQuery);
  const brandOptionsList = brandOptions(searched);
  const priceOptions: FilterOption[] = PRICE_BANDS.map((band) => ({
    value: band.value,
    label: band.label,
    count: searched.filter((product) => priceInBand(product, band.value)).length,
  }));
  const discountOptions: FilterOption[] = DISCOUNT_BANDS.map((band) => ({
    value: band.value,
    label: band.label,
    count: searched.filter((product) => discountInBand(product, band.value)).length,
  }));
  const flagOptions: FilterOption[] = FLAG_OPTIONS.map((flag) => ({
    ...flag,
    count: searched.filter((product) => matchesFlag(product, flag.value)).length,
  }));
  const results = sorted(
    searched.filter((product) => matchesCatalogueFilters(product, activeFilters)),
    sort,
  );

  // Render one page of cards. The full result set is still used for counts and
  // filtering, but the HTML no longer carries every product in the catalogue.
  const PAGE_SIZE = 24;
  const requestedPage = Number(Array.isArray(params.page) ? params.page[0] : params.page);
  const totalPages = Math.max(1, Math.ceil(results.length / PAGE_SIZE));
  const currentPage = Math.min(
    Math.max(1, Number.isFinite(requestedPage) ? requestedPage : 1),
    totalPages,
  );
  const pageItems = results.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const pageHref = (target: number) => {
    const next = new URLSearchParams();
    if (displayQuery) next.set("q", displayQuery);
    if (categorySlug) next.set("cat", categorySlug);
    if (sort) next.set("sort", sort);
    if (mode) next.set("mode", mode);
    for (const value of activeFilters.brands) next.append("brand", value);
    for (const value of activeFilters.prices) next.append("price", value);
    for (const value of activeFilters.discounts) next.append("discount", value);
    for (const value of activeFilters.flags) next.append("flag", value);
    if (target > 1) next.set("page", String(target));
    const query = next.toString();
    return query ? `/search?${query}` : "/search";
  };
  const heading = categoryMissing
    ? (locale === "hi-IN" ? "श्रेणी नहीं मिली" : "Category not found")
    : categoryLabel
      ? categoryLabel
      : effectiveQuery.trim()
        ? (locale === "hi-IN" ? `“${effectiveQuery.trim()}” के नतीजे` : `Results for “${effectiveQuery.trim()}”`)
        : (locale === "hi-IN" ? "सभी उत्पाद" : "All products");
  const bannerImage = imageSources(cmsCategory?.banner_image_uri, 1600);
  const filterHref = (overrides: Partial<CatalogueHrefState> = {}) =>
    catalogueHref({
      q: displayQuery,
      cat: categorySlug,
      sort,
      brands: activeFilters.brands,
      prices: activeFilters.prices,
      discounts: activeFilters.discounts,
      flags: activeFilters.flags,
      ...overrides,
    });

  // Chips come from the presentation when it has entries (it is catalogue-derived now),
  // otherwise straight from the catalogue tree. No hardcoded taxonomy.
  const chipCategories =
    cmsCategories.length > 0
      ? cmsCategories
          .filter((category) => Boolean(category.slug))
          .map((category) => ({
            id: category.category_id,
            slug: category.slug as string,
            label: category.label,
            iconKey: category.icon_key,
          }))
      : catalogueCategories
          .filter(
            (category) => !category.parent_id && (counts.get(category.id) ?? 0) > 0,
          )
          .map((category) => ({
            id: category.id,
            slug: category.handle,
            label: category.name,
            iconKey: category.handle,
          }));

  // Second level: the stocked children of the selected aisle, or of its parent
  // when a child is selected, so sibling navigation never disappears.
  const siblingParentId = catalogueCategory
    ? (catalogueCategory.parent_id ?? catalogueCategory.id)
    : null;
  const subCategories = siblingParentId
    ? catalogueCategories.filter(
        (candidate) =>
          candidate.parent_id === siblingParentId &&
          (counts.get(candidate.id) ?? 0) > 0,
      )
    : [];

  return (
    <section className="catalogue-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        <span aria-hidden="true">/</span>
        <span>{categoryLabel ?? "Shop"}</span>
      </nav>

      {categoryMissing ? (
        <div className="notice err" role="alert">
          That category is no longer in the catalogue. Pick a current aisle above.
        </div>
      ) : null}

      {guided ? (
        <div className="guided-panel" role="status">
          <div>
            <span className="eyebrow">Guided search</span>
            <strong>{guided.label}</strong>
            <p>{guided.hint}</p>
          </div>
          <div className="guided-panel-side">
            <span>Closest stocked aisle</span>
            <Link className="button" href={`/search?cat=${encodeURIComponent(guided.categorySlug)}`}>
              {categoryLabel ?? "Open aisle"} →
            </Link>
          </div>
        </div>
      ) : null}

      {!guided ? (
        <div className="guided-links" aria-label="Guided shopping">
          <span>Start with a job:</span>
          {guidedPrompts.map((prompt) => (
            <Link key={prompt.label} className="project-chip project-chip-sm" href={guidedSearchHref(prompt)}>
              {prompt.label}
            </Link>
          ))}
        </div>
      ) : null}

      {cmsCategory && bannerImage.src ? (
        <div className="category-banner">
          <img
            src={bannerImage.src}
            srcSet={bannerImage.srcSet}
            sizes="(max-width: 720px) 100vw, 1200px"
            alt={cmsCategory.banner_image_alt ?? cmsCategory.label}
          />
          <div className="category-banner-copy">
            <span className="eyebrow eyebrow-light">BazarBee category</span>
            <strong>{cmsCategory.label}</strong>
            {cmsCategory.short_text ? <span>{cmsCategory.short_text}</span> : null}
          </div>
        </div>
      ) : null}

      <div className="section-heading catalogue-heading">
        <div>
          <span className="eyebrow">BazarBee catalogue</span>
          <h1>{heading}</h1>
          <p className="muted">
            {loadError
              ? "The catalogue is temporarily unavailable."
              : `${results.length} ${results.length === 1 ? "product" : "products"}${
                  categoryLabel ? ` in ${categoryLabel.toLowerCase()}` : ""
                }${effectiveQuery.trim() ? ` matching “${effectiveQuery.trim()}”` : ""}.`}
          </p>
          {sort === "fastest" ? (
            <p className="muted catalogue-sort-note">
              Estimated delivery uses the product note where present, otherwise the standard 3–5 day
              promise.
            </p>
          ) : null}
        </div>
        <div className="catalogue-heading-actions">
          <CatalogueFilters
            brands={brandOptionsList}
            prices={priceOptions}
            discounts={discountOptions}
            flags={flagOptions}
            active={activeFilters}
            q={displayQuery}
            cat={categorySlug}
            sort={sort}
          />
          <div className="sort-control">
          <label htmlFor="sort">Sort</label>
          <div className="sort-links">
            <Link className={!sort ? "sort-link active" : "sort-link"} href={filterHref({ sort: undefined })}>
              Featured
            </Link>
            <Link
              className={sort === "fastest" ? "sort-link active" : "sort-link"}
              href={filterHref({ sort: "fastest" })}
            >
              Fastest delivery
            </Link>
            <Link
              className={sort === "discount" ? "sort-link active" : "sort-link"}
              href={filterHref({ sort: "discount" })}
            >
              Discount
            </Link>
            <Link
              className={sort === "price-asc" ? "sort-link active" : "sort-link"}
              href={filterHref({ sort: "price-asc" })}
            >
              Price ↑
            </Link>
            <Link
              className={sort === "price-desc" ? "sort-link active" : "sort-link"}
              href={filterHref({ sort: "price-desc" })}
            >
              Price ↓
            </Link>
            <Link
              className={sort === "name" ? "sort-link active" : "sort-link"}
              href={filterHref({ sort: "name" })}
            >
              A–Z
            </Link>
          </div>
        </div>
        </div>
      </div>

      <DragScroll className="filter-bar" ariaLabel="Categories">
        <Link className={!categoryLabel ? "filter-chip active" : "filter-chip"} href={filterHref({ cat: undefined })}>
          All
        </Link>
        {chipCategories.map((candidate) => (
          <Link
            key={candidate.id}
            className={
              categorySlug === candidate.slug ||
              Boolean(catalogueCategory?.parent_id && candidate.id === catalogueCategory.parent_id)
                ? "filter-chip active"
                : "filter-chip"
            }
            href={filterHref({ cat: candidate.slug })}
          >
            <CategoryIcon iconKey={candidate.iconKey} label={candidate.label} size={14} />
            {candidate.label}
          </Link>
        ))}
      </DragScroll>

      {subCategories.length > 0 ? (
        <DragScroll className="filter-bar" ariaLabel="Subcategories">
          {subCategories.map((candidate) => (
            <Link
              key={candidate.id}
              className={categorySlug === candidate.handle ? "filter-chip active" : "filter-chip"}
              href={filterHref({ cat: candidate.handle })}
            >
              {candidate.name}
            </Link>
          ))}
        </DragScroll>
      ) : null}

      <form className="inline-search catalogue-search" action="/search" role="search">
        {categorySlug ? <input type="hidden" name="cat" value={categorySlug} /> : null}
        {activeFilters.brands.map((brand) => (
          <input key={`brand-${brand}`} type="hidden" name="brand" value={brand} />
        ))}
        {activeFilters.prices.map((price) => (
          <input key={`price-${price}`} type="hidden" name="price" value={price} />
        ))}
        {activeFilters.discounts.map((discount) => (
          <input key={`discount-${discount}`} type="hidden" name="discount" value={discount} />
        ))}
        {activeFilters.flags.map((flag) => (
          <input key={`flag-${flag}`} type="hidden" name="flag" value={flag} />
        ))}
        <input name="q" type="search" defaultValue={displayQuery} placeholder="Search the catalogue…" />
        <button className="button" type="submit">
          Search
        </button>
      </form>

      {loadError ? (
        <div className="notice err" role="alert">
          Could not load products. {loadError}
        </div>
      ) : results.length > 0 ? (
        <>
          <div className="product-grid">
            {pageItems.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
          {totalPages > 1 ? (
            <nav className="catalogue-pager" aria-label="Catalogue pages">
              {currentPage > 1 ? (
                <Link className="button button-ghost" href={pageHref(currentPage - 1)}>
                  Previous
                </Link>
              ) : null}
              <span className="muted">
                Page {currentPage} of {totalPages} ·{" "}
                {(currentPage - 1) * PAGE_SIZE + 1}–
                {Math.min(currentPage * PAGE_SIZE, results.length)} of {results.length}
              </span>
              {currentPage < totalPages ? (
                <Link className="button button-ghost" href={pageHref(currentPage + 1)}>
                  Next
                </Link>
              ) : null}
            </nav>
          ) : null}
        </>
      ) : (
        <div className="empty-panel">
          <h2>No products matched</h2>
          <p className="muted">Try a different search term or browse all categories.</p>
          <Link className="button" href={catalogueHref({ q: displayQuery, cat: categorySlug, sort })}>
            Clear filters
          </Link>
        </div>
      )}
    </section>
  );
}
