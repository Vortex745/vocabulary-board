import { describe, expect, test } from "bun:test";
import type { TodoItem } from "@vocabulary-board/core";
import { createMockBridge } from "./mock-store";
import { sortTodos } from "./todo-helpers";

function todo(partial: Partial<TodoItem> & Pick<TodoItem, "id" | "title">): TodoItem {
  return {
    note: "",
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

    const a = await bridge.todos.create("  A  ", "  note a  ");
    expect(a.title).toBe("A");
    expect(a.note).toBe("note a");
    expect(a.completed).toBe(false);
    expect(a.completedAt).toBeNull();

    const b = await bridge.todos.create("B", "");
    const c = await bridge.todos.create("C", "");
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual(["C", "B", "A"]);

    await bridge.todos.reorder([a.id, c.id, b.id]);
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

    const updated = await bridge.todos.update(c.id, "  C2  ", "  updated  ");
    expect(updated.title).toBe("C2");
    expect(updated.note).toBe("updated");
    expect(updated.completed).toBe(true);

    const removed = await bridge.todos.clearCompleted();
    expect(removed).toBe(3);
    expect(await bridge.todos.list()).toEqual([]);
    expect(await bridge.todos.clearCompleted()).toBe(0);

    const d = await bridge.todos.create("D", "");
    const e = await bridge.todos.create("E", "");
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual(["E", "D"]);
    await bridge.todos.delete(d.id);
    expect((await bridge.todos.list()).map((item) => item.id)).toEqual([e.id]);
  });

  test("validates titles, notes, ids, and reorder payloads", async () => {
    const bridge = createMockBridge();
    await expect(bridge.todos.create("   ", "note")).rejects.toThrow();
    await expect(bridge.todos.create("x".repeat(201), "")).rejects.toThrow();
    await expect(bridge.todos.create("ok", "x".repeat(2001))).rejects.toThrow();
    const maxTitle = await bridge.todos.create("好".repeat(200), "注".repeat(2000));
    expect(Array.from(maxTitle.title).length).toBe(200);
    expect(Array.from(maxTitle.note).length).toBe(2000);

    const a = await bridge.todos.create("A", "");
    const b = await bridge.todos.create("B", "");
    const c = await bridge.todos.create("C", "");
    const done = await bridge.todos.create("Done", "");
    await bridge.todos.setCompleted(done.id, true);

    await expect(bridge.todos.reorder([a.id, ""])).rejects.toThrow();
    await expect(bridge.todos.reorder([a.id, a.id, b.id])).rejects.toThrow();
    await expect(bridge.todos.reorder([a.id, b.id, "missing"])).rejects.toThrow();
    await expect(bridge.todos.reorder([a.id, b.id])).rejects.toThrow();
    await expect(bridge.todos.reorder([a.id, b.id, c.id, done.id])).rejects.toThrow();
    expect((await bridge.todos.list()).map((item) => item.title)).toEqual([
      "C",
      "B",
      "A",
      maxTitle.title,
      "Done",
    ]);

    await expect(bridge.todos.update("missing", "x", "")).rejects.toThrow();
    await expect(bridge.todos.update(a.id, "  ", "")).rejects.toThrow();
    await expect(bridge.todos.setCompleted("missing", true)).rejects.toThrow();
    await expect(bridge.todos.delete("missing")).rejects.toThrow();

    await bridge.todos.reorder([b.id, c.id, a.id, maxTitle.id]);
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
    await expect(bridge.todos.reorder([])).resolves.toBeUndefined();
  });

  test("is idempotent for repeated completion state changes", async () => {
    const bridge = createMockBridge();
    const item = await bridge.todos.create("Idempotent", "");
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
