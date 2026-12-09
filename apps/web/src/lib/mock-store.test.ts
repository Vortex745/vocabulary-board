import { describe, expect, test } from "bun:test";
import { createMockBridge } from "./mock-store";

describe("mock bridge lifecycle", () => {
  test("supports category deletion fallback to uncategorized and trash isolation", async () => {
    const bridge = createMockBridge();
    const cat = await bridge.categories.create("public", "临时分类", "");
    const created = await bridge.prompts.create(
      {
        space: "public",
        categoryId: cat.id,
        title: "测试词条",
        content: "请总结会议纪要",
        tags: ["测试", "测试", "  "],
        inBoard: false,
      },
      "",
    );
    expect(created.tags).toEqual(["测试"]);

    await bridge.categories.delete(cat.id, "");
    const afterCatDelete = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "uncategorized",
        onlyTrash: false,
        tag: "",
        query: "测试词条",
        sortBy: "updatedAt",
      },
      "",
    );
    expect(afterCatDelete.some((item) => item.id === created.id && item.categoryId === null)).toBe(true);

    await bridge.prompts.softDelete(created.id, "");
    const activeList = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "all",
        onlyTrash: false,
        tag: "",
        query: "",
        sortBy: "updatedAt",
      },
      "",
    );
    expect(activeList.some((item) => item.id === created.id)).toBe(false);

    await bridge.prompts.restore(created.id, "");
    const copied = await bridge.prompts.recordCopy(created.id, "请总结 会议纪要", "");
    expect(copied.copyCount).toBe(1);
    expect(copied.lastCopiedAt).not.toBeNull();
  });

  test("toggleBoard flips and persists inBoard and list honours onlyInBoard", async () => {
    const bridge = createMockBridge();
    const boardFilter = {
      space: "public",
      categoryId: "all",
      onlyTrash: false,
      onlyInBoard: true,
      tag: "",
      query: "",
      sortBy: "updatedAt",
    } as const;

    const seeded = await bridge.prompts.list(boardFilter, "");
    expect(seeded.length).toBe(3);
    expect(seeded.every((item) => item.inBoard)).toBe(true);

    const created = await bridge.prompts.create(
      {
        space: "public",
        categoryId: null,
        title: "看板开关验证",
        content: "请把这段内容改写得更简洁。",
        tags: [],
        inBoard: false,
      },
      "",
    );
    expect(created.inBoard).toBe(false);
    expect(
      (await bridge.prompts.list(boardFilter, "")).some((item) => item.id === created.id),
    ).toBe(false);

    const toggledOn = await bridge.prompts.toggleBoard(created.id, "");
    expect(toggledOn.inBoard).toBe(true);
    expect(
      (await bridge.prompts.list(boardFilter, "")).some((item) => item.id === created.id),
    ).toBe(true);

    const toggledOff = await bridge.prompts.toggleBoard(created.id, "");
    expect(toggledOff.inBoard).toBe(false);

    const afterOff = await bridge.prompts.list(boardFilter, "");
    expect(afterOff.some((item) => item.id === created.id)).toBe(false);
    expect(afterOff.every((item) => item.inBoard)).toBe(true);
  });

  test("enforces vault auth, cross-space move, and reset wipe", async () => {
    const bridge = createMockBridge();
    await expect(bridge.prompts.list({
      space: "vault",
      categoryId: "all",
      onlyTrash: false,
      tag: "",
      query: "",
      sortBy: "updatedAt",
    }, "")).rejects.toThrow();

    const { token } = await bridge.vault.setup("secret-1234");
    const vaultPrompt = await bridge.prompts.create(
      {
        space: "vault",
        categoryId: null,
        title: "私密密钥提示",
        content: "仅本地可见的提示词",
        tags: ["机密"],
        inBoard: false,
      },
      token,
    );

    const movedToPublic = await bridge.prompts.moveSpace(vaultPrompt.id, "public", null, token);
    expect(movedToPublic.space).toBe("public");

    const movedBack = await bridge.prompts.moveSpace(vaultPrompt.id, "vault", null, token);
    expect(movedBack.space).toBe("vault");

    await bridge.vault.lock();
    await expect(
      bridge.prompts.list(
        {
          space: "vault",
          categoryId: "all",
          onlyTrash: false,
          tag: "",
          query: "",
          sortBy: "updatedAt",
        },
        token,
      ),
    ).rejects.toThrow();

    await expect(bridge.vault.resetAndWipe("WRONG")).rejects.toThrow();
    await bridge.vault.resetAndWipe("RESET");
    const status = await bridge.vault.status();
    expect(status).toEqual({ initialized: false, unlocked: false });
  });

  test("manages board mode and pin window state transitions", async () => {
    const bridge = createMockBridge();

    expect(await bridge.window.getState()).toEqual({ boardMode: false, pinned: false });
    expect(await bridge.window.setBoardPinned(true)).toEqual({
      boardMode: false,
      pinned: false,
    });

    expect(await bridge.window.enterBoardMode()).toEqual({
      boardMode: true,
      pinned: false,
    });
    expect(await bridge.window.setBoardPinned(true)).toEqual({
      boardMode: true,
      pinned: true,
    });
    expect(await bridge.window.enterBoardMode()).toEqual({
      boardMode: true,
      pinned: true,
    });
    expect(await bridge.window.setBoardPinned(false)).toEqual({
      boardMode: true,
      pinned: false,
    });

    await bridge.window.setBoardPinned(true);
    expect(await bridge.window.exitBoardMode()).toEqual({
      boardMode: false,
      pinned: false,
    });
    expect(await bridge.window.getState()).toEqual({ boardMode: false, pinned: false });

    const unsubscribe = bridge.subscribeToggleBoardMode(() => {});
    expect(() => unsubscribe()).not.toThrow();

    const maximisedEvents: boolean[] = [];
    const unsubscribeMax = bridge.subscribeWindowMaximised((value) => {
      maximisedEvents.push(value);
    });
    expect(await bridge.window.isMaximised()).toBe(false);
    expect(await bridge.window.toggleMaximise()).toBe(true);
    expect(await bridge.window.isMaximised()).toBe(true);
    await bridge.window.enterBoardMode();
    expect(await bridge.window.isMaximised()).toBe(false);
    await bridge.window.exitBoardMode();
    expect(await bridge.window.isMaximised()).toBe(true);
    expect(maximisedEvents).toEqual([true, false, true]);
    await expect(bridge.window.minimise()).resolves.toBeUndefined();
    await expect(bridge.window.close()).resolves.toBeUndefined();
    await expect(bridge.window.syncTheme(true)).resolves.toBeUndefined();
    expect(() => unsubscribeMax()).not.toThrow();
  });

  test("starts with zero default tags and supports custom tag CRUD, cascade, and vault wipe", async () => {
    const bridge = createMockBridge();

    const initialActive = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "all",
        onlyTrash: false,
        tag: "",
        query: "",
        sortBy: "updatedAt",
      },
      "",
    );
    const initialTrash = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "all",
        onlyTrash: true,
        tag: "",
        query: "",
        sortBy: "updatedAt",
      },
      "",
    );
    expect([...initialActive, ...initialTrash].every((item) => item.tags.length === 0)).toBe(true);
    expect(await bridge.tags.list("public", "")).toEqual([]);

    await expect(bridge.tags.create("public", "   ", "")).rejects.toThrow();

    const createdTag = await bridge.tags.create("public", "  工作流  ", "");
    expect(createdTag.name).toBe("工作流");

    const dupTag = await bridge.tags.create("public", "工作流", "");
    expect(dupTag.id).toBe(createdTag.id);

    const alphaTag = await bridge.tags.create("public", "Alpha", "");
    const dupAlpha = await bridge.tags.create("public", "alpha", "");
    expect(dupAlpha.id).toBe(alphaTag.id);
    expect(dupAlpha.name).toBe("Alpha");

    const prompt = await bridge.prompts.create(
      {
        space: "public",
        categoryId: null,
        title: "标签级联测试",
        content: "验证标签重命名与删除级联",
        tags: ["Alpha", "Extra"],
        inBoard: false,
      },
      "",
    );

    const publicTagsAfterPrompt = await bridge.tags.list("public", "");
    expect(publicTagsAfterPrompt.map((item) => item.name)).toEqual(["工作流", "Alpha", "Extra"]);

    const renamed = await bridge.tags.rename(alphaTag.id, "Beta", "");
    expect(renamed.name).toBe("Beta");
    await expect(bridge.tags.rename(createdTag.id, "beta", "")).rejects.toThrow();

    const afterRename = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "all",
        onlyTrash: false,
        tag: "Beta",
        query: "",
        sortBy: "updatedAt",
      },
      "",
    );
    expect(afterRename.length).toBe(1);
    expect(afterRename[0]?.id).toBe(prompt.id);
    expect(afterRename[0]?.tags).toEqual(["Beta", "Extra"]);

    await bridge.tags.delete(alphaTag.id, "");
    const afterDelete = await bridge.prompts.list(
      {
        space: "public",
        categoryId: "all",
        onlyTrash: false,
        tag: "",
        query: "标签级联测试",
        sortBy: "updatedAt",
      },
      "",
    );
    expect(afterDelete[0]?.tags).toEqual(["Extra"]);
    expect((await bridge.tags.list("public", "")).map((item) => item.name)).toEqual([
      "工作流",
      "Extra",
    ]);

    const { token } = await bridge.vault.setup("tag-secret-1234");
    const vTag = await bridge.tags.create("vault", "机密标签", token);
    const vPrompt = await bridge.prompts.create(
      {
        space: "vault",
        categoryId: null,
        title: "私密标签验证",
        content: "仅私密区可见",
        tags: ["机密标签"],
        inBoard: false,
      },
      token,
    );
    await bridge.tags.rename(vTag.id, "绝密标签", token);
    const vaultListed = await bridge.prompts.list(
      {
        space: "vault",
        categoryId: "all",
        onlyTrash: false,
        tag: "绝密标签",
        query: "",
        sortBy: "updatedAt",
      },
      token,
    );
    expect(vaultListed.length).toBe(1);
    expect(vaultListed[0]?.id).toBe(vPrompt.id);

    await bridge.vault.resetAndWipe("RESET");
    const { token: freshToken } = await bridge.vault.setup("fresh-secret-5678");
    expect(await bridge.tags.list("vault", freshToken)).toEqual([]);
    expect((await bridge.tags.list("public", "")).map((item) => item.name)).toEqual([
      "工作流",
      "Extra",
    ]);
  });
});
