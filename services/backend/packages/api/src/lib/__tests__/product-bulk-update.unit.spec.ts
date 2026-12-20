import {
  formatPartialUpdateFailure,
  parseGstFlag,
  parseSpecsCell,
  parseTagsCell,
  planExistingSkuUpdate,
  type ExistingOfferSnapshot,
  type ExistingProductSnapshot,
  type UpdatePlanContext,
} from "../product-bulk-update";
import { encodeSpecificationsCell, encodeTagsCell } from "../product-csv-cells";

function offer(overrides: Partial<ExistingOfferSnapshot> = {}): ExistingOfferSnapshot {
  return {
    offerId: "offer_1",
    sellerId: "sel_old",
    sellerName: "Old Seller",
    variantId: "variant_1",
    sku: "SKU-1",
    listPriceMinor: 32500,
    gstInclusive: true,
    codAllowed: true,
    prices: [
      {
        id: "price_1",
        amount: 27000,
        currency_code: "inr",
        min_quantity: null,
        max_quantity: null,
      },
    ],
    b2b: {
      configured: true,
      amount: 25000,
      listPriceMinor: 29500,
      moq: 10,
      tiers: [{ min_quantity: 20, max_quantity: null, amount: 24000 }],
      gstInclusive: true,
      startsAt: null,
      endsAt: null,
    },
    ...overrides,
  };
}

function snapshot(overrides: Partial<ExistingProductSnapshot> = {}): ExistingProductSnapshot {
  return {
    productId: "prod_1",
    variantId: "variant_1",
    sku: "SKU-1",
    title: "Existing Product",
    subtitle: "Sub",
    description: "Desc",
    categoryId: "cat_1",
    categoryName: "Cement",
    brand: "BrandA",
    manufacturer: "Mfg",
    modelNumber: "M1",
    productType: "Pipe",
    hsnCode: "3917",
    unitOfMeasure: "piece",
    thumbnail: "https://img.example/old.jpg",
    tags: ["oldtag"],
    specifications: [{ name: "Material", value: "PPR", unit: "" }],
    options: [],
    salesChannelIds: ["ch_1"],
    variants: [
      {
        id: "variant_1",
        title: "Default",
        sku: "SKU-1",
        details: "Old details",
        imageUrl: "https://img.example/1.jpg",
        images: ["https://img.example/1.jpg", "https://img.example/2.jpg"],
        videoUrl: "https://media.example/old.mp4",
        videoDurationSeconds: 4.5,
        sellerId: "sel_old",
        ean: "",
        upc: "",
        barcode: "",
        options: {},
      },
    ],
    variantOffers: [offer()],
    ...overrides,
  };
}

function ctx(overrides: Partial<UpdatePlanContext> = {}): UpdatePlanContext {
  return {
    categoryIdByName: new Map([
      ["cement", "cat_1"],
      ["electrical capacitors", "cat_2"],
    ]),
    sellerIdByName: new Map([
      ["old seller", "sel_old"],
      ["new seller", "sel_new"],
    ]),
    sellerIdByLowerId: new Map([
      ["sel_old", "sel_old"],
      ["sel_new", "sel_new"],
    ]),
    sellersWithStockLocation: new Set(["sel_old", "sel_new"]),
    channels: [{ id: "ch_1", name: "Default Sales Channel", is_disabled: false }],
    configuredStorefrontId: null,
    b2bConfigured: true,
    offerSellerIdsForSku: new Set(["sel_old"]),
    ...overrides,
  };
}

