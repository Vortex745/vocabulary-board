import { describe, expect, test } from "bun:test";
import type { TodoItem } from "@vocabulary-board/core";
import {
  countPendingTodos,
  MAX_TODO_NOTE_LENGTH,
  MAX_TODO_TITLE_LENGTH,
  nextPendingTopSortOrder,
  normalizeTodoNote,
  normalizeTodoTitle,
  sortTodos,
  swapTodoOrder,
} from "./todo-helpers";

function makeTodo(id: string, completed: boolean, sortOrder: number, completedAt: string | null = null): TodoItem {
  return {
    id,
    title: id,
    note: "",
    completed,
    sortOrder,
    createdAt: "2026-12-16T08:00:00Z",
    updatedAt: "2026-12-16T08:00:00Z",
    completedAt,
  };
}

describe("todo helpers", () => {
  test("normalizes title/note and enforces limits", () => {
    expect(normalizeTodoTitle("  写周报  ")).toBe("写周报");
    expect(normalizeTodoNote("  第一行\n第二行  ")).toBe("第一行\n第二行");
    expect(() => normalizeTodoTitle("   ")).toThrow();
    expect(() => normalizeTodoTitle("好".repeat(MAX_TODO_TITLE_LENGTH + 1))).toThrow();
    expect(() => normalizeTodoNote("注".repeat(MAX_TODO_NOTE_LENGTH + 1))).toThrow();
    expect(Array.from(normalizeTodoTitle("好".repeat(MAX_TODO_TITLE_LENGTH))).length).toBe(
      MAX_TODO_TITLE_LENGTH,
    );
  });

  test("sorts pending first by sortOrder and completed by completedAt desc", () => {
    const items = [
      makeTodo("done-old", true, -10, "2026-12-16T08:00:00Z"),
      makeTodo("pending-low", false, 0),
      makeTodo("done-new", true, 20, "2026-12-16T10:00:00Z"),
      makeTodo("pending-top", false, -1),
    ];
    expect(sortTodos(items).map((item) => item.id)).toEqual([
      "pending-top",
      "pending-low",
      "done-new",
      "done-old",
    ]);
  });

  test("computes pending count and next top sort order", () => {
    expect(countPendingTodos([])).toBe(0);
    expect(
      countPendingTodos([
        makeTodo("a", false, 0),
        makeTodo("b", true, -1, "2026-12-16T08:00:00Z"),
        makeTodo("c", false, 2),
      ]),
    ).toBe(2);
    expect(nextPendingTopSortOrder([])).toBe(0);
    expect(nextPendingTopSortOrder([makeTodo("done", true, -99, "2026-12-16T08:00:00Z")])).toBe(0);
    expect(
      nextPendingTopSortOrder([
        makeTodo("a", false, 3),
        makeTodo("b", false, 1),
        makeTodo("done", true, -50, "2026-12-16T08:00:00Z"),
      ]),
    ).toBe(0);
    expect(
      nextPendingTopSortOrder([
        makeTodo("a", false, 3),
        makeTodo("b", false, -2),
      ]),
    ).toBe(-3);
  });

  test("swaps adjacent pending ids within bounds", () => {
    expect(swapTodoOrder(["a", "b", "c"], 1, "up")).toEqual(["b", "a", "c"]);
    expect(swapTodoOrder(["a", "b", "c"], 1, "down")).toEqual(["a", "c", "b"]);
    expect(swapTodoOrder(["a", "b", "c"], 0, "up")).toEqual(["a", "b", "c"]);
    expect(swapTodoOrder(["a", "b", "c"], 2, "down")).toEqual(["a", "b", "c"]);
  });
});
