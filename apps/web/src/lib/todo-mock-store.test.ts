import { describe, expect, test } from "bun:test";
import type { TodoItem } from "@vocabulary-board/core";
import { createMockBridge } from "./mock-store";
import { sortTodos } from "./todo-helpers";

function todo(partial: Partial<TodoItem> & Pick<TodoItem, "id" | "title">): TodoItem {
  return {
    note: "",
    scope: "short",
    dueDate: null,
    completed: false,
    sortOrder: 0,
    createdAt: "2026-12-16T08:00:00.000Z",
    updatedAt: "2026-12-16T08:00:00.000Z",
    completedAt: null,
    ...partial,
  };
}

describe("mock bridge todos", () => {
  test("mirrors backend pending/completed ordering through full lifecycle", async () => {
    const bridge = createMockBridge();
    expect(await bridge.todos.list()).toEqual([]);

    const a = await bridge.todos.create("  A  ", "  note a  ", "short", "2026-12-18");
    expect(a.title).toBe("A");
    expect(a.note).toBe("note a");
    expect(a.completed).toBe(false);
    expect(a.completedAt).toBeNull();
    expect(a.scope).toBe("short");
    expect(a.dueDate).toBe("2026-12-18");

    const b = await bridge.todos.create("B", "", "short", null);
    const c = await bridge.todos.create("C", "", "short", null);
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual(["C", "B", "A"]);

    await bridge.todos.reorder("short", [a.id, c.id, b.id]);
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual(["A", "C", "B"]);

    const doneA = await bridge.todos.setCompleted(a.id, true);
    expect(doneA.completed).toBe(true);
    expect(doneA.completedAt).not.toBeNull();
    const doneC = await bridge.todos.setCompleted(c.id, true);
    expect(doneC.completedAt! > doneA.completedAt!).toBe(true);

    let list = await bridge.todos.list();
    expect(list.map((item) => [item.title, item.completed])).toEqual([
      ["B", false],
      ["C", true],
      ["A", true],
    ]);

    const reopenedA = await bridge.todos.setCompleted(a.id, false);
    expect(reopenedA.completed).toBe(false);
    expect(reopenedA.completedAt).toBeNull();
    list = await bridge.todos.list();
    expect(list.map((item) => item.title)).toEqual(["A", "B", "C"]);
    if (list[0] && list[1]) {
      expect(list[0].sortOrder).toBeLessThan(list[1].sortOrder);
    }

    const doneB = await bridge.todos.setCompleted(b.id, true);
    const doneA2 = await bridge.todos.setCompleted(a.id, true);
    expect(doneA2.completedAt! > doneB.completedAt!).toBe(true);
    list = await bridge.todos.list();
    expect(list.map((item) => item.title)).toEqual(["A", "B", "C"]);
    expect(list.every((item) => item.completed)).toBe(true);

    const updated = await bridge.todos.update(c.id, "  C2  ", "  updated  ", "short", null);
    expect(updated.title).toBe("C2");
    expect(updated.note).toBe("updated");
    expect(updated.completed).toBe(true);

    const removed = await bridge.todos.clearCompleted("short");
    expect(removed).toBe(3);
    expect(await bridge.todos.list()).toEqual([]);
    expect(await bridge.todos.clearCompleted("short")).toBe(0);

    const d = await bridge.todos.create("D", "", "short", null);
    const e = await bridge.todos.create("E", "", "short", null);
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual(["E", "D"]);
    await bridge.todos.delete(d.id);
    expect((await bridge.todos.list()).map((item) => item.id)).toEqual([e.id]);
  });

  test("validates titles, notes, ids, and reorder payloads", async () => {
    const bridge = createMockBridge();
    await expect(bridge.todos.create("   ", "note", "short", null)).rejects.toThrow();
    await expect(bridge.todos.create("x".repeat(201), "", "short", null)).rejects.toThrow();
    await expect(bridge.todos.create("ok", "x".repeat(2001), "short", null)).rejects.toThrow();
    await expect(bridge.todos.create("ok", "", "weekly" as never, null)).rejects.toThrow();
    await expect(bridge.todos.create("ok", "", "long", "2026-12-18")).rejects.toThrow();
    await expect(bridge.todos.create("ok", "", "short", "2026-02-30")).rejects.toThrow();
    const maxTitle = await bridge.todos.create("好".repeat(200), "注".repeat(2000), "short", null);
    expect(Array.from(maxTitle.title).length).toBe(200);
    expect(Array.from(maxTitle.note).length).toBe(2000);

    const a = await bridge.todos.create("A", "", "short", null);
    const b = await bridge.todos.create("B", "", "short", null);
    const c = await bridge.todos.create("C", "", "short", null);
    const done = await bridge.todos.create("Done", "", "short", null);
    await bridge.todos.setCompleted(done.id, true);

    await expect(bridge.todos.reorder("short", [a.id, ""])).rejects.toThrow();
    await expect(bridge.todos.reorder("short", [a.id, a.id, b.id])).rejects.toThrow();
    await expect(bridge.todos.reorder("short", [a.id, b.id, "missing"])).rejects.toThrow();
    await expect(bridge.todos.reorder("short", [a.id, b.id])).rejects.toThrow();
    await expect(bridge.todos.reorder("short", [a.id, b.id, c.id, done.id])).rejects.toThrow();
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "C",
      "B",
      "A",
      maxTitle.title,
      "Done",
    ]);

    await expect(bridge.todos.update("missing", "x", "", "short", null)).rejects.toThrow();
    await expect(bridge.todos.update(a.id, "  ", "", "short", null)).rejects.toThrow();
    await expect(bridge.todos.setCompleted("missing", true)).rejects.toThrow();
    await expect(bridge.todos.delete("missing")).rejects.toThrow();

    await bridge.todos.reorder("short", [b.id, c.id, a.id, maxTitle.id]);
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "B",
      "C",
      "A",
      maxTitle.title,
      "Done",
    ]);

    for (const id of [a.id, b.id, c.id, maxTitle.id]) {
      await bridge.todos.setCompleted(id, true);
    }
    await expect(bridge.todos.reorder("short", [])).resolves.toBeUndefined();
  });

  test("keeps short and long scopes isolated with per-scope reorder and clearing", async () => {
    const bridge = createMockBridge();
    const shortA = await bridge.todos.create("短期A", "", "short", "2026-12-18");
    const shortB = await bridge.todos.create("短期B", "", "short", null);
    const longA = await bridge.todos.create("长期A", "", "long", null);
    const longB = await bridge.todos.create("长期B", "", "long", null);

    expect(shortA.dueDate).toBe("2026-12-18");
    expect(longA.dueDate).toBeNull();
    expect(longA.scope).toBe("long");
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "短期B",
      "短期A",
      "长期B",
      "长期A",
    ]);

    await expect(bridge.todos.reorder("short", [shortA.id, shortB.id, longA.id])).rejects.toThrow();
    await expect(bridge.todos.reorder("short", [shortA.id])).rejects.toThrow();
    await bridge.todos.reorder("short", [shortA.id, shortB.id]);
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "短期A",
      "短期B",
      "长期B",
      "长期A",
    ]);

    const moved = await bridge.todos.update(shortA.id, "短期A", "", "long", null);
    expect(moved.scope).toBe("long");
    expect(moved.dueDate).toBeNull();
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "短期B",
      "短期A",
      "长期B",
      "长期A",
    ]);

    await bridge.todos.setCompleted(shortB.id, true);
    await bridge.todos.setCompleted(longB.id, true);
    expect(await bridge.todos.clearCompleted("short")).toBe(1);
    const remaining = await bridge.todos.list();
    expect(remaining.map((item) => item.title)).toEqual(["短期A", "长期A", "长期B"]);
    expect(remaining[2]?.completed).toBe(true);
  });

  test("is idempotent for repeated completion state changes", async () => {
    const bridge = createMockBridge();
    const item = await bridge.todos.create("Idempotent", "", "short", null);
    const first = await bridge.todos.setCompleted(item.id, true);
    const second = await bridge.todos.setCompleted(item.id, true);
    expect(second.completedAt).toBe(first.completedAt);

    const pending1 = await bridge.todos.setCompleted(item.id, false);
    const pending2 = await bridge.todos.setCompleted(item.id, false);
    expect(pending2.sortOrder).toBe(pending1.sortOrder);
  });
});

describe("sortTodos helper", () => {
  test("orders pending by sortOrder and completed by completedAt desc", () => {
    const items: TodoItem[] = [
      todo({ id: "c1", title: "old done", completed: true, completedAt: "2026-12-16T08:00:00Z", sortOrder: -5 }),
      todo({ id: "p2", title: "second", sortOrder: 1 }),
      todo({ id: "p1", title: "first", sortOrder: 0 }),
      todo({ id: "c2", title: "new done", completed: true, completedAt: "2026-12-16T09:00:00Z", sortOrder: -9 }),
    ];
    expect(sortTodos(items).map((item) => item.id)).toEqual(["p1", "p2", "c2", "c1"]);
  });
});
