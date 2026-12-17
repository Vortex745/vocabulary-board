import type { TodoItem, TodoScope } from "@vocabulary-board/core";

export const MAX_TODO_TITLE_LENGTH = 200;
export const MAX_TODO_NOTE_LENGTH = 2000;
export const OPTIMISTIC_TODO_PREFIX = "temp-todo-";
const TODO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeTodoScope(raw: string): TodoScope {
  const trimmed = raw.trim();
  if (trimmed === "short" || trimmed === "long") {
    return trimmed;
  }
  throw new Error("待办分组无效");
}

export function normalizeTodoDueDate(
  scope: TodoScope,
  raw: string | null | undefined,
): string | null {
  const trimmed = (raw ?? "").trim();
  if (scope === "long") {
    if (trimmed) {
      throw new Error("长期待办不支持设置日期");
    }
    return null;
  }
  if (!trimmed) {
    return null;
  }
  if (!TODO_DATE_PATTERN.test(trimmed)) {
    throw new Error("日期格式必须为 YYYY-MM-DD");
  }
  const [yearText, monthText, dayText] = trimmed.split("-");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const parsed = new Date(year, month - 1, day);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    throw new Error("日期无效");
  }
  return trimmed;
}

export function formatLocalTodoDate(date: Date): string {
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getCurrentLocalDate(now: Date = new Date()): string {
  return formatLocalTodoDate(now);
}

export function parseLocalTodoDate(value: string): Date {
  const [yearText, monthText, dayText] = value.split("-");
  return new Date(Number(yearText), Number(monthText) - 1, Number(dayText));
}

export function formatTodoDueDateLabel(
  value: string,
  today: Date = parseLocalTodoDate(getCurrentLocalDate()),
): string {
  const target = parseLocalTodoDate(value);
  const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const diffDays = Math.round(
    (target.getTime() - todayStart.getTime()) / 86_400_000,
  );
  if (diffDays === 0) {
    return "今天";
  }
  if (diffDays === 1) {
    return "明天";
  }
  const monthDay = `${target.getMonth() + 1}月${target.getDate()}日`;
  if (target.getFullYear() !== todayStart.getFullYear()) {
    return `${target.getFullYear()}年${monthDay}`;
  }
  return monthDay;
}

export type TodoDueState = "overdue" | "today" | "upcoming";

export function classifyTodoDueDate(
  dueDate: string,
  todayDate: string,
): TodoDueState {
  if (dueDate < todayDate) {
    return "overdue";
  }
  if (dueDate === todayDate) {
    return "today";
  }
  return "upcoming";
}

export function formatCompactTodoDate(
  value: string,
  todayDate: string = getCurrentLocalDate(),
): string {
  const target = parseLocalTodoDate(value);
  const today = parseLocalTodoDate(todayDate);
  const monthDay = `${target.getMonth() + 1}/${target.getDate()}`;
  return target.getFullYear() === today.getFullYear()
    ? monthDay
    : `${target.getFullYear()}/${monthDay}`;
}

export function describeTodoDueDate(
  value: string,
  todayDate: string,
): string {
  const state = classifyTodoDueDate(value, todayDate);
  if (state === "overdue") {
    return `已逾期，截止 ${value}`;
  }
  if (state === "today") {
    return `今天到期，${value}`;
  }
  return `截止 ${value}`;
}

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

function todoScopeRank(scope: TodoScope): number {
  return scope === "long" ? 1 : 0;
}

export function sortTodos(items: readonly TodoItem[]): TodoItem[] {
  return [...items].sort((a, b) => {
    if (a.completed !== b.completed) {
      return a.completed ? 1 : -1;
    }
    if (a.scope !== b.scope) {
      return todoScopeRank(a.scope) - todoScopeRank(b.scope);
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

export function nextPendingTopSortOrder(
  items: readonly TodoItem[],
  scope: TodoScope,
): number {
  let minOrder: number | null = null;
  for (const item of items) {
    if (item.completed || item.scope !== scope) continue;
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
