import type { Metadata } from "next";
import localFont from "next/font/local";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import {
  PILOT_SESSION_COOKIE,
  getMyContexts,
  getStorefrontPresentation,
  hasTradeRole,
} from "@/lib/experience-api";
import { getStorefrontLocale } from "@/lib/locale";
import { serializeJsonLd } from "@/lib/json-ld";
import { ChatDrawer } from "./components/chat-drawer";
import { CartConflictToast } from "./components/cart-conflict-toast";
import { SiteFooter, SiteHeader } from "./components/site-chrome";
import "./globals.css";
import "./cart/related-deals.tokens.css";

const inter = localFont({
  src: "./fonts/inter-var.woff2",
  variable: "--font-inter",
  display: "swap",
  weight: "100 900",
});

const outfit = localFont({
  src: "./fonts/outfit-var.woff2",
  variable: "--font-outfit",
  display: "swap",
  weight: "100 900",
});

const SITE_URL = "https://gobazarbee.com";
const SITE_NAME = "BazarBee";
const SITE_DESCRIPTION =
  "BazarBee is the storefront for home and business buyers — seeds, water pumps, irrigation pipes, roofing, cement and electricals, delivered to your doorstep.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} · Everything you need, delivered`,
    template: `%s · ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  category: "shopping",
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-image-preview": "large",
      "max-snippet": -1,
      "max-video-preview": -1,
    },
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: "/",
    siteName: SITE_NAME,
    title: `${SITE_NAME} · Everything you need, delivered`,
    description: SITE_DESCRIPTION,
    images: [
      {
        url: "/branding/banners/bazarbee-og.webp",
        width: 1200,
        height: 632,
        alt: "BazarBee — one app for home and trade",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} · Everything you need, delivered`,
    description: SITE_DESCRIPTION,
    images: ["/branding/banners/bazarbee-og.webp"],
  },
  icons: {
    icon: "/branding/bazarbee-icon-32.png",
    apple: "/branding/bazarbee-icon-192.png",
  },
};

const siteJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: `${SITE_URL}/branding/bazarbee-icon-512.png`,
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      description: SITE_DESCRIPTION,
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/search?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const token = (await cookies()).get(PILOT_SESSION_COOKIE)?.value;
  const locale = await getStorefrontLocale();
  const signedIn = Boolean(token);
  let hasTrade = false;
  if (token) {
    try {
      hasTrade = hasTradeRole(await getMyContexts(token));
    } catch {
      // The header stays usable if the role projection is temporarily unavailable.
    }
  }
  let categories: Array<{ id: string; label: string; slug: string }> = [];
  try {
    const presentation = await getStorefrontPresentation("b2c", locale);
    categories = presentation.categories.map((category) => ({
      id: category.category_id,
      label: category.label,
      slug: category.slug,
      iconKey: category.icon_key,
    }));
  } catch {
    // The rail is optional; the rest of the storefront still renders without it.
  }
  return (
    <html lang={locale} className={`${inter.variable} ${outfit.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <SiteHeader signedIn={signedIn} hasTrade={hasTrade} categories={categories} locale={locale} />
        <main className="container" id="main">
          {children}
        </main>
        <ChatDrawer signedIn={signedIn} />
        <CartConflictToast />
        <SiteFooter categories={categories} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(siteJsonLd) }}
        />
      </body>
    </html>
  );
}
