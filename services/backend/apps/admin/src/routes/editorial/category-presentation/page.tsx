import { Navigate, useSearchParams } from "react-router-dom";

/**
 * Old location. The page moved to Catalog → Category presentation, with the Categories module.
 * Any bookmark, document or saved link to this path keeps working: the query string (locale,
 * channel, view) is carried across unchanged.
 *
 * No route config: this path is deliberately absent from the navigation. The page it forwards to is
 * the one editors should see in the menu.
 */
export default function LegacyCategoryPresentationRedirect() {
  const [searchParams] = useSearchParams();
  const query = searchParams.toString();
  return <Navigate to={`/categories/presentation${query ? `?${query}` : ""}`} replace />;
}
