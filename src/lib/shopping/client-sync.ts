export type PendingShopMutation =
  | {
      type: "toggle";
      itemId: string;
      shoppingListId: string;
      isChecked: boolean;
      checkedByUserId: string | null;
      queuedAt: number;
    }
  | {
      type: "delete";
      itemId: string;
      shoppingListId: string;
      queuedAt: number;
    };

export interface ReconcilableShopItem {
  id: string;
  shoppingListId: string;
  isChecked: boolean;
  lineTotalCents: number;
}

export interface ReconcilableShopResponse {
  shoppingList: {
    id: string;
    estimatedCheckoutCents: number;
  };
  items: ReconcilableShopItem[];
}

/**
 * Retains only pending mutations belonging to `activeShoppingListId`,
 * discarding stale mutations from completed or superseded shopping lists.
 */
export function prunePendingMutationsForList(
  pending: Map<string, PendingShopMutation>,
  activeShoppingListId: string
): Map<string, PendingShopMutation> {
  const next = new Map<string, PendingShopMutation>();
  for (const [id, mutation] of pending.entries()) {
    if (mutation.shoppingListId === activeShoppingListId) {
      next.set(id, mutation);
    }
  }
  return next;
}

/**
 * Overlays queued offline mutations onto a server response so polls or
 * cached reads never revert local checkoffs or deletes before they flush.
 */
export function applyPendingMutationsToShopData<T extends ReconcilableShopResponse>(
  response: T,
  pending: Map<string, PendingShopMutation>
): T {
  const activeListId = response.shoppingList.id;
  let removedAny = false;
  let changedAny = false;
  const nextItems: T["items"][number][] = [];

  for (const item of response.items) {
    const mutation = pending.get(item.id);
    if (mutation && mutation.shoppingListId === activeListId) {
      if (mutation.type === "delete") {
        removedAny = true;
        changedAny = true;
        continue;
      }
      if (mutation.type === "toggle" && item.isChecked !== mutation.isChecked) {
        changedAny = true;
        nextItems.push({ ...item, isChecked: mutation.isChecked });
        continue;
      }
    }
    nextItems.push(item);
  }

  if (!changedAny) {
    return response;
  }

  const estimatedCheckoutCents = removedAny
    ? nextItems.reduce((sum, item) => sum + item.lineTotalCents, 0)
    : response.shoppingList.estimatedCheckoutCents;

  return {
    ...response,
    shoppingList: {
      ...response.shoppingList,
      estimatedCheckoutCents,
    },
    items: nextItems,
  };
}

export function serializePendingMutations(
  pending: Map<string, PendingShopMutation>
): string {
  return JSON.stringify(Array.from(pending.values()));
}

export function deserializePendingMutations(
  raw: string | null
): Map<string, PendingShopMutation> {
  const result = new Map<string, PendingShopMutation>();
  if (!raw) return result;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return result;
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const itemId = entry.itemId;
      const shoppingListId = entry.shoppingListId;
      const queuedAt = entry.queuedAt;
      if (
        typeof itemId !== "string" ||
        typeof shoppingListId !== "string" ||
        typeof queuedAt !== "number"
      ) {
        continue;
      }
      if (entry.type === "toggle" && typeof entry.isChecked === "boolean") {
        result.set(itemId, {
          type: "toggle",
          itemId,
          shoppingListId,
          isChecked: entry.isChecked,
          checkedByUserId:
            typeof entry.checkedByUserId === "string" ? entry.checkedByUserId : null,
          queuedAt,
        });
      } else if (entry.type === "delete") {
        result.set(itemId, {
          type: "delete",
          itemId,
          shoppingListId,
          queuedAt,
        });
      }
    }
  } catch {
    return new Map();
  }
  return result;
}
