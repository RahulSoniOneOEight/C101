import { describe, expect, test } from "bun:test";
import { uploadsToDiscard } from "../src/lib/product-image-cleanup";

/** One upload per unique lowercase filename, as both CSV pages build it. */
function uploads(entries: Array<[string, string]>): Map<string, { id: string }> {
  return new Map(entries.map(([key, id]) => [key, { id }]));
}

function keysByRow(entries: Array<[number, string[]]>): Map<number, Set<string>> {
  return new Map(entries.map(([row, keys]) => [row, new Set(keys)]));
}

describe("uploadsToDiscard — bulk image update (updated / failed)", () => {
  const IMAGE_UPDATE = { successStatuses: ["updated"] as const };

  test("keeps a shared upload when a failed row references the same file as an updated row", () => {
    // Regression: cleanup used to compare failed-row SKUs against updated SKUs,
    // so this shared upload was deleted while the updated product still used it.
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([["shared.png", "up_1"]]),
        keysByRow: keysByRow([
          [2, ["shared.png"]],
          [3, ["shared.png"]],
        ]),
        results: [
          { row: 2, status: "updated" },
          { row: 3, status: "failed" },
        ],
        ...IMAGE_UPDATE,
      }),
    ).toEqual([]);
  });

  test("discards uploads referenced only by failed rows", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([
          ["kept.png", "up_1"],
          ["orphan.png", "up_2"],
        ]),
        keysByRow: keysByRow([
          [2, ["kept.png"]],
          [3, ["orphan.png"]],
        ]),
        results: [
          { row: 2, status: "updated" },
          { row: 3, status: "failed" },
        ],
        ...IMAGE_UPDATE,
      }),
    ).toEqual(["up_2"]);
  });

  test("keeps every upload when all rows updated, and discards all when none did", () => {
    const input = {
      uploadsByKey: uploads([
        ["one.png", "up_1"],
        ["two.png", "up_2"],
      ]),
      keysByRow: keysByRow([
        [2, ["one.png"]],
        [3, ["two.png"]],
      ]),
      ...IMAGE_UPDATE,
    };
    expect(
      uploadsToDiscard({
        ...input,
        results: [
          { row: 2, status: "updated" },
          { row: 3, status: "updated" },
        ],
      }),
    ).toEqual([]);
    expect(
      uploadsToDiscard({
        ...input,
        results: [
          { row: 2, status: "failed" },
          { row: 3, status: "failed" },
        ],
      }),
    ).toEqual(["up_1", "up_2"]);
    expect(uploadsToDiscard({ ...input, results: [] })).toEqual(["up_1", "up_2"]);
  });

  test("decides by CSV row number even when result rows arrive out of order", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([
          ["first.png", "up_1"],
          ["second.png", "up_2"],
        ]),
        keysByRow: keysByRow([
          [2, ["first.png"]],
          [3, ["second.png"]],
        ]),
        results: [
          { row: 3, status: "failed" },
          { row: 2, status: "updated" },
        ],
        ...IMAGE_UPDATE,
      }),
    ).toEqual(["up_2"]);
  });
});

describe("uploadsToDiscard — product import (created / ready / failed)", () => {
  const IMPORT = { successStatuses: ["created"] as const };

  test("keeps both main and variant uploads of a created row, discards unused ones", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([
          ["main.png", "up_1"],
          ["variant.png", "up_2"],
          ["orphan.png", "up_3"],
          ["shared.png", "up_4"],
        ]),
        keysByRow: keysByRow([
          [2, ["main.png", "variant.png"]],
          [3, ["shared.png"]],
          [4, ["orphan.png"]],
          [5, ["shared.png"]],
        ]),
        results: [
          { row: 2, status: "created" },
          { row: 3, status: "ready" },
          { row: 4, status: "failed" },
          { row: 5, status: "failed" },
        ],
        ...IMPORT,
      }),
    ).toEqual(["up_3", "up_4"]);
  });

  test("keeps a shared upload referenced by a created row and a failed row", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([["shared.png", "up_1"]]),
        keysByRow: keysByRow([
          [2, ["shared.png"]],
          [3, ["shared.png"]],
        ]),
        results: [
          { row: 2, status: "created" },
          { row: 3, status: "failed" },
        ],
        ...IMPORT,
      }),
    ).toEqual([]);
  });

  test("keeps uploads for a failed apply row whose media may already be committed", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([
          ["saved.png", "up_1"],
          ["clean-fail.png", "up_2"],
        ]),
        keysByRow: keysByRow([
          [2, ["saved.png"]],
          [3, ["clean-fail.png"]],
        ]),
        results: [
          { row: 2, status: "failed", media_committed: true },
          { row: 3, status: "failed" },
        ],
        ...IMPORT,
      }),
    ).toEqual(["up_2"]);
  });

  test("a row that did not create anything (ready) does not keep its upload", () => {
    expect(
      uploadsToDiscard({
        uploadsByKey: uploads([
          ["only-ready.png", "up_1"],
          ["created.png", "up_2"],
        ]),
        keysByRow: keysByRow([
          [2, ["only-ready.png"]],
          [3, ["created.png"]],
        ]),
        results: [
          { row: 2, status: "ready" },
          { row: 3, status: "created" },
        ],
        ...IMPORT,
      }),
    ).toEqual(["up_1"]);
  });
});
