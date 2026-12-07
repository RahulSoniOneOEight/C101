import { Button, Container, Heading, Select, Text } from "@medusajs/ui";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";

declare const __BACKEND_URL__: string;

const backend = __BACKEND_URL__.replace(/\/$/, "");

/**
 * Which store an order belongs to.
 *
 * The link is written during checkout, where the cart carries the seller. An order created in the
 * admin — a draft order converted here — has no cart and therefore no store, and the orders list
 * says "0 stores" for it. It cannot be guessed: the same variant can be offered by several sellers.
 *
 * This asks, once, and writes the same link the checkout path writes. Until a store is chosen the
 * order is still usable; only the store column and the seller payout depend on it.
 */

type SellerLink = {
  order_id: string;
  seller_ids: string[];
  sellers: Array<{ id: string; name: string }>;
};

type SellerList = { sellers: Array<{ id: string; name: string }> };

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(`${backend}${path}`, { credentials: "include" });
  if (!response.ok) {
    throw new Error(`${path} failed (${response.status})`);
  }
  return (await response.json()) as T;
}

function OrderStoreAssignmentWidget() {
  const { id } = useParams() as { id?: string };
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<string>("");

  const link = useQuery({
    queryKey: ["buildkart", "order-seller", id],
    queryFn: () => readJson<SellerLink>(`/admin/buildkart/orders/${id}/seller`),
    enabled: Boolean(id),
  });

  const sellers = useQuery({
    queryKey: ["buildkart", "sellers"],
    queryFn: () => readJson<SellerList>("/admin/buildkart/sellers"),
  });

  const save = useMutation({
    mutationFn: async (sellerId: string) => {
      const response = await fetch(`${backend}/admin/buildkart/orders/${id}/seller`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seller_id: sellerId }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { message?: string };
        throw new Error(body.message ?? `Save failed (${response.status})`);
      }
      return (await response.json()) as { seller_id: string };
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "order-seller", id] });
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "order-channels"] });
    },
  });

  if (!id) return null;

  const current = link.data?.sellers?.[0];
  const options = sellers.data?.sellers ?? [];

  return (
    <Container className="p-0">
      <div className="flex flex-col gap-3 px-6 py-4">
        <div>
          <Heading level="h2">Seller</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            {current
              ? `This order belongs to ${current.name}.`
              : "No seller is attached. Orders created in the admin have no cart, so nothing recorded which seller they belong to — the orders list shows 0 sellers until one is chosen."}
          </Text>
        </div>

        {link.isError ? (
          <Text size="small" className="text-ui-fg-error">
            Could not read the seller for this order. Reload the page to try again.
          </Text>
        ) : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Select value={selected} onValueChange={setSelected}>
            <Select.Trigger className="sm:max-w-xs">
              <Select.Value placeholder={current ? current.name : "Choose a seller"} />
            </Select.Trigger>
            <Select.Content>
              {options.map((seller) => (
                <Select.Item key={seller.id} value={seller.id}>
                  {seller.name}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          <Button
            size="small"
            disabled={!selected || save.isPending || selected === current?.id}
            onClick={() => save.mutate(selected)}
          >
            {save.isPending ? "Saving…" : "Attach seller"}
          </Button>
        </div>

        {save.isError ? (
          <Text size="small" className="text-ui-fg-error">
            {(save.error as Error).message}
          </Text>
        ) : null}
        {save.isSuccess ? (
          <Text size="small" className="text-ui-fg-subtle">
            Seller updated. The orders list now counts this order against that seller.
          </Text>
        ) : null}
      </div>
    </Container>
  );
}

export const config = defineWidgetConfig({
  zone: "orders.detail.main.before",
});

export default OrderStoreAssignmentWidget;