describe("bulk update planner — existing SKUs", () => {
  it("keeps every current value when only the SKU is supplied", () => {
    const plan = planExistingSkuUpdate({ variant_sku: "SKU-1" }, snapshot(), ctx());
    expect(plan.errors).toEqual([]);
    expect(plan.previewHandle).toBe("existing-product");
    expect(plan.matchedOfferId).toBe("offer_1");
    expect(plan.sellerChange).toBeNull();
    expect(plan.b2cPricing).toBeNull();
    expect(plan.b2bPricing).toBeNull();
    expect(plan.stockQuantity).toBeNull();
    expect(plan.productInput).toMatchObject({
      title: "Existing Product",
      subtitle: "Sub",
      description: "Desc",
      category_id: "cat_1",
      brand: "BrandA",
      thumbnail: "https://img.example/1.jpg",
      tags: ["oldtag"],
      specifications: [{ name: "Material", value: "PPR", unit: "" }],
      sales_channel_ids: ["ch_1"],
    });
    expect(plan.productInput?.variants?.[0]).toMatchObject({
      id: "variant_1",
      title: "Default",
      sku: "SKU-1",
      details: "Old details",
      seller_id: "sel_old",
    });
  });

  it("allows descriptive updates for a variant with no seller offer but rejects pricing", () => {
    const noOffer = snapshot({ variantOffers: [] });
    const descriptive = planExistingSkuUpdate(
      { variant_sku: "SKU-1", product_title: "Renamed", variant_description: "Updated details" },
      noOffer,
      ctx(),
    );
    expect(descriptive.errors).toEqual([]);
    expect(descriptive.productInput).toMatchObject({ title: "Renamed" });
    expect(descriptive.matchedOfferId).toBeNull();

    const priced = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2c_selling_price: "100" },
      noOffer,
      ctx(),
    );
    expect(priced.errors).toContain('SKU "SKU-1" has no seller offer to update');
  });

  it("preserves the delivery note on a blank-cell update", () => {
    const plan = planExistingSkuUpdate(
      { variant_sku: "SKU-1" },
      { ...snapshot(), deliveryNote: "Deliver within 2 days" },
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.delivery_note).toBe("Deliver within 2 days");
  });

  it("updates B2C prices while keeping extra price rows and existing list when only selling is sent", () => {
    const onlySelling = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2c_selling_price: "300" },
      snapshot(),
      ctx(),
    );
    expect(onlySelling.errors).toEqual([]);
    expect(onlySelling.b2cPricing).toMatchObject({
      listPriceMinor: 32500,
      gstInclusive: true,
      prices: [{ id: "price_1", amount: 30000, currency_code: "inr" }],
    });

    const both = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        b2c_list_price: "400",
        b2c_selling_price: "350.5",
        b2c_gst_inclusive: "no",
      },
      snapshot(),
      ctx(),
    );
    expect(both.errors).toEqual([]);
    expect(both.b2cPricing).toMatchObject({
      listPriceMinor: 40000,
      gstInclusive: false,
      prices: [{ id: "price_1", amount: 35050, currency_code: "inr" }],
    });
  });

  it("checks the effective price ladder against the current value", () => {
    const belowSelling = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2c_list_price: "200" },
      snapshot(),
      ctx(),
    );
    expect(belowSelling.errors).toContain("b2c_selling_price cannot exceed b2c_list_price");

    const badSelling = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2c_selling_price: "abc" },
      snapshot(),
      ctx(),
    );
    expect(badSelling.errors).toContain("b2c_selling_price must be a positive number");
    expect(badSelling.b2cPricing).toBeNull();
  });

  it("updates every master field and resolves category, tags, specs and variant fields", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        product_title: "Renamed Product",
        card_subtitle: "New subtitle",
        description: "New description",
        category: "Electrical Capacitors",
        brand: "NewBrand",
        manufacturer: "NewMfg",
        model_number: "M2",
        product_type: "Capacitor",
        hsn_code: "8532",
        unit_of_measure: "box",
        image_url: "https://img.example/new.jpg",
        tags: "alpha; beta",
        specifications: "Material=Copper=grade|Tolerance=5%",
        variant_name: "25 uF",
        variant_description: "New details",
        variant_image_url: "https://img.example/v.jpg",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.previewHandle).toBe("renamed-product");
    expect(plan.productInput).toMatchObject({
      title: "Renamed Product",
      subtitle: "New subtitle",
      description: "New description",
      category_id: "cat_2",
      brand: "NewBrand",
      manufacturer: "NewMfg",
      model_number: "M2",
      product_type: "Capacitor",
      hsn_code: "8532",
      unit_of_measure: "box",
      thumbnail: "https://img.example/new.jpg",
      tags: ["alpha", "beta"],
      specifications: [
        { name: "Material", value: "Copper", unit: "grade" },
        { name: "Tolerance", value: "5%", unit: "" },
      ],
    });
    expect(plan.productInput?.variants?.[0]).toMatchObject({
      title: "25 uF",
      details: "New details",
      image_url: "https://img.example/new.jpg",
      images: ["https://img.example/new.jpg", "https://img.example/v.jpg"],
    });
  });

  it("reports unknown category, seller, channel and raw local filenames", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        category: "Unknown Category",
        seller: "Unknown Seller",
        channel: "retail",
        image_file: "photo.jpg",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual(
      expect.arrayContaining([
        'category "Unknown Category" was not found',
        'seller "Unknown Seller" was not found',
        'channel "retail" is not recognised - use b2c, b2b or both',
        'image_file "photo.jpg" must be uploaded before import; select it in the Images step.',
      ]),
    );
  });

  it("plans a seller move for a single-offer SKU and puts the new seller on the variant", () => {
    const plan = planExistingSkuUpdate(
      { variant_sku: "SKU-1", seller: "New Seller", b2c_selling_price: "300" },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.sellerChange).toEqual({
      offerId: "offer_1",
      fromSellerId: "sel_old",
      toSellerId: "sel_new",
      toSellerName: "New Seller",
    });
    expect(plan.productInput?.variants?.[0]?.seller_id).toBe("sel_new");
    expect(plan.b2cPricing?.prices[0].amount).toBe(30000);
  });

  it("rejects a seller change when the target seller already lists the SKU or has no stock location", () => {
    const alreadyListed = planExistingSkuUpdate(
      { variant_sku: "SKU-1", seller: "New Seller" },
      snapshot(),
      ctx({ offerSellerIdsForSku: new Set(["sel_old", "sel_new"]) }),
    );
    expect(alreadyListed.errors).toContain('SKU "SKU-1" is already listed by this seller');
    expect(alreadyListed.sellerChange).toBeNull();

    const noLocation = planExistingSkuUpdate(
      { variant_sku: "SKU-1", seller: "New Seller" },
      snapshot(),
      ctx({ sellersWithStockLocation: new Set(["sel_old"]) }),
    );
    expect(noLocation.errors.join(" ")).toContain("has no stock location");
    expect(noLocation.sellerChange).toBeNull();
  });

  it("requires seller when a SKU has multiple offers and matches the named offer instead of moving", () => {
    const second = offer({
      offerId: "offer_2",
      sellerId: "sel_other",
      sellerName: "Other Seller",
    });
    const multi = snapshot({ variantOffers: [offer(), second] });
    const noSeller = planExistingSkuUpdate({ variant_sku: "SKU-1" }, multi, ctx());
    expect(noSeller.errors.join(" ")).toContain("seller is required");
    expect(noSeller.matchedOfferId).toBeNull();

    const newSeller = planExistingSkuUpdate(
      { variant_sku: "SKU-1", seller: "New Seller" },
      multi,
      ctx(),
    );
    expect(newSeller.errors.join(" ")).toContain("listed by 2 sellers");

    const named = planExistingSkuUpdate(
      { variant_sku: "SKU-1", seller: "Other Seller" },
      multi,
      ctx({
        sellerIdByName: new Map([
          ["old seller", "sel_old"],
          ["other seller", "sel_other"],
        ]),
      }),
    );
    expect(named.errors).toEqual([]);
    expect(named.matchedOfferId).toBe("offer_2");
    expect(named.sellerChange).toBeNull();
  });

  it("merges partial B2B updates with the saved B2B terms", () => {
    const onlySelling = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_selling_price: "245" },
      snapshot(),
      ctx(),
    );
    expect(onlySelling.errors).toEqual([]);
    expect(onlySelling.b2bPricing).toMatchObject({
      amount: 24500,
      list_price_minor: 29500,
      moq: 10,
      tiers: [{ min_quantity: 20, max_quantity: null, amount: 24000 }],
      gst_inclusive: true,
    });

    const belowTier = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_selling_price: "230" },
      snapshot(),
      ctx(),
    );
    expect(belowTier.errors).toContain("A higher quantity cannot produce a higher unit price.");

    const onlyMoq = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_moq: "5" },
      snapshot(),
      ctx(),
    );
    expect(onlyMoq.errors).toEqual([]);
    expect(onlyMoq.b2bPricing).toMatchObject({ amount: 25000, moq: 5 });

    const aboveList = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_selling_price: "300" },
      snapshot(),
      ctx(),
    );
    expect(aboveList.errors).toContain("B2B selling price cannot exceed the B2B list price.");

    const tierBelowMoq = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_tiers: "5:240" },
      snapshot(),
      ctx(),
    );
    expect(tierBelowMoq.errors).toContain("B2B tier minimum must be at least the MOQ.");
  });

  it("parses edited master B2C and B2B prices at rupee scale (no x10 slip)", () => {
    const priced = snapshot({
      variantOffers: [
        offer({
          listPriceMinor: 40000,
          prices: [
            {
              id: "price_1",
              amount: 35000,
              currency_code: "inr",
              min_quantity: null,
              max_quantity: null,
            },
          ],
          b2b: {
            configured: true,
            amount: 43000,
            listPriceMinor: 49500,
            moq: 5,
            tiers: [
              { min_quantity: 5, max_quantity: 9, amount: 43000 },
              { min_quantity: 10, max_quantity: 24, amount: 41500 },
              { min_quantity: 25, max_quantity: 1000, amount: 40000 },
            ],
            gstInclusive: true,
            startsAt: null,
            endsAt: null,
          },
        }),
      ],
    });
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        b2c_list_price: "420",
        b2c_selling_price: "365.5",
        b2b_list_price: "460",
        b2b_selling_price: "399.5",
        b2b_moq: "5",
        b2b_tiers: "5:399.5:9|10:385:24|25:370:1000",
      },
      priced,
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.b2cPricing).toMatchObject({
      listPriceMinor: 42000,
      prices: [
        { id: "price_1", amount: 36550, currency_code: "inr" },
      ],
    });
    expect(plan.b2bPricing).toMatchObject({
      amount: 39950,
      list_price_minor: 46000,
      moq: 5,
      tiers: [
        { min_quantity: 5, max_quantity: 9, amount: 39950 },
        { min_quantity: 10, max_quantity: 24, amount: 38500 },
        { min_quantity: 25, max_quantity: 1000, amount: 37000 },
      ],
    });

    // Editing only the B2C list price keeps the saved paise selling price as is.
    const listOnly = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2c_list_price: "420" },
      priced,
      ctx(),
    );
    expect(listOnly.errors).toEqual([]);
    expect(listOnly.b2cPricing).toMatchObject({
      listPriceMinor: 42000,
      prices: [{ id: "price_1", amount: 35000, currency_code: "inr" }],
    });
  });

  it("validates new B2B pricing on an update when B2B was not configured yet", () => {
    const unconfigured = snapshot({
      variantOffers: [offer({ b2b: { configured: false, amount: null, listPriceMinor: null, moq: null, tiers: [], gstInclusive: true, startsAt: null, endsAt: null } })],
    });
    const ok = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        b2b_list_price: "120",
        b2b_selling_price: "100",
        b2b_moq: "5",
      },
      unconfigured,
      ctx(),
    );
    expect(ok.errors).toEqual([]);
    expect(ok.b2bPricing).toMatchObject({
      amount: 10000,
      list_price_minor: 12000,
      moq: 5,
      tiers: [],
    });

    const missingSelling = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_list_price: "120" },
      unconfigured,
      ctx(),
    );
    expect(missingSelling.errors).toContain(
      "b2b_selling_price is required when B2B list price, MOQ or tiers are provided.",
    );

    const disabledGroup = planExistingSkuUpdate(
      { variant_sku: "SKU-1", b2b_selling_price: "100" },
      unconfigured,
      ctx({ b2bConfigured: false }),
    );
    expect(disabledGroup.errors.join(" ")).toContain("B2B Trade Customers group is not configured");
  });

  it("keeps current SKU media when the image/video columns are blank", () => {
    const plan = planExistingSkuUpdate({ variant_sku: "SKU-1" }, snapshot(), ctx());
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.variants?.[0]).toMatchObject({
      images: ["https://img.example/1.jpg", "https://img.example/2.jpg"],
      video_url: "https://media.example/old.mp4",
      video_duration_seconds: 4.5,
      image_url: "https://img.example/1.jpg",
    });
    expect(plan.productInput?.thumbnail).toBe("https://img.example/1.jpg");
  });

  it("replaces the image set when image_url_1..3 are provided and clears video with REMOVE", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        image_url_1: "https://img.example/new-a.jpg",
        image_url_2: "https://img.example/new-b.jpg",
        image_url_3: "https://img.example/new-a.jpg",
        video_url: "remove",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.variants?.[0]).toMatchObject({
      images: ["https://img.example/new-a.jpg", "https://img.example/new-b.jpg"],
      image_url: "https://img.example/new-a.jpg",
      video_url: null,
      video_duration_seconds: null,
    });
    expect(plan.productInput?.thumbnail).toBe("https://img.example/new-a.jpg");
  });

  it("accepts a new video URL with uploaded duration and rejects bad URLs / raw file columns", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        video_url: "https://media.example/new.mp4",
        video_duration_seconds: "5",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.variants?.[0]).toMatchObject({
      video_url: "https://media.example/new.mp4",
      video_duration_seconds: 5,
    });

    const bad = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        image_url_2: "not-a-url",
        video_url: "ftp://bad",
        image_file_2: "photo.jpg",
        video_file: "clip.mp4",
      },
      snapshot(),
      ctx(),
    );
    expect(bad.errors).toEqual(
      expect.arrayContaining([
        "image_url_2 must be an http(s) URL",
        "video_url must be an http(s) URL (or REMOVE to clear it)",
        'image_file_2 "photo.jpg" must be uploaded before import; select it in the Images step.',
        'video_file "clip.mp4" must be uploaded before import; select it in the Images step.',
      ]),
    );
  });

  it("maps legacy single-image columns to images 1 and 2", () => {
    const plan = planExistingSkuUpdate(
      {
        variant_sku: "SKU-1",
        image_url: "https://img.example/cover.jpg",
        variant_image_url: "https://img.example/variant.jpg",
      },
      snapshot(),
      ctx(),
    );
    expect(plan.errors).toEqual([]);
    expect(plan.productInput?.variants?.[0]?.images).toEqual([
      "https://img.example/cover.jpg",
      "https://img.example/variant.jpg",
    ]);
    expect(plan.productInput?.thumbnail).toBe("https://img.example/cover.jpg");
  });

  it("validates stock and channel", () => {
    const ok = planExistingSkuUpdate(
      { variant_sku: "SKU-1", stock_quantity: "25", channel: "b2c" },
      snapshot(),
      ctx(),
    );
    expect(ok.errors).toEqual([]);
    expect(ok.stockQuantity).toBe(25);

    const badStock = planExistingSkuUpdate(
      { variant_sku: "SKU-1", stock_quantity: "1.5" },
      snapshot(),
      ctx(),
    );
    expect(badStock.errors).toContain('stock_quantity "1.5" must be a whole number of 0 or more');
  });
});

