import { useQuery } from "@tanstack/react-query";
import { erpFetch } from "./erp-finance";

export type ErpPermissionSet = {
  actor_id: string | null;
  actor_type: string | null;
  roles: string[];
  permissions: string[];
};

/**
 * Current admin operator's BuildKart permissions. `can(permission)` stays optimistic
 * until the lookup succeeds (so a lookup failure never hides every action) and turns
 * false only when the server confirmed the permission is absent. Server routes still
 * enforce every permission independently.
 */
export function useErpPermissions() {
  const query = useQuery({
    queryKey: ["buildkart", "me", "permissions"],
    queryFn: () => erpFetch<ErpPermissionSet>("/admin/buildkart/me/permissions"),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const set = new Set(query.data?.permissions ?? []);
  const known = query.isSuccess;
  const can = (permission: string) => (known ? set.has(permission) : true);
  const cannot = (permission: string) => known && !set.has(permission);
  return {
    ...query,
    roles: query.data?.roles ?? [],
    permissions: query.data?.permissions ?? [],
    known,
    can,
    cannot,
  };
}
