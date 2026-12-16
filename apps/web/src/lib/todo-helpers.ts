import type { TodoItem } from "@vocabulary-board/core";

export const MAX_TODO_TITLE_LENGTH = 200;
export const MAX_TODO_NOTE_LENGTH = 2000;
export const OPTIMISTIC_TODO_PREFIX = "temp-todo-";

export function isOptimisticTodoId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_TODO_PREFIX);
}

function runeLength(value: string): number {
  return Array.from(value).length;
}

export function normalizeTodoTitle(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("待办标题不能为空");
  }
  if (runeLength(trimmed) > MAX_TODO_TITLE_LENGTH) {
    throw new Error(`待办标题不能超过 ${MAX_TODO_TITLE_LENGTH} 个字符`);
  }
  return trimmed;
}

export function normalizeTodoNote(raw: string): string {
  const trimmed = raw.trim();
  if (runeLength(trimmed) > MAX_TODO_NOTE_LENGTH) {
    throw new Error(`备注不能超过 ${MAX_TODO_NOTE_LENGTH} 个字符`);
  }
  return trimmed;
}

function timestampOf(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function compareTimestampDesc(a: string, b: string): number {
  const ta = timestampOf(a);
  const tb = timestampOf(b);
  if (ta !== null && tb !== null && ta !== tb) {
    return tb - ta;
  }
  if (ta !== null && tb !== null && ta === tb) {
    return 0;
  }
  if (ta !== null && tb === null) return -1;
  if (ta === null && tb !== null) return 1;
  return b.localeCompare(a);
}

function compareCompletedAtDesc(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareTimestampDesc(a, b);
}

export function sortTodos(items: readonly TodoItem[]): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    if (!a.completed) {
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      const byCreated = compareTimestampDesc(a.createdAt, b.createdAt);
      if (byCreated !== 0) return byCreated;
      return a.id.localeCompare(b.id);
    }
    const byCompleted = compareCompletedAtDesc(a.completedAt, b.completedAt);
    if (byCompleted !== 0) return byCompleted;
    const byUpdated = compareTimestampDesc(a.updatedAt, b.updatedAt);
    if (byUpdated !== 0) return byUpdated;
    return a.id.localeCompare(b.id);
  });
}

export function countPendingTodos(items: readonly TodoItem[]): number {
  return items.reduce((count, item) => (item.completed ? count : count + 1), 0);
}

export function nextPendingTopSortOrder(items: readonly TodoItem[]): number {
  let minOrder: number | null = null;
  for (const item of items) {
    if (item.completed) continue;
    if (minOrder === null || item.sortOrder < minOrder) {
      minOrder = item.sortOrder;
    }
  }
  return minOrder === null ? 0 : minOrder - 1;
}

export function swapTodoOrder(
  orderedIds: readonly string[],
  index: number,
  direction: "up" | "down",
): string[] {
  const targetIndex = direction === "up" ? index - 1 : index + 1;
  if (
    index < 0 ||
    index >= orderedIds.length ||
    targetIndex < 0 ||
    targetIndex >= orderedIds.length
  ) {
    return [...orderedIds];
  }
  const next = [...orderedIds];
  const currentId = next[index];
  const targetId = next[targetIndex];
  if (currentId === undefined || targetId === undefined) {
    return [...orderedIds];
  }
  next[index] = targetId;
  next[targetIndex] = currentId;
  return next;
}
