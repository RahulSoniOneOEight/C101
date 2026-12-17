import { RouteFocusModal } from "@mercurjs/dashboard-shared";
import { useParams } from "react-router-dom";
import { CategoryOrganizer } from "../../components/category-organizer";

export const handle = { permissions: "product_category:update" };

export default function OrganizeCategoryFromDetailPage() {
  const { id } = useParams<{ id: string }>();
  const focusId = id ?? "";
  return (
    <RouteFocusModal>
      <CategoryOrganizer focusId={focusId} backTo={focusId ? `/categories/${encodeURIComponent(focusId)}` : "/categories"} />
    </RouteFocusModal>
  );
}
