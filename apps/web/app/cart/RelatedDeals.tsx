"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { addToCart, announceCartConflict, type CartItem } from "@/lib/cart";
import type { StorefrontLocale } from "@/lib/locale-shared";
import {
  fetchRelatedDeals,
  inr,
  type RelatedDeal,
  type RelatedDealsResponse,
} from "./related-deals";
import styles from "./RelatedDeals.module.css";

const SESSION_OPEN_PREFIX = "rd-open-";
const SESSION_SHIMMERED = "rd-shimmered";
const SESSION_ADDED_PREFIX = "rd-added-";
const SESSION_DATA_PREFIX = "rd-data-";

interface RelatedDealsCopy {
  title: string;
  deals: (count: number, max: string) => string;
  save: (value: string) => string;
  add: string;
  added: string;
  sectionLabel: (title: string) => string;
  addLabel: (title: string) => string;
  addedLabel: (title: string) => string;
  previous: string;
  more: string;
  discount: (pct: number) => string;
}

const COPY: Record<StorefrontLocale, RelatedDealsCopy> = {
  "en-IN": {
    title: "Related deals",
    deals: (count, max) => `${count} deals · save up to ${max}`,
    save: (value) => `Save ${value}`,
    add: "+ Add",
    added: "✓ Added",
    sectionLabel: (title) => `Related deals for ${title}`,
    addLabel: (title) => `Add ${title} to cart`,
    addedLabel: (title) => `${title} added`,
    previous: "Previous related deals",
    more: "More related deals",
    discount: (pct) => `${pct}% off`,
  },
  "hi-IN": {
    title: "संबंधित ऑफ़र",
    deals: (count, max) => `${count} ऑफ़र · ${max} तक बचत`,
    save: (value) => `${value} बचत`,
    add: "+ जोड़ें",
    added: "✓ जोड़ा गया",
    sectionLabel: (title) => `${title} के लिए संबंधित ऑफ़र`,
    addLabel: (title) => `${title} को कार्ट में जोड़ें`,
    addedLabel: (title) => `${title} जोड़ा गया`,
    previous: "पिछले संबंधित ऑफ़र",
    more: "और संबंधित ऑफ़र",
    discount: (pct) => `${pct}% छूट`,
  },
};

function openKey(lineId: string): string {
  return `${SESSION_OPEN_PREFIX}${lineId}`;
}

function track(event: string, detail: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("bazarbee:analytics", {
      detail: { event, ...detail },
    }),
  );
}

