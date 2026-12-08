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
import { RouteFocusModal, useRouteModal } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { client } from "../../../lib/client";
import {
  categoryConflict,
  categoryHandle,
  nextCategoryRank,
  type CategoryNode,
} from "../category-create-model";

const ROOT = "root";
const categoriesKey = ["categories"];
const categoryTreeKey = ["buildkart", "category-create-tree"];

/**
 * The native two-tab create modal requires a drag to specify the parent.
 * This route replaces only that modal. The native category list, detail,
 * organize/reorder and edit routes remain untouched.
 */
function CreateCategoryForm() {
  const [searchParams] = useSearchParams();
  const requestedParentId = searchParams.get("parent_category_id");
  const { handleSuccess } = useRouteModal();
  const queryClient = useQueryClient();
  const nameInput = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleEdited, setHandleEdited] = useState(false);
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState(requestedParentId ?? ROOT);
  const [isActive, setIsActive] = useState(true);
  const [isInternal, setIsInternal] = useState(false);
  const addAnother = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);

  const tree = useQuery({
    queryKey: categoryTreeKey,
    queryFn: () => client.admin.buildkart.categories.query(),
  });
  const roots = (tree.data?.categories ?? []) as CategoryNode[];
  const selectedParent = roots.find((category) => category.id === parentId);
  const invalidParent =
    (requestedParentId !== null && !roots.some((category) => category.id === requestedParentId)) ||
    (parentId !== ROOT && !selectedParent);
  const trimmedName = name.trim();
  const trimmedHandle = handle.trim().toLowerCase();
  const conflict =
    trimmedName && trimmedHandle && !invalidParent
      ? categoryConflict(roots, parentId === ROOT ? null : parentId, trimmedName, trimmedHandle)
      : null;
  const isChild = parentId !== ROOT;
  const canSave =
    !tree.isPending &&
    !tree.isError &&
    !invalidParent &&
    !conflict &&
    !!trimmedName &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedHandle);

  const create = useMutation({
    mutationFn: () =>
      client.admin.productCategories.mutate({
        name: trimmedName,
        handle: trimmedHandle,
        description: description.trim(),
        parent_category_id: selectedParent?.id,
        rank: nextCategoryRank(selectedParent?.category_children ?? roots),
        is_active: isActive,
        is_internal: isInternal,
      }),
    onSuccess: async ({ product_category }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: categoriesKey }),
        queryClient.invalidateQueries({ queryKey: categoryTreeKey }),
      ]);
      if (addAnother.current) {
        toast.success(`${trimmedName} created under ${selectedParent?.name ?? "Categories"}`);
        setName("");
        setHandle("");
        setHandleEdited(false);
        setDescription("");
        setFailure(null);
        addAnother.current = false;
        nameInput.current?.focus();
      } else {
        toast.success(`${isChild ? "Subcategory" : "Category"} created`);
        handleSuccess(`/categories/${product_category.id}`);
      }
    },
    onError: (error: Error) => {
      setFailure(error.message);
    },
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFailure(null);
    if (canSave && !create.isPending) create.mutate();
  };

  const onNameChange = (value: string) => {
    setName(value);
    if (!handleEdited) setHandle(categoryHandle(value));
    setFailure(null);
  };

  return (
      <form ref={formRef} onSubmit={submit} className="flex h-full flex-col" data-testid="category-quick-create">
        <RouteFocusModal.Header>
          <RouteFocusModal.Title>
            {isChild ? "Add subcategory" : "Create category"}
          </RouteFocusModal.Title>
        </RouteFocusModal.Header>
        <RouteFocusModal.Body className="overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6 px-6 py-10">
            <div>
              <Heading level="h2">
                {isChild ? `New subcategory of ${selectedParent?.name ?? "…"}` : "New category"}
              </Heading>
              <Text size="small" className="mt-1 text-ui-fg-subtle">
                Choose the parent here. Reorder categories separately if needed.
              </Text>
            </div>
            {tree.isPending ? (
              <Text>Loading categories…</Text>
            ) : tree.isError ? (
              <Text role="alert" className="text-ui-fg-error">
                Could not load the category tree. Retry before creating a category.
              </Text>
            ) : invalidParent ? (
              <Text role="alert" className="text-ui-fg-error">
                This parent is no longer a root category. Close this form and choose a current parent.
              </Text>
            ) : (
              <>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-parent">Parent category</Label>
                  <Select value={parentId} onValueChange={(value) => { setParentId(value); setFailure(null); }}>
                    <Select.Trigger id="category-parent" data-testid="category-parent">
                      <Select.Value placeholder="Choose a parent" />
                    </Select.Trigger>
                    <Select.Content>
                      <Select.Item value={ROOT}>None — top-level category</Select.Item>
                      {roots.map((category) => (
                        <Select.Item key={category.id} value={category.id}>
                          {category.name}
                        </Select.Item>
                      ))}
                    </Select.Content>
                  </Select>
                  <Text size="small" className="text-ui-fg-subtle">
                    Only top-level categories can be parents; storefront aisles have two levels.
                  </Text>
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-name">Name *</Label>
                  <Input
                    ref={nameInput}
                    id="category-name"
                    value={name}
                    onChange={(event) => onNameChange(event.target.value)}
                    autoComplete="off"
                    maxLength={120}
                    data-testid="category-name"
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-handle">URL handle *</Label>
                  <Input
                    id="category-handle"
                    value={handle}
                    onChange={(event) => { setHandleEdited(true); setHandle(event.target.value); setFailure(null); }}
                    autoComplete="off"
                    maxLength={120}
                    data-testid="category-handle"
                  />
                  <Text size="small" className="text-ui-fg-subtle">
                    Suggested from the name. Existing links may rely on this handle later.
                  </Text>
                  {trimmedHandle && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedHandle) ? (
                    <Text role="alert" className="text-ui-fg-error">
                      Use lowercase letters, numbers and hyphens only.
                    </Text>
                  ) : null}
                  {conflict ? (
                    <Text role="alert" className="text-ui-fg-error">
                      A category named {conflict.name} or using its handle already exists.{" "}
                      <Link className="text-ui-fg-interactive underline" to={`/categories/${conflict.id}`}>
                        Open existing category
                      </Link>
                    </Text>
                  ) : null}
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="category-description">Description (optional)</Label>
                  <Textarea
                    id="category-description"
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    rows={3}
                    data-testid="category-description"
                  />
                </div>
                <details>
                  <summary className="cursor-pointer text-ui-fg-base">Advanced settings</summary>
                  <div className="mt-4 grid gap-4 sm:grid-cols-2">
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="category-status">Status</Label>
                      <Select value={isActive ? "active" : "inactive"} onValueChange={(value) => setIsActive(value === "active")}>
                        <Select.Trigger id="category-status" data-testid="category-status"><Select.Value /></Select.Trigger>
                        <Select.Content>
                          <Select.Item value="active">Active</Select.Item>
                          <Select.Item value="inactive">Inactive</Select.Item>
                        </Select.Content>
                      </Select>
                    </div>
                    <div className="flex flex-col gap-2">
                      <Label htmlFor="category-visibility">Visibility</Label>
                      <Select value={isInternal ? "internal" : "public"} onValueChange={(value) => setIsInternal(value === "internal")}>
                        <Select.Trigger id="category-visibility" data-testid="category-visibility"><Select.Value /></Select.Trigger>
                        <Select.Content>
                          <Select.Item value="public">Public</Select.Item>
                          <Select.Item value="internal">Internal</Select.Item>
                        </Select.Content>
                      </Select>
                    </div>
                  </div>
                </details>
                <Text size="small" className="text-ui-fg-subtle">
                  Add an image or icon from the category detail page after creation. An empty subcategory
                  will not appear to shoppers until products are assigned.
                </Text>
              </>
            )}
            {failure ? <Text role="alert" className="text-ui-fg-error">{failure}</Text> : null}
          </div>
        </RouteFocusModal.Body>
        <RouteFocusModal.Footer>
          <div className="flex w-full items-center justify-end gap-2">
            <RouteFocusModal.Close asChild>
              <Button type="button" variant="secondary" data-testid="category-create-cancel">Cancel</Button>
            </RouteFocusModal.Close>
            {isChild ? (
              <Button
                type="button"
                variant="secondary"
                disabled={!canSave || create.isPending}
                onClick={() => { addAnother.current = true; formRef.current?.requestSubmit(); }}
                data-testid="category-create-and-another"
              >
                Create & add another
              </Button>
            ) : null}
            <Button
              type="submit"
              disabled={!canSave || create.isPending}
              onClick={() => { addAnother.current = false; }}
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
