import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { motion, useReducedMotion } from "motion/react";
import type {
  AppSettings,
  ThemeMode,
  VaultStatus,
  WindowState,
} from "@vocabulary-board/core";
import {
  Badge,
  Button,
  Menu,
  MenuDivider,
  MenuItem,
} from "@sakaniui/react";
import {
  IconAppWindow,
  IconLayoutKanban,
  IconLock,
  IconPower,
  IconStack2,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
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

  const menuRef = useRef<HTMLDivElement>(null);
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
    () => resolveTrayMenuState(windowState, vaultStatus),
    [windowState, vaultStatus],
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

      const items = Array.from(
        menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
      );
      const activeEl = document.activeElement;
      const currentIdx = items.findIndex((el) => el === activeEl);

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const next = findNextEnabledIndex(disabledFlags, currentIdx, 1);
        if (next >= 0) {
          items[next]?.focus();
        }
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        const prev = findNextEnabledIndex(disabledFlags, currentIdx, -1);
        if (prev >= 0) {
          items[prev]?.focus();
        }
        return;
      }

      if (event.key === "Home") {
        event.preventDefault();
        const first = findNextEnabledIndex(disabledFlags, -1, 1);
        if (first >= 0) {
          items[first]?.focus();
        }
        return;
      }

      if (event.key === "End") {
        event.preventDefault();
        const last = findNextEnabledIndex(disabledFlags, -1, -1);
        if (last >= 0) {
          items[last]?.focus();
        }
      }
    },
    [bridge, disabledFlags],
  );

  const menuSurface = (
    <div
      data-surface="glass"
      className={cn(
        "h-full w-full overflow-hidden",
        !isPreviewMode && "border border-border-strong",
      )}
    >
      <Menu aria-label="系统托盘菜单" minWidth={0} className="app-menu">
        <motion.div
          key={refreshSeq}
          ref={menuRef}
          initial={reduced ? { opacity: 1 } : { opacity: 0.94, y: 3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{
            duration: motionTokens.duration.instant,
            ease: [...motionTokens.ease.enter],
          }}
          onKeyDown={handleMenuKeyDown}
          className="flex h-full w-full select-none flex-col gap-stack-xs text-foreground"
        >
          <div className="mb-stack-xs flex h-8 shrink-0 items-center justify-between gap-inline-sm border-b border-border px-inset-sm">
            <div className="flex min-w-0 items-center gap-inline-sm">
              <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
                <IconStack2 size={11} />
              </span>
              <span className="font-display truncate text-xs font-medium tracking-tight text-foreground">
                Vocabulary Board
              </span>
            </div>

            {derived.headerStatusKind === "board" ? (
              <Badge variant="neutral">{derived.boardStatusTag}</Badge>
            ) : derived.headerStatusKind === "vault" ? (
              <span
                aria-label="私密空间已解锁"
                title="私密空间已解锁"
                className="inline-flex size-1.5 shrink-0 rounded-full bg-success"
              />
            ) : null}
          </div>

          <div className="flex min-h-0 flex-1 flex-col gap-stack-xs">
            <MenuItem
              icon={<IconAppWindow size={15} />}
              onSelect={() => void runAction("show")}
            >
              显示主窗口
            </MenuItem>

            <MenuItem
              icon={<IconLayoutKanban size={15} />}
              state={windowState.boardMode ? "checked" : "default"}
              onSelect={() => void runAction("toggle-board")}
            >
              {derived.boardLabel}
            </MenuItem>

            <MenuItem
              icon={<IconLock size={15} />}
              state={derived.vaultDisabled ? "disabled" : "default"}
              shortcut={derived.vaultStatusTag}
              onSelect={() => void runAction("lock-vault")}
            >
              锁定私密空间
            </MenuItem>

            <MenuDivider />

            <MenuItem
              icon={<IconPower size={15} />}
              state="destructive"
              onSelect={() => void runAction("quit")}
            >
              彻底退出
            </MenuItem>
          </div>
        </motion.div>
      </Menu>
    </div>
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
      <div className="flex min-h-screen w-full flex-col items-center justify-center gap-stack-lg bg-card p-inset-xl text-foreground">
        <div className="h-[208px] w-[232px] overflow-hidden rounded-xl border border-border-strong bg-background shadow-lg">
          {menuSurface}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-inline-sm text-xs">
          <Button variant="outline" size="sm" onClick={cyclePreviewTheme}>
            主题：{settings.theme}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              setWindowState((prev) => ({
                boardMode: !prev.boardMode,
                pinned: false,
              }))
            }
          >
            模式：{windowState.boardMode ? "看板" : "工作台"}
          </Button>
          <Button variant="outline" size="sm" onClick={cyclePreviewVault}>
            私密：{derived.vaultStatusTag}
          </Button>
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