function Chevron() {
  return (
    <svg
      className={styles.chevron}
      viewBox="0 0 24 24"
      width="18"
      height="18"
      aria-hidden="true"
    >
      <path
        d="m6 9 6 6 6-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Sparkle() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        d="M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18l-1.8-5.4L4.7 10.8 10.2 9Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function RelatedDealCard({
  deal,
  index,
  added,
  copy,
  onAdd,
}: {
  deal: RelatedDeal;
  index: number;
  added: boolean;
  copy: RelatedDealsCopy;
  onAdd: (deal: RelatedDeal) => void;
}) {
  return (
    <article
      className={styles.card}
      role="listitem"
      style={{ "--i": index } as React.CSSProperties}
    >
      <Link
        className={styles.media}
        href={`/products/${encodeURIComponent(deal.productId)}`}
      >
        {deal.imageUrl ? (
          <img
            src={deal.imageUrl}
            alt=""
            width={72}
            height={72}
            loading="lazy"
          />
        ) : null}
        {deal.discountPct > 0 ? (
          <span className={styles.tag}>
            {copy.discount(deal.discountPct)}
          </span>
        ) : null}
      </Link>
      <p className={styles.relation}>{deal.relationLabel}</p>
      <Link
        className={styles.name}
        href={`/products/${encodeURIComponent(deal.productId)}`}
      >
        {deal.title}
      </Link>
      <p className={styles.price}>
        {inr(deal.price)}
        {deal.mrp > deal.price ? <s>{inr(deal.mrp)}</s> : null}
      </p>
      <p className={styles.save}>
        {deal.saving > 0 ? copy.save(inr(deal.saving)) : " "}
      </p>
      <button
        type="button"
        className={styles.add}
        data-done={added}
        disabled={!deal.inStock || added}
        onClick={() => onAdd(deal)}
        aria-label={
          added ? copy.addedLabel(deal.title) : copy.addLabel(deal.title)
        }
      >
        {added ? copy.added : copy.add}
      </button>
    </article>
  );
}

export function RelatedDeals({
  item,
  cartSize,
  cartProductIds,
  locale,
}: {
  item: CartItem;
  cartSize: number;
  cartProductIds: Set<string>;
  locale: StorefrontLocale;
}) {
  const rootRef = useRef<HTMLElement | null>(null);
  const laneRef = useRef<HTMLDivElement | null>(null);
  const shimmerTimer = useRef<number | null>(null);
  const collapseOpenTimer = useRef<number | null>(null);
  const collapseDoneTimer = useRef<number | null>(null);
  const openRef = useRef(false);
  const initialized = useRef(false);
  const lineRef = useRef({ item, cartSize, cartProductIds, locale });
  lineRef.current = { item, cartSize, cartProductIds, locale };
  const [data, setData] = useState<RelatedDealsResponse | null>(null);
  const [resolved, setResolved] = useState(false);
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [shine, setShine] = useState(false);
  const [peek, setPeek] = useState(false);
  const [added, setAdded] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const saved = window.sessionStorage.getItem(
        `${SESSION_ADDED_PREFIX}${item.offerId}`,
      );
      return new Set(saved ? (JSON.parse(saved) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const laneId = `rd-lane-${item.offerId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  openRef.current = open;

  // Fetch the server contract only once the block is near the viewport.
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    if (initialized.current) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        initialized.current = true;
        void (async () => {
          const cacheKey = `${SESSION_DATA_PREFIX}${item.offerId}`;
          const cached = window.sessionStorage.getItem(cacheKey);
          let next: RelatedDealsResponse | null = null;
          if (cached !== null) {
            try {
              next = JSON.parse(cached) as RelatedDealsResponse | null;
            } catch {
              next = null;
            }
          } else {
            const current = lineRef.current;
            next = await fetchRelatedDeals(current.item, {
              cartSize: current.cartSize,
              cartProductIds: current.cartProductIds,
              locale: current.locale,
            });
            window.sessionStorage.setItem(cacheKey, JSON.stringify(next));
          }
          if (cancelled) return;
          setResolved(true);
          setData(next);
          if (!next) return;
          const saved = window.sessionStorage.getItem(openKey(item.offerId));
          const shouldOpen =
            saved !== null ? saved === "1" : next.autoExpand;
          setOpen(shouldOpen);
          if (
            !shouldOpen &&
            !window.sessionStorage.getItem(SESSION_SHIMMERED)
          ) {
            window.sessionStorage.setItem(SESSION_SHIMMERED, "1");
            shimmerTimer.current = window.setTimeout(() => {
              if (openRef.current) return;
              setShine(true);
            }, 600);
          }
        })();
      },
      { threshold: 0.5, rootMargin: "200px 0px" },
    );
    observer.observe(element);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [item.offerId]);

  useEffect(
    () => () => {
      if (shimmerTimer.current !== null) {
        window.clearTimeout(shimmerTimer.current);
      }
      if (collapseOpenTimer.current !== null) {
        window.clearTimeout(collapseOpenTimer.current);
      }
      if (collapseDoneTimer.current !== null) {
        window.clearTimeout(collapseDoneTimer.current);
      }
    },
    [],
  );

  // One gentle nudge when the lane opens and the user has not scrolled it.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if ((laneRef.current?.scrollLeft ?? 0) === 0) setPeek(true);
    }, 1400);
    return () => window.clearTimeout(timer);
  }, [open]);

  const toggle = () => {
    if (closing) return;
    if (open) {
      setClosing(true);
      setPeek(false);
      window.sessionStorage.setItem(openKey(item.offerId), "0");
      track("rd_collapse", { lineId: item.offerId });
      collapseOpenTimer.current = window.setTimeout(() => {
        setOpen(false);
      }, 150);
      collapseDoneTimer.current = window.setTimeout(() => {
        setClosing(false);
      }, 350);
    } else {
      if (collapseOpenTimer.current !== null) {
        window.clearTimeout(collapseOpenTimer.current);
      }
      if (collapseDoneTimer.current !== null) {
        window.clearTimeout(collapseDoneTimer.current);
      }
      setClosing(false);
      setOpen(true);
      window.sessionStorage.setItem(openKey(item.offerId), "1");
      track("rd_expand", { lineId: item.offerId });
    }
  };

  const add = (deal: RelatedDeal) => {
    const result = addToCart(
      {
        productId: deal.productId,
        offerId: deal.offerId,
        sku: deal.sku,
        title: deal.title,
        seller: deal.seller,
        priceMinor: deal.price * 100,
        currency: "INR",
        image: deal.imageUrl,
      },
      1,
    );
    if (!result.ok) {
      announceCartConflict(result);
      return;
    }
    setAdded((current) => {
      const next = new Set(current).add(deal.offerId);
      window.sessionStorage.setItem(
        `${SESSION_ADDED_PREFIX}${item.offerId}`,
        JSON.stringify([...next]),
      );
      return next;
    });
    track("rd_add", {
      lineId: item.offerId,
      offerId: deal.offerId,
      relation: deal.relation,
    });
  };

  if (resolved && (!data || data.deals.length < 2)) return null;

  if (!data) {
    return (
      <section ref={rootRef} className={styles.block} aria-hidden="true">
        <div className={styles.skeleton}>
          <span className={styles.skeletonIcon} />
          <span className={styles.skeletonTitle} />
          <span className={styles.skeletonThumb} />
          <span className={styles.skeletonThumb} />
          <span className={styles.skeletonThumb} />
        </div>
      </section>
    );
  }

  const copy = COPY[locale] ?? COPY["en-IN"];
  const thumbs = data.deals.slice(0, 3);

  return (
    <section
      ref={rootRef}
      className={styles.block}
      data-open={open}
      aria-label={copy.sectionLabel(item.title)}
    >
      <button
        type="button"
        className={`${styles.header}${shine ? ` ${styles.shine}` : ""}`}
        aria-expanded={open}
        aria-controls={laneId}
        onClick={toggle}
      >
        <span className={`${styles.spark}${shine ? ` ${styles.pulse}` : ""}`}>
          <Sparkle />
        </span>
        <span className={styles.titles}>
          <span className={styles.title}>{copy.title}</span>
          <span className={styles.subtitle}>
            {copy.deals(data.deals.length, inr(data.maxSaving))}
          </span>
        </span>
        <span className={styles.thumbs} aria-hidden="true">
          {thumbs.map((deal) =>
            deal.imageUrl ? (
              <img
                key={deal.offerId}
                className={styles.thumb}
                src={deal.imageUrl}
                alt=""
              />
            ) : null,
          )}
        </span>
        <Chevron />
      </button>

      <div className={styles.collapse}>
        <div
          className={`${styles.collapseInner}${closing ? ` ${styles.closing}` : ""}`}
        >
          <div className={styles.laneWrap}>
            <div
              id={laneId}
              ref={laneRef}
              className={`${styles.lane}${peek ? ` ${styles.peek}` : ""}`}
              role="list"
              onAnimationEnd={() => setPeek(false)}
            >
              {data.deals.map((deal, index) => (
                <RelatedDealCard
                  key={deal.offerId}
                  deal={deal}
                  index={index}
                  added={added.has(deal.offerId)}
                  copy={copy}
                  onAdd={add}
                />
              ))}
            </div>
            <button
              type="button"
              className={`${styles.arrow} ${styles.arrowPrev}`}
              aria-label={copy.previous}
              onClick={() =>
                laneRef.current?.scrollBy({ left: -236, behavior: "smooth" })
              }
            >
              ‹
            </button>
            <button
              type="button"
              className={`${styles.arrow} ${styles.arrowNext}`}
              aria-label={copy.more}
              onClick={() =>
                laneRef.current?.scrollBy({ left: 236, behavior: "smooth" })
              }
            >
              ›
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
