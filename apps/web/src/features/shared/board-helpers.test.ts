import { describe, expect, test } from "bun:test";
import type { CategoryItem, PromptItem } from "@vocabulary-board/core";
import {
  buildBoardFilter,
  buildPromptFilter,
  deriveSidebarCounts,
  deriveSpaceTagCounts,
  getToggledThemeMode,
  isVaultLockedError,
  resolveBoardModeNav,
  resolveEffectiveDark,
  resolveNavTitle,
  swapCategoryIds,
  validateHotkeyInput,
} from "./board-helpers";

const SAMPLE_PROMPTS: PromptItem[] = [
  {
    id: "p1",
    space: "public",
    categoryId: "cat-1",
    title: "代码审查",
    content: "请审查这段改动",
    tags: ["Go", "Review"],
    inBoard: true,
    copyCount: 5,
    lastCopiedAt: null,
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    deletedAt: null,
  },
  {
    id: "p2",
    space: "public",
    categoryId: null,
    title: "极简翻译",
    content: "翻译为英文",
    tags: ["Go"],
    inBoard: false,
    copyCount: 2,
    lastCopiedAt: null,
    createdAt: "2026-12-02T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
    deletedAt: null,
  },
  {
    id: "p3",
    space: "public",
    categoryId: "cat-1",
    title: "已删除模板",
    content: "旧内容",
    tags: ["废弃"],
    inBoard: false,
    copyCount: 1,
    lastCopiedAt: null,
    createdAt: "2026-12-03T00:00:00Z",
    updatedAt: "2026-12-03T00:00:00Z",
    deletedAt: "2026-12-05T00:00:00Z",
  },
];

