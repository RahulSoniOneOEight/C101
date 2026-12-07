import { Button, Container, Heading, Input, StatusBadge, Text } from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

declare const __BACKEND_URL__: string;

const backend = __BACKEND_URL__.replace(/\/$/, "");

/**
 * "Start with the job" chips, edited here instead of in code.
 *
 * Two things made the old arrangement fail: every change needed a deploy, and a chip pointing at a
 * deleted aisle failed silently — the storefront search falls back to the whole catalogue, so the
 * chip looks like it works. Saving is therefore validated server-side against the live aisle list:
 * an unknown or empty aisle is refused, and the reason is shown here.
 */

type Prompt = {
  id: string;
  label: string;
  category_slug: string;
  hint: string;
  keywords: string[];
  rank: number;
  visible: boolean;
};

type Category = { handle: string; name: string; count: number };

type Payload = { prompts: Prompt[]; defaults: Prompt[]; categories: Category[] };

const EMPTY: Prompt = {
  id: "",
  label: "",
  category_slug: "",
  hint: "",
  keywords: [],
  rank: 0,
  visible: true,
};

export const config: RouteConfig = {
  label: "Job prompts",
  nested: "/merchandising",
  rank: 4,
};

async function readPayload(): Promise<Payload> {
  const response = await fetch(`${backend}/admin/buildkart/job-prompts`, { credentials: "include" });
  if (!response.ok) throw new Error(`Could not load job prompts (${response.status})`);
  return (await response.json()) as Payload;
}

