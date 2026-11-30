import { Navigate } from "react-router-dom";

/**
 * Old top-level route. Delivery rates now live in Settings; keep this entry
 * point so old bookmarks and links continue to work.
 */
export default function DeliveryRatesRedirect() {
  return <Navigate to="/settings/delivery-rates" replace />;
}