describe("formatPartialUpdateFailure", () => {
  it("reports the failed step, rollback result and remaining committed steps", () => {
    expect(
      formatPartialUpdateFailure({
        failedStep: "B2C pricing",
        message: "price list locked",
        committedSteps: ["product/variant fields"],
        rollbackNote: "Seller transfer was rolled back.",
      }),
    ).toBe(
      "Update failed during B2C pricing: price list locked. Seller transfer was rolled back. Partial changes committed: product/variant fields. Review the product before retrying.",
    );
  });

  it("states when no earlier steps remained committed", () => {
    expect(
      formatPartialUpdateFailure({
        failedStep: "seller transfer",
        message: "reserved stock",
        committedSteps: [],
      }),
    ).toContain("No earlier steps remained committed.");
  });
});

describe("bulk update cell parsers", () => {
  it("parses GST inclusive flags and rejects nonsense", () => {
    expect(parseGstFlag("yes")).toEqual({ value: true, error: null });
    expect(parseGstFlag("NO")).toEqual({ value: false, error: null });
    expect(parseGstFlag("true")).toEqual({ value: true, error: null });
    expect(parseGstFlag("")).toEqual({ value: null, error: null });
    expect(parseGstFlag("maybe").error).toContain("must be yes or no");
  });

  it("parses specification and tag cells", () => {
    expect(parseSpecsCell("Material=PPR=grade|Length=3 m")).toEqual([
      { name: "Material", value: "PPR", unit: "grade" },
      { name: "Length", value: "3 m", unit: "" },
    ]);
    expect(parseTagsCell("plumbing; pipe ;")).toEqual(["plumbing", "pipe"]);
  });

  it("round-trips delimiters inside specifications and tags via escaping", () => {
    const specs = [
      { name: "Size=OD", value: "25|32", unit: "mm\\x" },
      { name: "Material", value: "PPR", unit: "" },
    ];
    const encodedSpecs = encodeSpecificationsCell(specs);
    expect(encodedSpecs).toContain("\\=");
    expect(encodedSpecs).toContain("\\|");
    expect(parseSpecsCell(encodedSpecs)).toEqual(specs);

    const tags = ["hot;water", "class\\A", "plain"];
    const encodedTags = encodeTagsCell(tags);
    expect(encodedTags).toContain("hot\\;water");
    expect(parseTagsCell(encodedTags)).toEqual(tags);
  });
});
