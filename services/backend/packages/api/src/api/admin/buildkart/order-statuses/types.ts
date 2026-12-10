export interface AdminOrderStatusCustomer {
  name: string | null;
  email: string | null;
  id: string | null;
}

export interface AdminOrderStatusDestination {
  city: string | null;
  region: string | null;
  country_code: string | null;
  postal_code: string | null;
}

export interface AdminOrderStatusPayment {
  mode: string | null;
  status: string | null;
  expected_minor: number | null;
  collected_minor: number | null;
}

export interface AdminOrderStatus {
  order_id: string;
  order_number: string;
  medusa_order_group_id: string | null;
  owner_user_id: string | null;
  created_at: string;
  customer: AdminOrderStatusCustomer;
  destination: AdminOrderStatusDestination | null;
  total_minor: number | null;
  currency_code: string;
  item_count: number;
  seller_count: number;
  payment: AdminOrderStatusPayment;
  fulfillment_status: string;
  delivery_status: string;
  return_status: string;
  shipment_statuses: string[];
  shipment_count: number;
  latest_shipment_update: string | null;
  return_statuses: string[];
  return_count: number;
  latest_return_update: string | null;
  latest_update: string;
}

export interface AdminOrderStatusSummary {
  all: number;
  needs_action: number;
  in_transit: number;
  delivered: number;
  returns: number;
  exceptions: number;
  unlinked: number;
}

export interface AdminOrderStatusListResponse {
  items: AdminOrderStatus[];
  count: number;
  total: number;
  limit: number;
  offset: number;
  summary: AdminOrderStatusSummary;
  environment: string;
  test_data: boolean;
  logistics_mode: "simulated" | "provider";
  correlation_id: string;
}
