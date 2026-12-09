import type { VaultStatus, WindowState } from "@vocabulary-board/core";

export type TrayMenuActionId = "show" | "toggle-board" | "lock-vault" | "quit";

export interface TrayMenuDerivedState {
  boardLabel: string;
  boardStatusTag: string | null;
  vaultDisabled: boolean;
  vaultStatusTag: string;
  hotkeyLabel: string;
  headerStatusKind: "board" | "vault" | null;
}

export function formatHotkeyBadge(hotkey: string): string {
  const trimmed = hotkey.trim();
  if (!trimmed) {
    return "";
  }
  return trimmed
    .split("+")
    .map((part) => {
      const clean = part.trim();
      if (!clean) {
        return "";
      }
      const lower = clean.toLowerCase();
      if (lower === "cmdorctrl" || lower === "ctrl" || lower === "control") {
        return "Ctrl";
      }
      if (lower === "alt" || lower === "option" || lower === "optionoralt") {
        return "Alt";
      }
      if (lower === "shift") {
        return "Shift";
      }
      if (lower === "space") {
        return "Space";
      }
      if (clean.length === 1) {
        return clean.toUpperCase();
      }
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    })
    .filter(Boolean)
    .join("+");
}

export function resolveTrayMenuState(
  windowState: WindowState,
  vaultStatus: VaultStatus,
  globalHotkey: string,
): TrayMenuDerivedState {
  const vaultUnlocked = vaultStatus.initialized && vaultStatus.unlocked;
  const vaultStatusTag = !vaultStatus.initialized
    ? "未启用"
    : vaultUnlocked
      ? "已解锁"
      : "已锁定";

  return {
    boardLabel: windowState.boardMode ? "退出看板模式" : "进入看板模式",
    boardStatusTag: windowState.boardMode
      ? windowState.pinned
        ? "已置顶"
        : "看板中"
      : null,
    vaultDisabled: !vaultUnlocked,
    vaultStatusTag,
    hotkeyLabel: formatHotkeyBadge(globalHotkey),
    headerStatusKind: windowState.boardMode
      ? "board"
      : vaultUnlocked
        ? "vault"
        : null,
  };
}

export function findNextEnabledIndex(
  disabledFlags: readonly boolean[],
  currentIndex: number,
  direction: 1 | -1,
): number {
  const total = disabledFlags.length;
  if (total === 0) {
    return -1;
  }
  for (let step = 1; step <= total; step += 1) {
    const start = currentIndex < 0 ? (direction === 1 ? -1 : 0) : currentIndex;
    const candidate = (start + direction * step + total) % total;
    if (!disabledFlags[candidate]) {
      return candidate;
    }
  }
  return -1;
}
