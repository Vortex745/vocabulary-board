import type {
  CategoryItem,
  PromptFilter,
  PromptItem,
  PromptSortBy,
  SpaceKind,
  ThemeMode,
  TodoItem,
} from "@vocabulary-board/core";
import type { LocaleMessages } from "@vocabulary-board/ui";
import { countPendingTodos } from "../../lib/todo-helpers";

export type NavSelection =
  | { kind: "todo" }
  | { kind: "all" }
  | { kind: "trash" }
  | { kind: "uncategorized" }
  | { kind: "category"; categoryId: string };

export interface SidebarCounts {
  todoCount: number;
  allCount: number;
  trashCount: number;
  uncategorizedCount: number;
  categoryCounts: Record<string, number>;
}

export interface TagCountItem {
  tag: string;
  count: number;
}

export const PRESET_HOTKEYS = [
  "Alt+Space",
  "Ctrl+Shift+Space",
  "Ctrl+Alt+P",
] as const;

export const LOCALE_MESSAGES: LocaleMessages = {
  drawer: {
    close: "关闭面板",
  },
  centerMorphModal: {
    close: "关闭弹窗",
    dismiss: "关闭弹窗",
  },
  statefulButton: {
    loading: "处理中",
    success: "已完成",
    error: "请重试",
  },
  tabs: {
    scrollLeft: "向左滚动标签",
    scrollRight: "向右滚动标签",
  },
  alert: {
    dismiss: "关闭提示",
  },
  animatedToastStack: {
    dismiss: "关闭通知",
    region: "通知消息",
    more: "还有 {count} 条通知",
  },
};

const MODIFIER_KEYS = new Set([
  "ctrl",
  "cmdorctrl",
  "cmd",
  "command",
  "alt",
  "optionoralt",
  "option",
  "shift",
  "super",
]);

export function deriveSidebarCounts(
  activePrompts: readonly PromptItem[],
  trashCount: number,
  todos: readonly TodoItem[] = [],
): SidebarCounts {
  let uncategorizedCount = 0;
  const categoryCounts: Record<string, number> = {};

  for (const prompt of activePrompts) {
    if (prompt.deletedAt !== null) {
      continue;
    }
    if (prompt.categoryId === null) {
      uncategorizedCount += 1;
    } else {
      categoryCounts[prompt.categoryId] = (categoryCounts[prompt.categoryId] ?? 0) + 1;
    }
  }

  const activeCount = activePrompts.filter((item) => item.deletedAt === null).length;

  return {
    todoCount: countPendingTodos(todos),
    allCount: activeCount,
    trashCount,
    uncategorizedCount,
    categoryCounts,
  };
}

export function deriveSpaceTagCounts(activePrompts: readonly PromptItem[]): TagCountItem[] {
  const counts = new Map<string, number>();

  for (const prompt of activePrompts) {
    if (prompt.deletedAt !== null) {
      continue;
    }
    for (const tag of prompt.tags) {
      const clean = tag.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
  }

  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-CN"));
}

export function swapCategoryIds(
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

export function validateHotkeyInput(rawHotkey: string): string | null {
  const trimmed = rawHotkey.trim();
  if (!trimmed) {
    return "全局快捷键不能为空";
  }

  const parts = trimmed
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length < 2) {
    return "请包含至少一个修饰键和主键，例如 Ctrl+Shift+Space";
  }

  const modifiers = parts.slice(0, -1);
  const triggerKey = parts[parts.length - 1] ?? "";

  const hasValidModifier = modifiers.every((part) => MODIFIER_KEYS.has(part.toLowerCase()));
  if (!hasValidModifier) {
    return "修饰键仅支持 Ctrl、Alt、Shift、Super/Cmd";
  }

  if (MODIFIER_KEYS.has(triggerKey.toLowerCase())) {
    return "快捷键末尾需要一个非修饰主键，例如 Space 或 P";
  }

  return null;
}

export function getNextThemeMode(current: ThemeMode): ThemeMode {
  if (current === "light") return "dark";
  if (current === "dark") return "system";
  return "light";
}

export function resolveEffectiveDark(
  theme: ThemeMode,
  systemPrefersDark: boolean,
): boolean {
  if (theme === "dark") return true;
  if (theme === "light") return false;
  return systemPrefersDark;
}

export function buildPromptFilter(
  space: SpaceKind,
  nav: NavSelection,
  tag: string,
  query: string,
  sortBy: PromptSortBy,
): PromptFilter {
  if (nav.kind === "trash") {
    return {
      space,
      categoryId: "all",
      onlyTrash: true,
      tag: "",
      query,
      sortBy,
    };
  }

  let categoryId = "all";
  if (nav.kind === "uncategorized") {
    categoryId = "uncategorized";
  } else if (nav.kind === "category") {
    categoryId = nav.categoryId;
  }

  return {
    space,
    categoryId,
    onlyTrash: false,
    tag,
    query,
    sortBy,
  };
}

export function buildBoardFilter(
  space: SpaceKind,
  sortBy: PromptSortBy,
): PromptFilter {
  return {
    space,
    categoryId: "all",
    onlyTrash: false,
    onlyInBoard: true,
    tag: "",
    query: "",
    sortBy,
  };
}

export function resolveNavTitle(
  nav: NavSelection,
  categories: readonly CategoryItem[],
): string {
  switch (nav.kind) {
    case "todo":
      return "待办";
    case "all":
      return "全部";
    case "trash":
      return "回收站";
    case "uncategorized":
      return "未分类";
    case "category": {
      const found = categories.find((item) => item.id === nav.categoryId);
      return found ? found.name : "全部";
    }
  }
}

export function resolveBoardModeNav(nav: NavSelection): NavSelection {
  return nav.kind === "trash" || nav.kind === "todo" ? { kind: "all" } : nav;
}

export function formatErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }
  if (typeof err === "string" && err.trim()) {
    return err;
  }
  return "操作失败，请稍后重试";
}

export function isVaultLockedError(err: unknown): boolean {
  const message = formatErrorMessage(err).toLowerCase();
  return (
    message.includes("vault locked") ||
    message.includes("vault is locked") ||
    message.includes("invalid vault session token") ||
    message.includes("已锁定") ||
    message.includes("会话已失效") ||
    message.includes("errvaultlocked")
  );
}
