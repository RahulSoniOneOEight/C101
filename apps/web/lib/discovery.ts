/**
 * Guided discovery prompts for the web storefront.
 *
 * The Flutter app introduces shopping with household tasks ("Paint a room"); the web store uses
 * the same shape and resolves each prompt to a real catalogue aisle. The mapping is deterministic
 * on purpose: staging has no generative search service, so the UI never pretends to invent an
 * answer. It shows the closest stocked aisle and the shopper can refine from there.
 *
 * The slugs below are the live B2C aisles as of 2026-12-08, taken from the category tree the
 * storefront serves (building-materials, electrical-capacitors, seeds-&-fertilizers,
 * irrigation-pipes, water-pumps-&-motors, tools-&-lubricants). A prompt whose slug does not exist
 * does not fail loudly — the search page silently falls back to the whole catalogue — so a stale
 * label looks like a working chip that simply ignores the shopper. Keep these in step with the
 * catalogue; products-in-category counts are checked by the home QC.
 */
export interface GuidedPrompt {
  label: string;
  categorySlug: string;
  query: string;
  hint: string;
  keywords: string[];
}

export const GUIDED_PROMPTS: GuidedPrompt[] = [
  {
    label: "Sow and feed a crop",
    categorySlug: "seeds-&-fertilizers",
    query: "",
    hint: "Seeds, fertilizer and crop care for the season.",
    keywords: ["seed", "sow", "crop", "fertil", "urea", "dap", "manure"],
  },
  {
    label: "Water the field",
    categorySlug: "irrigation-pipes",
    query: "",
    hint: "Pipes, fittings and sprinklers for watering.",
    keywords: ["water", "irrigat", "pipe", "drip", "sprinkler", "hdpe"],
  },
  {
    label: "Replace a pump",
    categorySlug: "water-pumps-&-motors",
    query: "",
    hint: "Pumps, motors and spares for water supply.",
    keywords: ["pump", "motor", "borewell", "submersible", "monoblock"],
  },
  {
    label: "Fix a roof or wall",
    categorySlug: "building-materials",
    query: "",
    hint: "Cement, roofing sheets and blocks for repairs.",
    keywords: ["roof", "wall", "cement", "sheet", "plaster", "build"],
  },
];

/**
 * Resolve a free-text task to a guided prompt. Exact label matches win; otherwise a keyword match
 * is used. Returns null when the text is ordinary product search, so callers fall back to the
 * regular query path.
 */
export function resolveGuidedPrompt(input: string): GuidedPrompt | null {
  const value = input.trim().toLowerCase();
  if (!value) return null;
  const exact = GUIDED_PROMPTS.find((prompt) => prompt.label.toLowerCase() === value);
  if (exact) return exact;
  return (
    GUIDED_PROMPTS.find((prompt) =>
      prompt.keywords.some((keyword) => value.includes(keyword)),
    ) ?? null
  );
}

export function guidedSearchHref(prompt: GuidedPrompt): string {
  const params = new URLSearchParams({ mode: "guided", q: prompt.label });
  return `/search?${params.toString()}`;
}
