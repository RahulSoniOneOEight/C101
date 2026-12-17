import { RouteFocusModal } from "@mercurjs/dashboard-shared";
import { CategoryOrganizer } from "../components/category-organizer";

export const handle = { permissions: "product_category:update" };

export default function OrganizeCategoriesPage() {
  return (
    <RouteFocusModal>
      <CategoryOrganizer backTo="/categories" />
    </RouteFocusModal>
  );
}
