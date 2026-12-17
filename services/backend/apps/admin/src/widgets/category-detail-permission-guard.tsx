import { useEffect } from "react";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { usePermissions } from "@mercurjs/dashboard-shared";

const HIDDEN_ATTR = "data-cat-detail-action-hidden";
const LABELED_ATTR = "data-cat-detail-action-labeled";

function actionMenuButtons(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      'main button[aria-haspopup="menu"], [role="main"] button[aria-haspopup="menu"]',
    ),
  );
}

/**
 * Keeps the native category detail page aligned with the operator's permissions.
 *
 * The upstream detail page renders its Edit/Delete/Media/Icon/Products "…" action menus
 * without checking product_category:update / delete. For a read-only operator those menus
 * are hidden here (the edit route guard and API policies remain the hard boundary); for
 * operators who can edit, the icon-only triggers get a descriptive accessible name.
 */
function CategoryDetailPermissionGuard() {
  const { hasPermission, isLoading, isRbacEnabled } = usePermissions();
  const canUpdate = !isRbacEnabled || hasPermission("product_category:update");
  const canDelete = !isRbacEnabled || hasPermission("product_category:delete");
  const readOnly = !isLoading && !canUpdate && !canDelete;

  useEffect(() => {
    if (isLoading) return;
    const apply = () => {
      for (const button of actionMenuButtons()) {
        if (readOnly) {
          if (!button.hasAttribute(HIDDEN_ATTR)) {
            button.setAttribute(HIDDEN_ATTR, button.style.getPropertyValue("display"));
            button.style.setProperty("display", "none", "important");
            button.setAttribute("aria-hidden", "true");
            button.setAttribute("tabindex", "-1");
          }
        } else if (!button.getAttribute("aria-label") && !button.hasAttribute(LABELED_ATTR)) {
          button.setAttribute("aria-label", "Category actions");
          button.setAttribute(LABELED_ATTR, "true");
        }
      }
    };
    apply();
    const target = document.querySelector("main, [role='main']") ?? document.body;
    const observer = new MutationObserver(apply);
    observer.observe(target, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      for (const button of document.querySelectorAll<HTMLElement>(`[${HIDDEN_ATTR}]`)) {
        const previous = button.getAttribute(HIDDEN_ATTR) ?? "";
        if (previous) button.style.setProperty("display", previous);
        else button.style.removeProperty("display");
        button.removeAttribute(HIDDEN_ATTR);
        button.removeAttribute("aria-hidden");
        button.removeAttribute("tabindex");
      }
      for (const button of document.querySelectorAll<HTMLElement>(`[${LABELED_ATTR}]`)) {
        button.removeAttribute("aria-label");
        button.removeAttribute(LABELED_ATTR);
      }
    };
  }, [isLoading, readOnly]);

  return null;
}

export const config = defineWidgetConfig({ zone: "categories.detail.main.before" });

export default CategoryDetailPermissionGuard;
