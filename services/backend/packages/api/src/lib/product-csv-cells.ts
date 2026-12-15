/**
 * Reversible CSV cell encoding for tags and specifications.
 *
 * Legacy cells without escapes stay valid: `plumbing;pipe` and `Material=PPR=grade|Length=3 m`
 * parse exactly as before. Backslash escapes delimiter characters inside values so a tag
 * containing `;` or a spec name/value/unit containing `|` or `=` round-trips through master
 * export and import without splitting.
 */

const ESCAPE = "\\";

function escapePart(value: string, delimiters: string): string {
  let out = "";
  for (const character of String(value ?? "")) {
    if (character === ESCAPE || delimiters.includes(character)) out += ESCAPE;
    out += character;
  }
  return out;
}

/** Splits on unescaped delimiter while keeping escape sequences for a later pass. */
function splitRawCell(raw: string, delimiter: string): string[] {
  const parts: string[] = [];
  let current = "";
  let escaping = false;
  for (const character of String(raw ?? "")) {
    if (escaping) {
      current += ESCAPE + character;
      escaping = false;
      continue;
    }
    if (character === ESCAPE) {
      escaping = true;
      continue;
    }
    if (character === delimiter) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (escaping) current += ESCAPE;
  parts.push(current);
  return parts;
}

function unescapePart(raw: string): string {
  let out = "";
  let escaping = false;
  for (const character of String(raw ?? "")) {
    if (escaping) {
      out += character;
      escaping = false;
      continue;
    }
    if (character === ESCAPE) {
      escaping = true;
      continue;
    }
    out += character;
  }
  if (escaping) out += ESCAPE;
  return out;
}

/** Splits on unescaped delimiter, unescaping `\x` to `x`. */
export function splitEscapedCell(raw: string, delimiter: string): string[] {
  return splitRawCell(raw, delimiter).map(unescapePart);
}

export function encodeTagsCell(tags: readonly string[] | null | undefined): string {
  return (tags ?? [])
    .map((tag) => String(tag ?? "").trim())
    .filter(Boolean)
    .map((tag) => escapePart(tag, ";"))
    .join(";");
}

export function decodeTagsCell(raw: string): string[] {
  return splitEscapedCell(raw, ";")
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function encodeSpecificationsCell(
  specs: Array<{ name?: string | null; value?: string | null; unit?: string | null }> | null | undefined,
): string {
  return (specs ?? [])
    .filter((spec) => String(spec.name ?? "").trim() && String(spec.value ?? "").trim())
    .map((spec) => {
      const name = String(spec.name ?? "").trim();
      const value = String(spec.value ?? "").trim();
      const unit = String(spec.unit ?? "").trim();
      const encodedName = escapePart(name, "|=");
      const encodedValue = escapePart(value, "|=");
      return unit
        ? `${encodedName}=${encodedValue}=${escapePart(unit, "|=")}`
        : `${encodedName}=${encodedValue}`;
    })
    .join("|");
}

export function decodeSpecificationsCell(
  raw: string,
): Array<{ name: string; value: string; unit: string }> {
  return splitRawCell(raw, "|")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name, value, unit] = splitRawCell(entry, "=").map((part) =>
        unescapePart(part).trim(),
      );
      return {
        name: String(name ?? ""),
        value: String(value ?? ""),
        unit: String(unit ?? ""),
      };
    })
    .filter((spec) => spec.name && spec.value);
}
