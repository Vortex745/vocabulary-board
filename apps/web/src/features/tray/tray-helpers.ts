import type { VaultStatus, WindowState } from "@vocabulary-board/core";

export type TrayMenuActionId = "show" | "toggle-board" | "lock-vault" | "quit";

export interface TrayMenuDerivedState {
  boardLabel: string;
  boardStatusTag: string | null;
  vaultDisabled: boolean;
  vaultStatusTag: string;
  headerStatusKind: "board" | "vault" | null;
}

export function resolveTrayMenuState(
  windowState: WindowState,
  vaultStatus: VaultStatus,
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