export default function JobPromptsPage() {
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Prompt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const data = useQuery({ queryKey: ["buildkart", "job-prompts"], queryFn: readPayload });

  useEffect(() => {
    if (!data.data) return;
    const initial = data.data.prompts.length > 0 ? data.data.prompts : data.data.defaults;
    setRows(initial.map((row, index) => ({ ...row, rank: (index + 1) * 10 })));
  }, [data.data]);

  const categories = data.data?.categories ?? [];
  const countBySlug = new Map(categories.map((category) => [category.handle, category.count]));

  const save = useMutation({
    mutationFn: async (prompts: Prompt[]) => {
      const response = await fetch(`${backend}/admin/buildkart/job-prompts`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompts }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        message?: string;
        detail?: string;
        errors?: string[];
      };
      if (!response.ok) {
        throw new Error((body.errors ?? [body.detail ?? body.message ?? "Save failed"]).join(" "));
      }
      return body;
    },
    onSuccess: async () => {
      setError(null);
      setSaved(true);
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "job-prompts"] });
    },
    onError: (failure: Error) => {
      setSaved(false);
      setError(failure.message);
    },
  });

  const update = (index: number, patch: Partial<Prompt>) => {
    setSaved(false);
    setRows((current) =>
      current.map((row, position) => (position === index ? { ...row, ...patch } : row)),
    );
  };

  const move = (index: number, direction: -1 | 1) => {
    setSaved(false);
    setRows((current) => {
      const next = [...current];
      const target = index + direction;
      if (target < 0 || target >= next.length) return current;
      [next[index], next[target]] = [next[target], next[index]];
      return next.map((row, position) => ({ ...row, rank: (position + 1) * 10 }));
    });
  };

  const remove = (index: number) => {
    setSaved(false);
    setRows((current) => current.filter((_, position) => position !== index));
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Job prompts</Heading>
              <StatusBadge color="grey">{rows.length} shown</StatusBadge>
            </div>
            <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
              The chips under <strong>Start with the job</strong> on the storefront home page. Each
              one opens the aisle you pick here; the aisle must exist and hold products, otherwise
              saving is refused. Changes appear on the storefront within a minute.
            </Text>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                setSaved(false);
                setRows((current) => [
                  ...current,
                  { ...EMPTY, id: `job-${Date.now()}`, rank: (current.length + 1) * 10 },
                ]);
              }}
              disabled={rows.length >= 8}
            >
              Add prompt
            </Button>
            <Button
              size="small"
              onClick={() => save.mutate(rows)}
              isLoading={save.isPending}
              disabled={rows.length === 0}
            >
              Save
            </Button>
          </div>
        </div>

        {error ? (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-error">
              {error}
            </Text>
          </div>
        ) : null}
        {saved ? (
          <div className="px-6 py-4">
            <Text size="small" className="text-ui-fg-subtle">
              Saved. The storefront picks this up within a minute.
            </Text>
          </div>
        ) : null}

        {data.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading prompts…
          </Text>
        ) : data.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            Could not load the prompts. Reload the page to try again.
          </Text>
        ) : (
          <div className="flex flex-col divide-y">
            {rows.map((row, index) => {
              const stock = row.category_slug ? countBySlug.get(row.category_slug) : undefined;
              return (
                <div key={row.id || index} className="flex flex-col gap-3 px-6 py-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Text size="small" weight="plus">
                      Prompt {index + 1}
                    </Text>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-2 text-xs text-ui-fg-subtle">
                        <input
                          type="checkbox"
                          checked={row.visible}
                          onChange={(event) => update(index, { visible: event.target.checked })}
                        />
                        Shown
                      </label>
                      <Button size="small" variant="secondary" onClick={() => move(index, -1)}>
                        Up
                      </Button>
                      <Button size="small" variant="secondary" onClick={() => move(index, 1)}>
                        Down
                      </Button>
                      <Button size="small" variant="secondary" onClick={() => remove(index)}>
                        Remove
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-3 md:grid-cols-2">
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-ui-fg-subtle">Chip label</span>
                      <Input
                        value={row.label}
                        maxLength={42}
                        onChange={(event) => update(index, { label: event.target.value })}
                        placeholder="Replace a pump"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-xs text-ui-fg-subtle">
                        Aisle {stock === undefined ? "" : `· ${stock} product${stock === 1 ? "" : "s"}`}
                      </span>
                      <select
                        className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm"
                        value={row.category_slug}
                        onChange={(event) => update(index, { category_slug: event.target.value })}
                      >
                        <option value="">Choose an aisle…</option>
                        {categories.map((category) => (
                          <option key={category.handle} value={category.handle}>
                            {category.name} ({category.count})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 md:col-span-2">
                      <span className="text-xs text-ui-fg-subtle">Hint shown on the results page</span>
                      <Input
                        value={row.hint}
                        maxLength={140}
                        onChange={(event) => update(index, { hint: event.target.value })}
                        placeholder="Pumps, motors and spares for water supply."
                      />
                    </label>
                    <label className="flex flex-col gap-1 md:col-span-2">
                      <span className="text-xs text-ui-fg-subtle">
                        Search words (comma separated) — typing one of these in search opens the same
                        aisle
                      </span>
                      <Input
                        value={row.keywords.join(", ")}
                        onChange={(event) =>
                          update(index, {
                            keywords: event.target.value
                              .split(",")
                              .map((word) => word.trim())
                              .filter(Boolean),
                          })
                        }
                        placeholder="pump, motor, borewell"
                      />
                    </label>
                  </div>

                  {stock === 0 ? (
                    <Text size="xsmall" className="text-ui-fg-error">
                      This aisle has no products right now. Saving will be refused until it does.
                    </Text>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        <div className="flex flex-col gap-2 px-6 py-5">
          <Text size="small" weight="plus">
            Preview
          </Text>
          <div className="flex flex-wrap gap-2">
            {rows
              .filter((row) => row.visible && row.label.trim())
              .map((row, index) => (
                <span
                  key={`${row.id}-${index}`}
                  className="inline-flex items-center gap-2 rounded-full border border-ui-border-base px-3 py-1 text-sm"
                >
                  <span aria-hidden="true">✦</span>
                  {row.label}
                </span>
              ))}
            {rows.filter((row) => row.visible && row.label.trim()).length === 0 ? (
              <Text size="small" className="text-ui-fg-subtle">
                No prompts will be shown.
              </Text>
            ) : null}
          </div>
          <Text size="xsmall" className="text-ui-fg-subtle">
            The storefront shows these under “Start with the job”. A hidden prompt keeps its aisle
            and keywords but is not displayed.
          </Text>
          <Text size="xsmall" className="text-ui-fg-subtle">
            <Link to="/merchandising/storefront-layouts" className="text-ui-fg-interactive">
              Storefront layouts
            </Link>{" "}
            control the product rails further down the same page.
          </Text>
        </div>
      </Container>
    </SingleColumnPage>
  );
}
