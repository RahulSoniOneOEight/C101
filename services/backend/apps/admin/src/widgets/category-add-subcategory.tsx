import { Button, Container, Heading, Text } from "@medusajs/ui";
import { PermissionGuard } from "@mercurjs/dashboard-shared";
import { defineWidgetConfig } from "@mercurjs/dashboard-sdk";
import { Link } from "react-router-dom";

type CategoryContext = {
  id: string;
  name: string;
  parent_category_id?: string | null;
};

function CategoryAddSubcategory({ data }: { data?: CategoryContext }) {
  if (!data?.id || data.parent_category_id) return null;

  return (
    <Container className="divide-y p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <div>
          <Heading level="h2">Subcategories</Heading>
          <Text size="small" className="mt-1 text-ui-fg-subtle">
            Add a subcategory directly under {data.name}. No drag-and-drop needed.
          </Text>
        </div>
        <PermissionGuard resource="product_category" operation="create">
          <Button size="small" asChild>
            <Link
              to={`/categories/create?parent_category_id=${encodeURIComponent(data.id)}`}
              data-testid="add-subcategory"
            >
              Add subcategory
            </Link>
          </Button>
        </PermissionGuard>
      </div>
    </Container>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export const config = defineWidgetConfig({ zone: "categories.detail.main.before" });

export default CategoryAddSubcategory;
