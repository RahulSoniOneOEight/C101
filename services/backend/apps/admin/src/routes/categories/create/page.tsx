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
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  CategoryApiError,
  categoryHandle,
  categoryTreeKey,
  createCategoryRequest,
  fetchCategoryTree,
  findCategoryConflicts,
  invalidateCategoryQueries,
  nextCategoryRank,
  ROOT_PARENT,
  treeAsRoots,
  validateCategoryForm,
} from "../../../lib/categories";

// Route guard: the native route is permission-gated, so the custom route must be too.
export const handle = { permissions: "product_category:create" };

type ServerConflict = {
  id: string;
  name: string;
  field: "name" | "handle";
};

/**
 * Parent-first quick-create modal (replaces the native drag-to-nest create modal).
 * Uses the shared validation module so create, edit and the API enforce identical rules.
 */
function CreateCategoryForm() {
  const [searchParams] = useSearchParams();
  const requestedParentId = searchParams.get("parent_category_id");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const nameInput = useRef<HTMLInputElement>(null);
  const focusedOnce = useRef(false);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState(requestedParentId ?? ROOT_PARENT);
  const [isActive, setIsActive] = useState(true);
  const [isInternal, setIsInternal] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [serverConflict, setServerConflict] = useState<ServerConflict | null>(null);
  const [parentNotice, setParentNotice] = useState<string | null>(null);
  const recoveredParent = useRef(false);
  const [attemptedSubmit, setAttemptedSubmit] = useState(false);

  const tree = useQuery({
    queryKey: categoryTreeKey,
    queryFn: fetchCategoryTree,
  });
  const roots = tree.data?.categories ?? [];
  const selectedParent = roots.find((category) => category.id === parentId) ?? null;
  const isChild = parentId !== ROOT_PARENT && Boolean(selectedParent);
  const siblings = isChild && selectedParent ? selectedParent.category_children : roots;

  // A stale parent link (removed or nested category) must never dead-end the form:
  // fall back to top level, explain what happened and let the user pick a current root.
  useEffect(() => {
    if (tree.isPending || tree.isError || recoveredParent.current) return;
    if (requestedParentId && !roots.some((category) => category.id === requestedParentId)) {
      recoveredParent.current = true;
      setParentId(ROOT_PARENT);
      setParentNotice(
        "The parent category from this link is no longer a top-level category. Choose a current parent below, or continue as a top-level category.",
      );
      return;
    }
    if (parentId !== ROOT_PARENT && !roots.some((category) => category.id === parentId)) {
      setParentId(ROOT_PARENT);
      setParentNotice(
        "The selected parent category is no longer a top-level category. Choose a current parent below, or continue as a top-level category.",
      );
    }
  }, [tree.isPending, tree.isError, roots, requestedParentId, parentId]);

  useEffect(() => {
    if (tree.isSuccess && !focusedOnce.current) {
      focusedOnce.current = true;
      nameInput.current?.focus();
    }
  }, [tree.isSuccess]);

  const validation = validateCategoryForm({
    name,
    handle,
    description,
    originalHandle: null,
  });
  const trimmedName = validation.values.name;
  const trimmedHandle = validation.values.handle;
  const conflicts = tree.data
    ? findCategoryConflicts(treeAsRoots(roots), {
        parentId: isChild ? parentId : null,
        name: trimmedName,
        handle: trimmedHandle,
      })
    : {};
  const clientConflict = conflicts.name ?? conflicts.handle ?? null;
  const conflict = clientConflict
    ? {
        id: clientConflict.id,
        name: clientConflict.name,
        field: clientConflict.field,
      }
    : serverConflict;
  const nameError = validation.errors.name ?? (conflicts.name ? conflicts.name.message : null) ?? (serverConflict?.field === "name" ? failure : null);
  const handleError = validation.errors.handle ?? (conflicts.handle ? conflicts.handle.message : null) ?? (serverConflict?.field === "handle" ? failure : null);
  const showNameError = Boolean(nameError) && (attemptedSubmit || name.length > 0 || Boolean(conflicts.name) || serverConflict?.field === "name");
  const showHandleError = Boolean(handleError) && (attemptedSubmit || handle.length > 0 || Boolean(conflicts.handle) || serverConflict?.field === "handle");
  const canSave =
    !tree.isPending &&
    !tree.isError &&
    !validation.errors.name &&
    !validation.errors.handle &&
    !validation.errors.description &&
    !conflict &&
    !!trimmedName &&
    !!trimmedHandle;

  const resetForAnother = (createdName: string, parentName: string | undefined) => {
    toast.success(
      parentName ? `${createdName} created under ${parentName}` : `${createdName} created`,
    );
    setName("");
    setHandle("");
    setHandleEdited(false);
    setDescription("");
    setFailure(null);
    setServerConflict(null);
    setAttemptedSubmit(false);
    requestAnimationFrame(() => nameInput.current?.focus());
  };

  const create = useMutation({
    mutationFn: (_variables: { addAnother: boolean }) =>
      createCategoryRequest({
        name: trimmedName,
        handle: trimmedHandle,
        description: validation.values.description,
        parent_category_id: isChild ? selectedParent?.id : null,
        // The API recomputes the authoritative append rank; this keeps the payload complete.
        rank: nextCategoryRank(siblings),
        is_active: isActive,
        is_internal: isInternal,
      }),
    onSuccess: async ({ product_category }, variables) => {
      await invalidateCategoryQueries(queryClient);
      if (variables.addAnother) {
        resetForAnother(trimmedName, selectedParent?.name);
      } else {
        toast.success(isChild ? "Subcategory created" : "Category created");
        navigate(`/categories/${encodeURIComponent(product_category.id)}`);
      }
    },
    onError: (error) => {
      const message = error instanceof Error ? error.message : "The category could not be saved.";
      setFailure(message);
      setAttemptedSubmit(true);
      if (error instanceof CategoryApiError && error.existingCategoryId) {
        setServerConflict({
          id: error.existingCategoryId,
          name: error.existingCategoryName ?? "existing category",
          field: error.field === "handle" ? "handle" : "name",
        });
      } else {
        setServerConflict(null);
      }
    },
  });

  const submit = (addAnother: boolean) => (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault();
    setAttemptedSubmit(true);
    setFailure(null);
    setServerConflict(null);
    if (canSave && !create.isPending) create.mutate({ addAnother });
  };

  const onNameChange = (value: string) => {
    setName(value);
    if (!handleEdited) setHandle(categoryHandle(value));
    setFailure(null);
    setServerConflict(null);
  };

  const advancedChanged = !isActive || isInternal;

  return (
    <form onSubmit={submit(false)} className="flex h-full flex-col" data-testid="category-quick-create" noValidate>
      <RouteFocusModal.Header>
        <RouteFocusModal.Title>{isChild ? "Add subcategory" : "Create category"}</RouteFocusModal.Title>
      </RouteFocusModal.Header>
      <RouteFocusModal.Body className="overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
          <div>
            <Heading level="h2">
              {isChild ? `New subcategory of ${selectedParent?.name ?? "…"}` : "New top-level category"}
            </Heading>
            <Text size="small" className="mt-1 text-ui-fg-base" data-testid="category-create-steps">
              1. Name the category · 2. Check the URL handle · 3. Choose top level or a parent category
            </Text>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Categories have two levels. You can reorder them later in Edit ranking.
            </Text>
          </div>
          {tree.isPending ? (
            <Text role="status">Loading categories…</Text>
          ) : tree.isError ? (
            <div className="flex flex-col items-start gap-3" role="alert">
              <Text className="text-ui-fg-error">
                Could not load the category tree. Creating needs the current parents so duplicates are caught.
              </Text>
              <Button type="button" size="small" variant="secondary" onClick={() => void tree.refetch()} data-testid="category-tree-retry">
                Retry
              </Button>
            </div>
          ) : (
            <>
              {parentNotice ? (
                <div className="cat-notice" role="status" data-testid="category-parent-notice">
                  <Text size="small">{parentNotice}</Text>
                  <Button type="button" size="small" variant="transparent" onClick={() => setParentNotice(null)} aria-label="Dismiss parent notice">
                    Dismiss
                  </Button>
                </div>
              ) : null}
              <div className="flex flex-col gap-2">
                <Label htmlFor="category-name">
                  Name <span aria-hidden="true">*</span>
                </Label>
                <Input
                  ref={nameInput}
                  id="category-name"
                  value={name}
                  onChange={(event) => onNameChange(event.target.value)}
                  autoComplete="off"
                  maxLength={120}
                  disabled={create.isPending}
                  aria-required="true"
                  aria-invalid={showNameError ? true : undefined}
                  aria-describedby={showNameError ? "category-name-error" : undefined}
                  data-testid="category-name"
                />
                {showNameError ? (
                  <Text id="category-name-error" role="alert" size="small" className="text-ui-fg-error">
                    {nameError}
                  </Text>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="category-handle">
                  URL handle <span aria-hidden="true">*</span>
                </Label>
                <Input
                  id="category-handle"
                  value={handle}
                  onChange={(event) => {
                    setHandleEdited(true);
                    setHandle(event.target.value);
                    setFailure(null);
                    setServerConflict(null);
                  }}
                  autoComplete="off"
                  maxLength={120}
                  disabled={create.isPending}
                  aria-required="true"
                  aria-invalid={showHandleError ? true : undefined}
                  aria-describedby={showHandleError ? "category-handle-error" : "category-handle-hint"}
                  data-testid="category-handle"
                />
                {showHandleError ? (
                  <Text id="category-handle-error" role="alert" size="small" className="text-ui-fg-error">
                    {handleError}
                  </Text>
                ) : (
                  <Text id="category-handle-hint" size="small" className="text-ui-fg-subtle">
                    Suggested from the name. This becomes the storefront URL path; changing it later can
                    break existing links.
                  </Text>
                )}
                {conflict ? (
                  <Text size="small" className="text-ui-fg-error" data-testid="category-conflict">
                    {conflicts.name?.message ?? conflicts.handle?.message ?? failure}{" "}
                    <Link className="text-ui-fg-interactive underline" to={`/categories/${conflict.id}`}>
                      Open existing category
                    </Link>
                  </Text>
                ) : null}
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="category-parent">Parent category</Label>
                <Select
                  value={isChild ? parentId : ROOT_PARENT}
                  onValueChange={(value) => {
                    setParentId(value);
                    setFailure(null);
                    setServerConflict(null);
                  }}
                  disabled={create.isPending || tree.isFetching}
                >
                  <Select.Trigger id="category-parent" data-testid="category-parent">
                    <Select.Value placeholder="Choose a parent" />
                  </Select.Trigger>
                  <Select.Content>
                    <Select.Item value={ROOT_PARENT}>Top-level category (no parent)</Select.Item>
                    {roots.map((category) => (
                      <Select.Item key={category.id} value={category.id}>
                        {category.name}
                      </Select.Item>
                    ))}
                  </Select.Content>
                </Select>
                <Text size="small" className="text-ui-fg-subtle">
                  Keep this as a top-level category for a main aisle, or choose a category to make this a
                  subcategory under it. Only top-level categories can be parents.
                </Text>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="category-description">Description (optional)</Label>
                <Textarea
                  id="category-description"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={create.isPending}
                  aria-invalid={validation.errors.description ? true : undefined}
                  data-testid="category-description"
                />
                {validation.errors.description ? (
                  <Text role="alert" size="small" className="text-ui-fg-error">
                    {validation.errors.description}
                  </Text>
                ) : null}
              </div>
              <details>
                <summary className="cursor-pointer text-ui-fg-base">Advanced settings</summary>
                <div className="cat-field-grid" style={{ marginTop: 16 }}>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="category-status">Status</Label>
                    <Select
                      value={isActive ? "active" : "inactive"}
                      onValueChange={(value) => setIsActive(value === "active")}
                      disabled={create.isPending}
                    >
                      <Select.Trigger id="category-status" data-testid="category-status">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="active">Active</Select.Item>
                        <Select.Item value="inactive">Inactive</Select.Item>
                      </Select.Content>
                    </Select>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor="category-visibility">Visibility</Label>
                    <Select
                      value={isInternal ? "internal" : "public"}
                      onValueChange={(value) => setIsInternal(value === "internal")}
                      disabled={create.isPending}
                    >
                      <Select.Trigger id="category-visibility" data-testid="category-visibility">
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content>
                        <Select.Item value="public">Public</Select.Item>
                        <Select.Item value="internal">Internal</Select.Item>
                      </Select.Content>
                    </Select>
                  </div>
                </div>
              </details>
              {advancedChanged ? (
                <Text size="small" className="text-ui-fg-subtle" data-testid="category-advanced-note">
                  New categories will be created as {isActive ? "Active" : "Inactive"} and{" "}
                  {isInternal ? "Internal" : "Public"}. “Create & add another” keeps these settings.
                </Text>
              ) : null}
              <Text size="small" className="text-ui-fg-subtle">
                Add an image or icon from the category detail page after creation. An empty subcategory
                will not appear to shoppers until products are assigned.
              </Text>
            </>
          )}
          {failure && !conflict ? (
            <Text role="alert" className="text-ui-fg-error" data-testid="category-create-failure">
              {failure}
            </Text>
          ) : null}
        </div>
      </RouteFocusModal.Body>
      <RouteFocusModal.Footer>
        <div className="cat-modal-footer">
          <Button
            type="button"
            variant="secondary"
            disabled={create.isPending}
            onClick={() => navigate("/categories")}
            data-testid="category-create-cancel"
          >
            Cancel
          </Button>
          {isChild ? (
            <Button
              type="button"
              variant="secondary"
              disabled={!canSave || create.isPending || tree.isError}
              onClick={() => {
                setAttemptedSubmit(true);
                setFailure(null);
                setServerConflict(null);
                if (canSave && !create.isPending) create.mutate({ addAnother: true });
              }}
              data-testid="category-create-and-another"
            >
              Create &amp; add another
            </Button>
          ) : null}
          <Button
            type="submit"
            disabled={!canSave || create.isPending || tree.isError}
            data-testid="category-create-submit"
          >
            {create.isPending ? "Creating…" : isChild ? "Create subcategory" : "Create category"}
          </Button>
        </div>
      </RouteFocusModal.Footer>
    </form>
  );
}

export default function CreateCategoryPage() {
  return (
    <RouteFocusModal>
      <CreateCategoryForm />
    </RouteFocusModal>
  );
}