describe("board helpers", () => {
  test("deriveSidebarCounts and deriveSpaceTagCounts exclude trashed items", () => {
    const counts = deriveSidebarCounts(SAMPLE_PROMPTS, 1);
    expect(counts).toEqual({
      todoCount: 0,
      allCount: 2,
      trashCount: 1,
      uncategorizedCount: 1,
      categoryCounts: { "cat-1": 1 },
    });

    const countsWithTodos = deriveSidebarCounts(SAMPLE_PROMPTS, 1, [
      {
        id: "t1",
        title: "待办一",
        note: "",
        scope: "short",
        dueDate: null,
        completed: false,
        sortOrder: 0,
        createdAt: "2026-12-16T08:00:00Z",
        updatedAt: "2026-12-16T08:00:00Z",
        completedAt: null,
      },
      {
        id: "t2",
        title: "待办二",
        note: "",
        scope: "short",
        dueDate: null,
        completed: true,
        sortOrder: -1,
        createdAt: "2026-12-16T08:00:00Z",
        updatedAt: "2026-12-16T08:01:00Z",
        completedAt: "2026-12-16T08:01:00Z",
      },
    ]);
    expect(countsWithTodos.todoCount).toBe(1);

    const tags = deriveSpaceTagCounts(SAMPLE_PROMPTS);
    expect(tags).toEqual([
      { tag: "Go", count: 2 },
      { tag: "Review", count: 1 },
    ]);
  });

  test("swapCategoryIds reorders safely within bounds", () => {
    expect(swapCategoryIds(["a", "b", "c"], 1, "up")).toEqual(["b", "a", "c"]);
    expect(swapCategoryIds(["a", "b", "c"], 1, "down")).toEqual(["a", "c", "b"]);
    expect(swapCategoryIds(["a", "b", "c"], 0, "up")).toEqual(["a", "b", "c"]);
    expect(swapCategoryIds(["a", "b", "c"], 2, "down")).toEqual(["a", "b", "c"]);
  });

  test("validateHotkeyInput checks modifier and trigger key", () => {
    expect(validateHotkeyInput("Alt+Space")).toBeNull();
    expect(validateHotkeyInput("Ctrl+Shift+Space")).toBeNull();
    expect(validateHotkeyInput("Ctrl+Alt+P")).toBeNull();
    expect(validateHotkeyInput("Super+Space")).toBeNull();
    expect(validateHotkeyInput("")).not.toBeNull();
    expect(validateHotkeyInput("Space")).not.toBeNull();
    expect(validateHotkeyInput("Ctrl+Shift")).not.toBeNull();
    expect(validateHotkeyInput("Win+Space")).not.toBeNull();
    expect(validateHotkeyInput("Foo+Space")).not.toBeNull();
  });

  test("theme helpers toggle effective appearance and resolve dark mode accurately", () => {
    expect(getToggledThemeMode(false)).toBe("dark");
    expect(getToggledThemeMode(true)).toBe("light");

    expect(resolveEffectiveDark("light", true)).toBe(false);
    expect(resolveEffectiveDark("dark", false)).toBe(true);
    expect(resolveEffectiveDark("system", true)).toBe(true);
    expect(resolveEffectiveDark("system", false)).toBe(false);
  });

  test("buildPromptFilter maps nav selections accurately", () => {
    expect(buildPromptFilter("public", { kind: "trash" }, "Go", "abc", "updatedAt")).toEqual({
      space: "public",
      categoryId: "all",
      onlyTrash: true,
      tag: "",
      query: "abc",
      sortBy: "updatedAt",
    });

    expect(
      buildPromptFilter("vault", { kind: "category", categoryId: "v1" }, "secret", "", "copyCount"),
    ).toEqual({
      space: "vault",
      categoryId: "v1",
      onlyTrash: false,
      tag: "secret",
      query: "",
      sortBy: "copyCount",
    });
  });

  test("buildBoardFilter returns the cross-category onlyInBoard filter", () => {
    expect(buildBoardFilter("public", "updatedAt")).toEqual({
      space: "public",
      categoryId: "all",
      onlyTrash: false,
      onlyInBoard: true,
      tag: "",
      query: "",
      sortBy: "updatedAt",
    });

    expect(buildBoardFilter("vault", "copyCount")).toEqual({
      space: "vault",
      categoryId: "all",
      onlyTrash: false,
      onlyInBoard: true,
      tag: "",
      query: "",
      sortBy: "copyCount",
    });
  });

  test("isVaultLockedError detects lock errors", () => {
    expect(isVaultLockedError(new Error("私密空间已锁定或会话已失效"))).toBe(true);
    expect(isVaultLockedError(new Error("vault locked"))).toBe(true);
    expect(isVaultLockedError(new Error("invalid vault session token"))).toBe(true);
    expect(isVaultLockedError(new Error("标题不能为空"))).toBe(false);
  });

  test("resolveNavTitle returns compact labels and resolves category names", () => {
    const categories: CategoryItem[] = [
      {
        id: "cat-1",
        space: "public",
        name: "开发",
        sortOrder: 0,
        createdAt: "2026-12-01T00:00:00Z",
        updatedAt: "2026-12-01T00:00:00Z",
      },
    ];
    expect(resolveNavTitle({ kind: "todo" }, categories)).toBe("待办");
    expect(resolveNavTitle({ kind: "all" }, categories)).toBe("全部");
    expect(resolveNavTitle({ kind: "trash" }, categories)).toBe("回收站");
    expect(resolveNavTitle({ kind: "uncategorized" }, categories)).toBe("未分类");
    expect(resolveNavTitle({ kind: "category", categoryId: "cat-1" }, categories)).toBe("开发");
    expect(resolveNavTitle({ kind: "category", categoryId: "missing" }, categories)).toBe("全部");
  });

  test("resolveBoardModeNav falls back from trash and todo to all and preserves other selections", () => {
    expect(resolveBoardModeNav({ kind: "trash" })).toEqual({ kind: "all" });
    expect(resolveBoardModeNav({ kind: "todo" })).toEqual({ kind: "all" });
    expect(resolveBoardModeNav({ kind: "all" })).toEqual({ kind: "all" });
    expect(resolveBoardModeNav({ kind: "uncategorized" })).toEqual({ kind: "uncategorized" });
    expect(resolveBoardModeNav({ kind: "category", categoryId: "cat-1" })).toEqual({
      kind: "category",
      categoryId: "cat-1",
    });
  });
});
