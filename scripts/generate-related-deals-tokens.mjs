#!/usr/bin/env node
/**
 * Generates the web CSS variables and Flutter constants for the related-deals
 * cart merchandising block from one source of truth.
 *
 * Usage: node scripts/generate-related-deals-tokens.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "packages/design-tokens/related-deals.json");
const tokens = JSON.parse(fs.readFileSync(source, "utf8"));

const kebab = (value) =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();

const cssValue = (group, key, value) => {
  if (Array.isArray(value)) {
    return `cubic-bezier(${value.join(", ")})`;
  }
  if (typeof value === "number") {
    if (group === "motion" && key.endsWith("Ms")) return `${value}ms`;
    if (group === "motion" && key === "peekOffset") return `${value}px`;
    if (group === "type" && key.endsWith("Size")) return `${value}px`;
    if (group === "layout" && /(Height|Width|Size|Overlap|Gap|Padding|Radius|Offset)/.test(key)) {
      return `${value}px`;
    }
    return `${value}`;
  }
  return value;
};

const cssVariable = (key) =>
  `--rd-${kebab(key.endsWith("Ms") ? key.slice(0, -2) : key)}`;

const cssLines = [
  "/* Generated from packages/design-tokens/related-deals.json. Do not edit. */",
  ":root {",
];
for (const [group, values] of Object.entries(tokens)) {
  for (const [key, value] of Object.entries(values)) {
    cssLines.push(
      `  ${cssVariable(key)}: ${cssValue(group, key, value)};`,
    );
  }
}
cssLines.push("}", "");

const cssPath = path.join(root, "apps/web/app/cart/related-deals.tokens.css");
fs.writeFileSync(cssPath, cssLines.join("\n"));

const dartType = (group, key, value) => {
  if (typeof value === "string" && value.startsWith("#")) {
    return "Color";
  }
  if (typeof value === "string" && value.startsWith("rgba")) {
    return "Color";
  }
  if (Array.isArray(value)) return "Cubic";
  if (typeof value === "number") {
    if (key.endsWith("Weight")) return "FontWeight";
    if (key.endsWith("Ms")) return "Duration";
    if (key === "expandCurve") return "Cubic";
    if (key === "cardTitleLineHeight" || key === "peekOffset") return "double";
    if (key.endsWith("Weight")) return "int";
    if (group === "type" && key.endsWith("Size")) return "double";
    if (["thumbMax", "cardTitleLines", "maxCards", "pulseCount"].includes(key)) {
      return "int";
    }
    return "double";
  }
  return "Object";
};

const dartValue = (key, value) => {
  if (typeof value === "string" && value.startsWith("#")) {
    return `Color(0xFF${value.slice(1).toUpperCase()})`;
  }
  if (typeof value === "string" && value.startsWith("rgba")) {
    const [r, g, b, a] = value
      .replace(/rgba?\(|\)/g, "")
      .split(",")
      .map((part) => part.trim());
    return `Color.fromRGBO(${r}, ${g}, ${b}, ${a})`;
  }
  if (Array.isArray(value)) {
    return `Cubic(${value.join(", ")})`;
  }
  if (typeof value === "number") {
    if (key.endsWith("Weight")) return `FontWeight.w${value}`;
    if (key.endsWith("Ms")) return `Duration(milliseconds: ${value})`;
    if (Number.isInteger(value)) return `${value}`;
    return `${value}`;
  }
  return "null";
};

const dartName = (key) => (key.endsWith("Ms") ? key.slice(0, -2) : key);

const dartLines = [
  "// Generated from packages/design-tokens/related-deals.json. Do not edit.",
  "// Run: node scripts/generate-related-deals-tokens.mjs",
  "",
  "import 'dart:ui' show Color, FontWeight;",
  "import 'package:flutter/animation.dart' show Cubic;",
  "",
  "/// Tokens for the cart related-deals merchandising block.",
  "abstract final class RelatedDealsTokens {",
];
for (const [group, values] of Object.entries(tokens)) {
  for (const [key, value] of Object.entries(values)) {
    dartLines.push(
      `  static const ${dartType(group, key, value)} ${dartName(key)} = ${dartValue(key, value)};`,
    );
  }
}
dartLines.push("}", "");

const dartPath = path.join(
  root,
  "apps/prototype_app/lib/theme/related_deals_tokens.dart",
);
fs.mkdirSync(path.dirname(dartPath), { recursive: true });
fs.writeFileSync(dartPath, dartLines.join("\n"));

console.log(`Wrote ${path.relative(root, cssPath)}`);
console.log(`Wrote ${path.relative(root, dartPath)}`);
