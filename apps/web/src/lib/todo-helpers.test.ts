import { describe, expect, test } from "bun:test";
import type { TodoItem } from "@vocabulary-board/core";
import {
  classifyTodoDueDate,
  countPendingTodos,
  describeTodoDueDate,
  formatCompactTodoDate,
  formatLocalTodoDate,
  formatTodoDueDateLabel,
  getCurrentLocalDate,
  MAX_TODO_NOTE_LENGTH,
  MAX_TODO_TITLE_LENGTH,
  nextPendingTopSortOrder,
  normalizeTodoDueDate,
  normalizeTodoNote,
  normalizeTodoScope,
  normalizeTodoTitle,
  parseLocalTodoDate,
  sortTodos,
  swapTodoOrder,
} from "./todo-helpers";

function makeTodo(
  id: string,
  completed: boolean,
  sortOrder: number,
  completedAt: string | null = null,
  scope: TodoItem["scope"] = "short",
): TodoItem {
  return {
    id,
    title: id,
    note: "",
    scope,
    dueDate: null,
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
    expect(nextPendingTopSortOrder([], "short")).toBe(0);
    expect(
      nextPendingTopSortOrder([makeTodo("done", true, -99, "2026-12-16T08:00:00Z")], "short"),
    ).toBe(0);
    expect(
      nextPendingTopSortOrder(
        [
          makeTodo("a", false, 3),
          makeTodo("b", false, 1),
          makeTodo("done", true, -50, "2026-12-16T08:00:00Z"),
        ],
        "short",
      ),
    ).toBe(0);
    expect(
      nextPendingTopSortOrder(
        [
          makeTodo("a", false, 3),
          makeTodo("b", false, -2),
          makeTodo("long", false, -99, null, "long"),
        ],
        "short",
      ),
    ).toBe(-3);
    expect(
      nextPendingTopSortOrder(
        [makeTodo("long", false, 5, null, "long")],
        "short",
      ),
    ).toBe(0);
    expect(
      nextPendingTopSortOrder(
        [makeTodo("long", false, 5, null, "long")],
        "long",
      ),
    ).toBe(4);
  });

  test("sorts short scope before long scope inside pending and completed", () => {
    const items = [
      makeTodo("long-pending", false, -99, null, "long"),
      makeTodo("short-pending", false, 5, null, "short"),
      makeTodo("long-done", true, 0, "2026-12-16T10:00:00Z", "long"),
      makeTodo("short-done", true, 0, "2026-12-16T09:00:00Z", "short"),
    ];
    expect(sortTodos(items).map((item) => item.id)).toEqual([
      "short-pending",
      "long-pending",
      "short-done",
      "long-done",
    ]);
  });

  test("normalizes scope and due dates with local calendar semantics", () => {
    expect(normalizeTodoScope(" short ")).toBe("short");
    expect(normalizeTodoScope("long")).toBe("long");
    expect(() => normalizeTodoScope("weekly")).toThrow();

    expect(normalizeTodoDueDate("short", "")).toBeNull();
    expect(normalizeTodoDueDate("short", " 2026-12-18 ")).toBe("2026-12-18");
    expect(normalizeTodoDueDate("long", null)).toBeNull();
    expect(normalizeTodoDueDate("long", "")).toBeNull();
    expect(() => normalizeTodoDueDate("long", "2026-12-18")).toThrow();
    expect(() => normalizeTodoDueDate("short", "2026-02-30")).toThrow();
    expect(() => normalizeTodoDueDate("short", "2026-1-5")).toThrow();
    expect(() => normalizeTodoDueDate("short", "2026-12-18T00:00:00Z")).toThrow();

    const local = new Date(2026, 11, 18, 23, 30, 0);
    expect(formatLocalTodoDate(local)).toBe("2026-12-18");
    expect(parseLocalTodoDate("2026-12-18").getDate()).toBe(18);
    expect(formatTodoDueDateLabel("2026-12-18", local)).toBe("今天");
    expect(formatTodoDueDateLabel("2026-12-19", local)).toBe("明天");
    expect(formatTodoDueDateLabel("2026-12-25", local)).toBe("12月25日");
    expect(formatTodoDueDateLabel("2027-01-03", local)).toBe("2027年1月3日");

    expect(classifyTodoDueDate("2026-12-17", "2026-12-18")).toBe("overdue");
    expect(classifyTodoDueDate("2026-12-18", "2026-12-18")).toBe("today");
    expect(classifyTodoDueDate("2026-12-19", "2026-12-18")).toBe("upcoming");

    expect(getCurrentLocalDate(local)).toBe("2026-12-18");
    expect(
      getCurrentLocalDate(new Date(2026, 11, 18, 23, 59, 59)),
    ).toBe("2026-12-18");
    expect(formatCompactTodoDate("2026-12-20", "2026-12-18")).toBe("12/20");
    expect(formatCompactTodoDate("2026-01-05", "2026-12-18")).toBe("1/5");
    expect(formatCompactTodoDate("2027-01-03", "2026-12-18")).toBe(
      "2027/1/3",
    );
    expect(formatCompactTodoDate("2027-01-03", "2027-02-01")).toBe("1/3");
    expect(describeTodoDueDate("2026-12-15", "2026-12-18")).toBe(
      "已逾期，截止 2026-12-15",
    );
    expect(describeTodoDueDate("2026-12-18", "2026-12-18")).toBe(
      "今天到期，2026-12-18",
    );
    expect(describeTodoDueDate("2026-12-20", "2026-12-18")).toBe(
      "截止 2026-12-20",
    );
  });

  test("swaps adjacent pending ids within bounds", () => {
    expect(swapTodoOrder(["a", "b", "c"], 1, "up")).toEqual(["b", "a", "c"]);
    expect(swapTodoOrder(["a", "b", "c"], 1, "down")).toEqual(["a", "c", "b"]);
    expect(swapTodoOrder(["a", "b", "c"], 0, "up")).toEqual(["a", "b", "c"]);
    expect(swapTodoOrder(["a", "b", "c"], 2, "down")).toEqual(["a", "b", "c"]);
  });
});
