import { describe, expect, test } from "bun:test";
import {
  findNextEnabledIndex,
  formatHotkeyBadge,
  resolveTrayMenuState,
} from "./tray-helpers";

describe("tray-helpers", () => {
  test("formatHotkeyBadge normalizes modifier casing", () => {
    expect(formatHotkeyBadge("alt+space")).toBe("Alt+Space");
    expect(formatHotkeyBadge("cmdorctrl + shift + k")).toBe("Ctrl+Shift+K");
    expect(formatHotkeyBadge("   ")).toBe("");
  });

  test("resolveTrayMenuState derives normal/board and vault statuses", () => {
    const idle = resolveTrayMenuState(
      { boardMode: false, pinned: false },
      { initialized: false, unlocked: false },
      "Alt+Space",
    );
    expect(idle).toEqual({
      boardLabel: "进入看板模式",
      boardStatusTag: null,
      vaultDisabled: true,
      vaultStatusTag: "未启用",
      hotkeyLabel: "Alt+Space",
      headerStatusKind: null,
    });

    const unlocked = resolveTrayMenuState(
      { boardMode: false, pinned: false },
      { initialized: true, unlocked: true },
      "Ctrl+Alt+V",
    );
    expect(unlocked.vaultDisabled).toBe(false);
    expect(unlocked.vaultStatusTag).toBe("已解锁");
    expect(unlocked.headerStatusKind).toBe("vault");

    const locked = resolveTrayMenuState(
      { boardMode: true, pinned: false },
      { initialized: true, unlocked: false },
      "Alt+Space",
    );
    expect(locked.boardLabel).toBe("退出看板模式");
    expect(locked.boardStatusTag).toBe("看板中");
    expect(locked.vaultDisabled).toBe(true);
    expect(locked.vaultStatusTag).toBe("已锁定");
    expect(locked.headerStatusKind).toBe("board");

    const pinned = resolveTrayMenuState(
      { boardMode: true, pinned: true },
      { initialized: true, unlocked: true },
      "Alt+Space",
    );
    expect(pinned.boardStatusTag).toBe("已置顶");
    expect(pinned.vaultDisabled).toBe(false);
  });

  test("findNextEnabledIndex skips disabled items and wraps around", () => {
    const flags = [false, false, true, false];
    expect(findNextEnabledIndex(flags, -1, 1)).toBe(0);
    expect(findNextEnabledIndex(flags, -1, -1)).toBe(3);
    expect(findNextEnabledIndex(flags, 1, 1)).toBe(3);
    expect(findNextEnabledIndex(flags, 3, -1)).toBe(1);
    expect(findNextEnabledIndex(flags, 3, 1)).toBe(0);
    expect(findNextEnabledIndex([true, true], 0, 1)).toBe(-1);
  });
});
