import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import type {
  AppSettings,
  ThemeMode,
  VaultStatus,
  WindowState,
} from "@vocabulary-board/core";
import { AppIcon, cn, motionTokens } from "@vocabulary-board/ui";
import {
  AppWindow,
  Kanban,
  Layers,
  Lock,
  Power,
} from "kubai-icons-react/line";
import { resolveEffectiveDark } from "../shared/board-helpers";
import { getBridge } from "../../lib/bridge";
import {
  findNextEnabledIndex,
  resolveTrayMenuState,
  type TrayMenuActionId,
} from "./tray-helpers";

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  globalHotkey: "Alt+Space",
  hideOnCopy: false,
  dataDir: "",
};

const DEFAULT_VAULT_STATUS: VaultStatus = {
  initialized: false,
  unlocked: false,
};

const DEFAULT_WINDOW_STATE: WindowState = {
  boardMode: false,
  pinned: false,
};

export function TrayMenuView() {
  const bridge = useMemo(() => getBridge(), []);
  const reduced = useReducedMotion() ?? false;
  const isPreviewMode = bridge.mode === "preview";

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [vaultStatus, setVaultStatus] =
    useState<VaultStatus>(DEFAULT_VAULT_STATUS);
  const [windowState, setWindowState] =
    useState<WindowState>(DEFAULT_WINDOW_STATE);
  const [overrideDark, setOverrideDark] = useState<boolean | null>(null);
  const [refreshSeq, setRefreshSeq] = useState(0);
  const [previewNotice, setPreviewNotice] = useState<string>("");
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return false;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    const loadSnapshot = async () => {
      try {
        const [loadedSettings, loadedVault, loadedWindow] = await Promise.all([
          bridge.settings.get(),
          bridge.vault.status(),
          bridge.window.getState(),
        ]);
        if (!active) {
          return;
        }
        setSettings(loadedSettings);
        setVaultStatus(loadedVault);
        setWindowState(loadedWindow);
        setOverrideDark(null);
      } catch {
        // Keep last known menu state if a transient refresh fails.
      }
    };

    void loadSnapshot();

    const offRefresh = bridge.subscribeTrayRefresh(() => {
      busyRef.current = false;
      setRefreshSeq((prev) => prev + 1);
      void loadSnapshot();
    });
    const offTheme = bridge.subscribeThemeChanged((isDark) => {
      setOverrideDark(isDark);
    });
    const offVaultLocked = bridge.subscribeVaultLocked(() => {
      setVaultStatus((prev) => ({ ...prev, unlocked: false }));
    });
    return () => {
      active = false;
      offRefresh();
      offTheme();
      offVaultLocked();
    };
  }, [bridge]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const updatePreference = () => setSystemPrefersDark(media.matches);
    updatePreference();
    media.addEventListener("change", updatePreference);
    return () => media.removeEventListener("change", updatePreference);
  }, []);

  const effectiveDark =
    overrideDark ?? resolveEffectiveDark(settings.theme, systemPrefersDark);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", effectiveDark);
  }, [effectiveDark]);

  const derived = useMemo(
    () =>
      resolveTrayMenuState(windowState, vaultStatus, settings.globalHotkey),
    [windowState, vaultStatus, settings.globalHotkey],
  );

  const disabledFlags = useMemo(
    () => [false, false, derived.vaultDisabled, false],
    [derived.vaultDisabled],
  );

  const runAction = useCallback(
    async (action: TrayMenuActionId) => {
      if (busyRef.current) {
        return;
      }
      busyRef.current = true;
      try {
        switch (action) {
          case "show":
            await bridge.window.showMain();
            if (isPreviewMode) {
              setPreviewNotice("已触发：显示主窗口");
            }
            break;
          case "toggle-board":
            await bridge.window.toggleBoardModeFromTray();
            if (isPreviewMode) {
              const next = windowState.boardMode
                ? await bridge.window.exitBoardMode()
                : await bridge.window.enterBoardMode();
              setWindowState(next);
              setPreviewNotice(
                next.boardMode ? "已切换至看板模式" : "已退出看板模式",
              );
            }
            break;
          case "lock-vault":
            if (derived.vaultDisabled) {
              return;
            }
            await bridge.window.hideTrayMenu();
            await bridge.vault.lock();
            setVaultStatus((prev) => ({ ...prev, unlocked: false }));
            if (isPreviewMode) {
              setPreviewNotice("已锁定私密空间");
            }
            break;
          case "quit":
            await bridge.window.quitApp();
            if (isPreviewMode) {
              setPreviewNotice("已触发：彻底退出");
            }
            break;
        }
      } finally {
        busyRef.current = false;
      }
    },
    [bridge, derived.vaultDisabled, isPreviewMode, windowState.boardMode],
  );

  const handleMenuKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.preventDefault();
        void bridge.window.hideTrayMenu();
        return;
      }

      const activeEl = document.activeElement;
      const currentIdx = itemRefs.current.findIndex((el) => el === activeEl);

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const next = findNextEnabledIndex(disabledFlags, currentIdx, 1);
        if (next >= 0) {
          itemRefs.current[next]?.focus();
        }
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        const prev = findNextEnabledIndex(disabledFlags, currentIdx, -1);
        if (prev >= 0) {
          itemRefs.current[prev]?.focus();
        }
        return;
      }

      if (event.key === "Home") {
        event.preventDefault();
        const first = findNextEnabledIndex(disabledFlags, -1, 1);
        if (first >= 0) {
          itemRefs.current[first]?.focus();
        }
        return;
      }

      if (event.key === "End") {
        event.preventDefault();
        const last = findNextEnabledIndex(disabledFlags, -1, -1);
        if (last >= 0) {
          itemRefs.current[last]?.focus();
        }
      }
    },
    [bridge, disabledFlags],
  );

  const menuSurface = (
    <motion.div
      key={refreshSeq}
      initial={reduced ? { opacity: 1 } : { opacity: 0.94, y: 3 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: motionTokens.duration.instant,
        ease: [...motionTokens.ease.enter],
      }}
      onKeyDown={handleMenuKeyDown}
      className={cn(
        "flex h-full w-full select-none flex-col bg-background p-1.5 text-foreground",
        !isPreviewMode && "border border-border-strong",
      )}
    >
      <div className="mb-1 flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border px-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <AppIcon icon={Layers} size={11} className="size-3" />
          </span>
          <span className="font-display truncate text-xs font-medium tracking-tight text-foreground">
            Vocabulary Board
          </span>
        </div>

        {derived.headerStatusKind === "board" ? (
          <span className="shrink-0 rounded-full border border-border bg-card px-1.5 py-0.5 text-[10px] font-medium leading-none text-foreground">
            {derived.boardStatusTag}
          </span>
        ) : derived.headerStatusKind === "vault" ? (
          <span
            aria-label="私密空间已解锁"
            title="私密空间已解锁"
            className="inline-flex size-1.5 shrink-0 rounded-full bg-(--color-success)"
          />
        ) : null}
      </div>

      <div
        role="menu"
        aria-label="系统托盘菜单"
        className="flex flex-1 flex-col gap-0.5"
      >
        <button
          ref={(el) => {
            itemRefs.current[0] = el;
          }}
          type="button"
          role="menuitem"
          onClick={() => void runAction("show")}
          className="group flex h-9 w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-card focus-visible:bg-card active:scale-[0.985]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AppIcon
              icon={AppWindow}
              size={15}
              className="size-3.5 text-muted-foreground transition-colors group-hover:text-foreground group-focus-visible:text-foreground"
            />
            <span className="truncate">显示主窗口</span>
          </span>
          {derived.hotkeyLabel ? (
            <kbd className="shrink-0 rounded-md border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground">
              {derived.hotkeyLabel}
            </kbd>
          ) : null}
        </button>

        <button
          ref={(el) => {
            itemRefs.current[1] = el;
          }}
          type="button"
          role="menuitem"
          onClick={() => void runAction("toggle-board")}
          className="group flex h-9 w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-card focus-visible:bg-card active:scale-[0.985]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AppIcon
              icon={Kanban}
              size={15}
              className={cn(
                "size-3.5 transition-colors",
                windowState.boardMode
                  ? "text-foreground"
                  : "text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground",
              )}
            />
            <span className="truncate">{derived.boardLabel}</span>
          </span>
          {windowState.boardMode ? (
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-foreground"
            />
          ) : null}
        </button>

        <button
          ref={(el) => {
            itemRefs.current[2] = el;
          }}
          type="button"
          role="menuitem"
          disabled={derived.vaultDisabled}
          aria-disabled={derived.vaultDisabled}
          onClick={() => void runAction("lock-vault")}
          className={cn(
            "group flex h-9 w-full items-center justify-between gap-2 rounded-[6px] px-2 text-left text-[13px] font-medium outline-none transition-[background-color,color,transform] duration-100",
            derived.vaultDisabled
              ? "cursor-default text-muted-foreground opacity-50"
              : "text-foreground hover:bg-card focus-visible:bg-card active:scale-[0.985]",
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <AppIcon
              icon={Lock}
              size={15}
              className={cn(
                "size-3.5 transition-colors",
                derived.vaultDisabled
                  ? "text-muted-foreground"
                  : "text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground",
              )}
            />
            <span className="truncate">锁定私密空间</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-normal text-muted-foreground">
            {!derived.vaultDisabled ? (
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full bg-(--color-success)"
              />
            ) : null}
            <span>{derived.vaultStatusTag}</span>
          </span>
        </button>

        <div role="separator" className="my-1 h-px shrink-0 bg-border" />

        <button
          ref={(el) => {
            itemRefs.current[3] = el;
          }}
          type="button"
          role="menuitem"
          onClick={() => void runAction("quit")}
          className="group flex h-9 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] font-medium text-foreground outline-none transition-[background-color,color,transform] duration-100 hover:bg-danger/10 hover:text-danger focus-visible:bg-danger/10 focus-visible:text-danger active:scale-[0.985]"
        >
          <AppIcon
            icon={Power}
            size={15}
            className="size-3.5 text-muted-foreground transition-colors group-hover:text-danger group-focus-visible:text-danger"
          />
          <span className="truncate">彻底退出</span>
        </button>
      </div>
    </motion.div>
  );

  if (isPreviewMode) {
    const cyclePreviewTheme = () => {
      const order: ThemeMode[] = ["light", "dark", "system"];
      const next = order[(order.indexOf(settings.theme) + 1) % order.length] ?? "light";
      setOverrideDark(null);
      setSettings((prev) => ({ ...prev, theme: next }));
    };

    const cyclePreviewVault = () => {
      setVaultStatus((prev) => {
        if (!prev.initialized) {
          return { initialized: true, unlocked: true };
        }
        if (prev.unlocked) {
          return { initialized: true, unlocked: false };
        }
        return { initialized: false, unlocked: false };
      });
    };

    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-card p-6 text-foreground">
        <div className="h-[208px] w-[232px] overflow-hidden rounded-[var(--radius-menu)] border border-border-strong bg-background shadow-[var(--shadow-floating)]">
          {menuSurface}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
          <button
            type="button"
            onClick={cyclePreviewTheme}
            className="rounded-full border border-border bg-background px-3 py-1 font-medium text-foreground transition-colors hover:border-border-strong"
          >
            主题：{settings.theme}
          </button>
          <button
            type="button"
            onClick={() =>
              setWindowState((prev) => ({
                boardMode: !prev.boardMode,
                pinned: false,
              }))
            }
            className="rounded-full border border-border bg-background px-3 py-1 font-medium text-foreground transition-colors hover:border-border-strong"
          >
            模式：{windowState.boardMode ? "看板" : "工作台"}
          </button>
          <button
            type="button"
            onClick={cyclePreviewVault}
            className="rounded-full border border-border bg-background px-3 py-1 font-medium text-foreground transition-colors hover:border-border-strong"
          >
            私密：{derived.vaultStatusTag}
          </button>
        </div>

        {previewNotice ? (
          <p className="text-xs text-muted-foreground">{previewNotice}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-background text-foreground">
      {menuSurface}
    </div>
  );
}
