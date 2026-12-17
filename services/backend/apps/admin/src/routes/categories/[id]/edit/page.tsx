import {
  Button,
  Heading,
  Input,
  Label,
  Select,
  Text,
  Textarea,
  toast,
} from "@medusajs/ui";
import { RouteFocusModal } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  CategoryApiError,
  categoryTreeKey,
  fetchCategoryTree,
  findAdminCategory,
  findCategoryConflicts,
  invalidateCategoryQueries,
  ROOT_PARENT,
  treeAsRoots,
  updateCategoryRequest,
  validateCategoryForm,
} from "../../../../lib/categories";

// Same permission as the native edit route (the custom route overrides it).
export const handle = { permissions: "product_category:update" };

/**
 * Validated category edit modal. Replaces the native drawer so create and edit share the
 * same validation, duplicate pre-check, friendly errors and explicit parent change.
 */
export default function EditCategoryPage() {
  const params = useParams<{ id: string }>();
  const id = params.id ?? "";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const nameInput = useRef<HTMLInputElement>(null);
  const hydrated = useRef<string | null>(null);
  const focused = useRef(false);

  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<"active" | "inactive">("active");
  const [visibility, setVisibility] = useState<"public" | "internal">("public");
  const [parentId, setParentId] = useState(ROOT_PARENT);
  const [failure, setFailure] = useState<string | null>(null);
  const [serverConflict, setServerConflict] = useState<{ id: string; name: string; field: "name" | "handle"; message: string } | null>(null);
  const [attempted, setAttempted] = useState(false);

  const tree = useQuery({ queryKey: categoryTreeKey, queryFn: fetchCategoryTree });
  const roots = tree.data?.categories ?? [];
  const found = tree.data ? findAdminCategory(roots, id) : null;
  const category = found?.category ?? null;
  const originalParentId = category?.parent_category_id ?? null;
  const childCount = category?.category_children?.length ?? 0;

  // Hydrate the controlled fields once per category id.
  useEffect(() => {
    if (!category || hydrated.current === category.id) return;
    hydrated.current = category.id;
    setName(category.name);
    setHandle(category.handle);
    setDescription(category.description ?? "");
    setStatus(category.is_active ? "active" : "inactive");
    setVisibility(category.is_internal ? "internal" : "public");
    setParentId(category.parent_category_id ?? ROOT_PARENT);
    setFailure(null);
    setServerConflict(null);
    setAttempted(false);
  }, [category]);

  useEffect(() => {
    if (category && !focused.current && hydrated.current === category.id) {
      focused.current = true;
      // Focus after the modal has mounted its content.
      requestAnimationFrame(() => nameInput.current?.focus());
    }
  }, [category]);

  const validation = validateCategoryForm({
    name,
    handle,
    description,
    originalHandle: category?.handle ?? null,
  });
  const cleanName = validation.values.name;
  const cleanHandle = validation.values.handle;
  const effectiveParentId = parentId === ROOT_PARENT ? null : parentId;
  const parentChanged = effectiveParentId !== originalParentId;
  const conflicts = tree.data && category
    ? findCategoryConflicts(treeAsRoots(roots), {
        parentId: effectiveParentId,
        name: cleanName,
        handle: cleanHandle,
        excludeId: id,
      })
    : {};
  const clientConflict = conflicts.name ?? conflicts.handle ?? null;
  const conflict = clientConflict
    ? { id: clientConflict.id, name: clientConflict.name, field: clientConflict.field, message: clientConflict.message }
    : serverConflict;
  const nameError =
    validation.errors.name ??
    conflicts.name?.message ??
    (serverConflict?.field === "name" ? serverConflict.message : null);
  const handleError =
    validation.errors.handle ??
    conflicts.handle?.message ??
    (serverConflict?.field === "handle" ? serverConflict.message : null);
  const showNameError = Boolean(nameError) && (attempted || name.length > 0 || Boolean(conflicts.name) || serverConflict?.field === "name");
  const showHandleError = Boolean(handleError) && (attempted || handle.length > 0 || Boolean(conflicts.handle) || serverConflict?.field === "handle");
  const canSave =
    Boolean(category) &&
    !validation.errors.name &&
    !validation.errors.handle &&
    !validation.errors.description &&
    !conflict &&
    !!cleanName &&
    !!cleanHandle;

  const save = useMutation({
    mutationFn: () => {
      if (!category) throw new Error("Category not found.");
      const payload: Record<string, unknown> = {
        name: cleanName,
        handle: cleanHandle,
        description: validation.values.description,
        is_active: status === "active",
        is_internal: visibility === "internal",
      };
      if (parentChanged) payload.parent_category_id = effectiveParentId;
      return updateCategoryRequest(id, payload);
    },
    onSuccess: async () => {
      await invalidateCategoryQueries(queryClient);
      toast.success("Category updated");
      navigate(`/categories/${encodeURIComponent(id)}`);
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "The category could not be saved.";
      setFailure(message);
      setAttempted(true);
      if (error instanceof CategoryApiError && error.existingCategoryId) {
        setServerConflict({
          id: error.existingCategoryId,
          name: error.existingCategoryName ?? "existing category",
          field: error.field === "handle" ? "handle" : "name",
          message,
        });
      } else {
        setServerConflict(null);
      }
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAttempted(true);
    setFailure(null);
    setServerConflict(null);
    if (canSave && !save.isPending) save.mutate();
  };

  const clearError = () => {
    setFailure(null);
    setServerConflict(null);
  };

  const isLoading = tree.isPending;
  const rootOptions = roots.filter((root) => root.id !== category?.id);
  const legacyHandle = Boolean(category && category.handle && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category.handle));
  const handleChanged = Boolean(category && cleanHandle !== category.handle);

  return (
    <RouteFocusModal>
      <form onSubmit={submit} className="flex h-full flex-col" data-testid="category-edit-form" noValidate>
        <RouteFocusModal.Header>
          <RouteFocusModal.Title>
            {originalParentId ? "Edit subcategory" : "Edit category"}
          </RouteFocusModal.Title>
        </RouteFocusModal.Header>
        <RouteFocusModal.Body className="overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
            {isLoading ? (
              <Text role="status">Loading category…</Text>
            ) : tree.isError ? (
              <div className="flex flex-col items-start gap-3" role="alert">
                <Text className="text-ui-fg-error">Could not load the category tree. Retry before editing.</Text>
                <Button type="button" size="small" variant="secondary" onClick={() => void tree.refetch()}>
                  Retry
                </Button>
              </div>
            ) : !category ? (
              <div className="flex flex-col items-start gap-3" role="alert">
                <Heading level="h2">Category not found</Heading>
                <Text size="small" className="text-ui-fg-subtle">
                  This category may have been deleted, or the link is out of date.
                </Text>
                <Button type="button" size="small" variant="secondary" onClick={() => navigate("/categories")}>
                  Back to categories
                </Button>
              </div>
            ) : (
              <>
                <div>
                  <Heading level="h2">Edit {category.name}</Heading>
                  <Text size="small" className="mt-1 text-ui-fg-subtle">
                    Changes apply to the storefront as soon as you save.
                  </Text>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-edit-name">
                    Name <span aria-hidden="true">*</span>
                  </Label>
                  <Input
                    ref={nameInput}
                    id="category-edit-name"
                    name="name"
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      clearError();
                    }}
                    autoComplete="off"
                    maxLength={120}
                    disabled={save.isPending}
                    aria-required="true"
                    aria-invalid={showNameError ? true : undefined}
                    aria-describedby={showNameError ? "category-edit-name-error" : undefined}
                    data-testid="category-edit-name"
                  />
                  {showNameError ? (
                    <Text id="category-edit-name-error" role="alert" size="small" className="text-ui-fg-error">
                      {nameError}
                    </Text>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-edit-handle">
                    URL handle <span aria-hidden="true">*</span>
                  </Label>
                  <Input
                    id="category-edit-handle"
                    name="handle"
                    value={handle}
                    onChange={(event) => {
                      setHandle(event.target.value);
                      clearError();
                    }}
                    autoComplete="off"
                    maxLength={120}
                    disabled={save.isPending}
                    aria-required="true"
                    aria-invalid={showHandleError ? true : undefined}
                    aria-describedby={showHandleError ? "category-edit-handle-error" : "category-edit-handle-hint"}
                    data-testid="category-edit-handle"
                  />
                  {showHandleError ? (
                    <Text id="category-edit-handle-error" role="alert" size="small" className="text-ui-fg-error">
                      {handleError}
                    </Text>
                  ) : (
                    <Text id="category-edit-handle-hint" size="small" className="text-ui-fg-subtle">
                      {legacyHandle && !handleChanged
                        ? "This legacy handle is kept as is. Editing it requires lowercase letters, numbers and single hyphens."
                        : "Lowercase letters, numbers and single hyphens. Existing links may rely on this handle."}
                    </Text>
                  )}
                  {handleChanged && !legacyHandle ? (
                    <Text size="small" className="text-ui-fg-subtle" data-testid="category-edit-handle-warning">
                      Changing the handle changes this category&apos;s URL and can break saved links. There are no automatic redirects.
                    </Text>
                  ) : null}
                  {conflict ? (
                    <Text size="small" className="text-ui-fg-error" data-testid="category-edit-conflict">
                      {clientConflict?.message ?? serverConflict?.message ?? failure}{" "}
                      <Link className="text-ui-fg-interactive underline" to={`/categories/${conflict.id}`}>
                        Open existing category
                      </Link>
                    </Text>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-edit-description">Description (optional)</Label>
                  <Textarea
                    id="category-edit-description"
                    name="description"
                    value={description}
                    onChange={(event) => {
                      setDescription(event.target.value);
                      clearError();
                    }}
                    rows={3}
                    maxLength={2000}
                    disabled={save.isPending}
                    aria-invalid={validation.errors.description ? true : undefined}
                    data-testid="category-edit-description"
                  />
                  {validation.errors.description ? (
                    <Text role="alert" size="small" className="text-ui-fg-error">
                      {validation.errors.description}
                    </Text>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-edit-parent">Parent category</Label>
                  <Select
                    value={parentId}
                    onValueChange={(value) => {
                      setParentId(value);
                      clearError();
                    }}
                    disabled={save.isPending || childCount > 0}
                  >
                    <Select.Trigger id="category-edit-parent" data-testid="category-edit-parent">
                      <Select.Value />
                    </Select.Trigger>
                    <Select.Content>
                      <Select.Item value={ROOT_PARENT}>None — top-level category</Select.Item>
                      {rootOptions.map((root) => (
                        <Select.Item key={root.id} value={root.id}>
                          {root.name}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>
                  {childCount > 0 ? (
                    <Text size="small" className="text-ui-fg-subtle" data-testid="category-edit-parent-locked">
                      This category has {childCount} subcategor{childCount === 1 ? "y" : "ies"}. Move its subcategories first to make it a subcategory of another category.
                    </Text>
                  ) : parentChanged ? (
                    <Text size="small" className="text-ui-fg-subtle" data-testid="category-edit-parent-note">
                      {effectiveParentId ? "Moved under the selected top-level category at the end of its subcategories." : "Moved to the top level at the end of the top-level categories."}
                    </Text>
                  ) : (
                    <Text size="small" className="text-ui-fg-subtle">
                      Only top-level categories can be parents; storefront aisles have two levels.
                    </Text>
                  )}
                  {childCount > 0 ? (
                    <Text size="small" className="text-ui-fg-subtle">
                      Subcategories: {category.category_children.map((child) => child.name).join(", ")}.{" "}
                      <Link className="text-ui-fg-interactive underline" to={`/categories/${category.id}/organize`}>
                        Reorder or move them
                      </Link>
                    </Text>
                  ) : null}
                </div>
                <div className="cat-field-grid">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="category-edit-status">Status</Label>
                    <Select
                      value={status}
                      onValueChange={(value) => {
                        setStatus(value === "inactive" ? "inactive" : "active");
                        clearError();
                      }}
                      disabled={save.isPending}
                    >
                      <Select.Trigger id="category-edit-status" data-testid="category-edit-status">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="active">Active</Select.Item>
                        <Select.Item value="inactive">Inactive</Select.Item>
                      </Select.Content>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="category-edit-visibility">Visibility</Label>
                    <Select
                      value={visibility}
                      onValueChange={(value) => {
                        setVisibility(value === "internal" ? "internal" : "public");
                        clearError();
                      }}
                      disabled={save.isPending}
                    >
                      <Select.Trigger id="category-edit-visibility" data-testid="category-edit-visibility">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="public">Public</Select.Item>
                        <Select.Item value="internal">Internal</Select.Item>
                      </Select.Content>
                    </Select>
                  </div>
                </div>
                <Text size="small" className="text-ui-fg-subtle">
                  Inactive hides the category from public surfaces; Internal keeps it out of customer-facing lists.
                  Images and icons are managed from the category detail page.
                </Text>
                {failure && !conflict ? (
                  <Text role="alert" size="small" className="text-ui-fg-error" data-testid="category-edit-failure">
                    {failure}
                  </Text>
                ) : null}
              </>
            )}
          </div>
        </RouteFocusModal.Body>
        <RouteFocusModal.Footer>
          <div className="cat-modal-footer">
            <Button
              type="button"
              variant="secondary"
              disabled={save.isPending}
              onClick={() => navigate(category ? `/categories/${encodeURIComponent(category.id)}` : "/categories")}
              data-testid="category-edit-cancel"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!canSave || save.isPending}
              data-testid="category-edit-submit"
            >
              {save.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </RouteFocusModal.Footer>
      </form>
    </RouteFocusModal>
  );
}
