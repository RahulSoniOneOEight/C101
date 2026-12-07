/**
 * The admin's route error page said only "An unexpected error occurred while rendering this page."
 *
 * That is true and useless: it names no cause, offers no retry, and leaves the operator with a
 * blank page and a reload button in the browser chrome. During the Users-page incident it cost
 * hours because the actual failure — a null metadata column — never reached the screen.
 *
 * This patch rewrites the packaged ErrorBoundary so it shows the status and the underlying message,
 * offers "Try again", and links back to the dashboard. It runs during the image build, after
 * `bun install`; if Mercur restructures the bundle it fails loudly instead of shipping silently.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function resolveBundle() {
  try {
    const pkg = require.resolve("@mercurjs/admin/package.json");
    return path.join(path.dirname(pkg), "dist/index.js");
  } catch {
    return undefined;
  }
}

const file = [
  path.join(process.cwd(), "apps/admin/node_modules/@mercurjs/admin/dist/index.js"),
  path.join(process.cwd(), "node_modules/@mercurjs/admin/dist/index.js"),
  resolveBundle(),
].find((candidate) => candidate && fs.existsSync(candidate));

if (!file) {
  console.error("[patch-mercur-error-page] could not locate @mercurjs/admin dist/index.js");
  process.exit(1);
}

const source = fs.readFileSync(file, "utf8");
const START = "var ErrorBoundary = () => {";
const END = "\n// src/utils/routes.ts";

const start = source.indexOf(START);
const end = source.indexOf(END, start);

if (start === -1 || end === -1) {
  console.error("[patch-mercur-error-page] could not find the ErrorBoundary block");
  process.exit(1);
}

const replacement = `var ErrorBoundary = () => {
  const error = useRouteError();
  const location = useLocation6();
  const { t: t2 } = useTranslation8();
  let code = null;
  if (isClientError(error)) {
    if (error.status === 401) {
      return /* @__PURE__ */ jsx13(Navigate2, { to: "/login", state: { from: location }, replace: true });
    }
    code = error.status ?? null;
  }
  if (process.env.NODE_ENV === "development") {
    console.error(error);
  }
  let title;
  switch (code) {
    case 400:
      title = t2("errorBoundary.badRequestTitle");
      break;
    case 404:
      title = t2("errorBoundary.notFoundTitle");
      break;
    case 500:
      title = t2("errorBoundary.internalServerErrorTitle");
      break;
    default:
      title = t2("errorBoundary.defaultTitle");
      break;
  }
  const rawMessage = (error && (error.message || error.statusText)) || "";
  const detail = String(rawMessage || t2("errorBoundary.defaultMessage")).slice(0, 500);
  return /* @__PURE__ */ jsx13("div", { className: "flex size-full min-h-[calc(100vh-57px-24px)] items-center justify-center p-6", children: /* @__PURE__ */ jsx13("div", { className: "flex w-full max-w-xl flex-col items-center gap-y-4 text-center", children: [
    /* @__PURE__ */ jsx13(ExclamationCircle, {}),
    /* @__PURE__ */ jsx13(Text6, { size: "small", leading: "compact", weight: "plus", children: title }),
    /* @__PURE__ */ jsx13("div", { className: "w-full rounded-md border border-ui-border-base bg-ui-bg-subtle p-3 text-left", children: /* @__PURE__ */ jsx13("code", { className: "block whitespace-pre-wrap break-words text-xs text-ui-fg-muted", children: (code ? code + " - " : "") + detail }) }),
    /* @__PURE__ */ jsx13("div", { className: "flex flex-wrap items-center justify-center gap-2", children: [
      /* @__PURE__ */ jsx13("button", { type: "button", onClick: () => window.location.reload(), className: "rounded-md bg-ui-bg-interactive px-3 py-1.5 text-sm font-medium text-ui-fg-on-color hover:bg-ui-bg-interactive-hover", children: t2("errorBoundary.retry") }),
      /* @__PURE__ */ jsx13("a", { href: "/dashboard/orders", className: "rounded-md border border-ui-border-base px-3 py-1.5 text-sm font-medium text-ui-fg-base hover:bg-ui-bg-subtle", children: t2("errorBoundary.backToDashboard") })
    ] }),
    /* @__PURE__ */ jsx13(Text6, { size: "small", className: "text-ui-fg-subtle", children: t2("errorBoundary.supportHint") })
  ] }) });
};
`;

fs.writeFileSync(file, source.slice(0, start) + replacement + source.slice(end));
console.log(
  `[patch-mercur-error-page] rewrote the error page in ${path.relative(process.cwd(), file)}`,
);
