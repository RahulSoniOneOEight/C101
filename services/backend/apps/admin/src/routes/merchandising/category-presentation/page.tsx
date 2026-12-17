import { Navigate, useSearchParams } from "react-router-dom";

/**
 * Old location. Category presentation now lives under Catalog → Category presentation with the
 * Categories module (`/categories/presentation`). Any bookmark, document or saved link to this
 * path keeps working: the query string (locale, channel, view) is carried across unchanged.
 *
 * No route config: this path is deliberately absent from the navigation.
 */
export default function LegacyMerchandisingCategoryPresentationRedirect() {
  const [searchParams] = useSearchParams();
  const query = searchParams.toString();
  return <Navigate to={`/categories/presentation${query ? `?${query}` : ""}`} replace />;
}
