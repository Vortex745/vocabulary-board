import type { RefObject } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { SpaceKind, ThemeMode, VaultStatus } from "@vocabulary-board/core";
import {
  AnimatedBadge,
  AppIcon,
  Button,
  motionTokens,
  Tooltip,
} from "@vocabulary-board/ui";
import {
  Kanban,
  Laptop,
  Layers,
  Lock,
  LockOpen,
  Menu,
  Moon,
  Search,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from "kubai-icons-react/line";

interface TopBarProps {
  activeSpace: SpaceKind;
  vaultStatus: VaultStatus;
  query: string;
  onQueryChange: (value: string) => void;
  searchInputRef: RefObject<HTMLInputElement | null>;
  theme: ThemeMode;
  onCycleTheme: () => void;
  onEnterBoardMode: () => void;
  onOpenSettings: () => void;
  onOpenMobileMenu: () => void;
  onSwitchSpace: (space: SpaceKind) => void;
  onOpenUnlockOrSetupVault: () => void;
}

const THEME_LABELS: Record<ThemeMode, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};

export function TopBar({
  activeSpace,
  vaultStatus,
  query,
  onQueryChange,
  searchInputRef,
  theme,
  onCycleTheme,
  onEnterBoardMode,
  onOpenSettings,
  onOpenMobileMenu,
  onSwitchSpace,
  onOpenUnlockOrSetupVault,
}: TopBarProps) {
  const reduced = useReducedMotion() ?? false;
  const ThemeIcon = theme === "light" ? Sun : theme === "dark" ? Moon : Laptop;
  const vaultBadgeKey =
    activeSpace === "vault"
      ? "in-vault"
      : vaultStatus.initialized
        ? vaultStatus.unlocked
          ? "vault-unlocked"
          : "vault-locked"
        : "none";

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background">
      <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <Tooltip content="导航" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="打开导航侧边栏"
              onClick={onOpenMobileMenu}
              className="shrink-0 md:hidden"
            >
              <AppIcon icon={Menu} size={18} className="size-4" />
            </Button>
          </Tooltip>

          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
              <AppIcon icon={Layers} size={16} className="size-4" />
            </span>
            <h1 className="font-display truncate text-base font-medium tracking-tight text-foreground">
              Vocabulary Board
            </h1>
          </div>

          <AnimatePresence mode="popLayout" initial={false}>
            {activeSpace === "vault" ? (
              <motion.span
                key={vaultBadgeKey}
                initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                transition={
                  reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                }
                className="inline-flex shrink-0"
              >
                <AnimatedBadge
                  status="success"
                  size="sm"
                  icon={<AppIcon icon={LockOpen} size={12} className="size-3" />}
                >
                  私密
                </AnimatedBadge>
              </motion.span>
            ) : vaultStatus.initialized ? (
              <motion.button
                key={vaultBadgeKey}
                type="button"
                aria-label={vaultStatus.unlocked ? "进入私密空间" : "解锁私密空间"}
                onClick={
                  vaultStatus.unlocked
                    ? () => onSwitchSpace("vault")
                    : onOpenUnlockOrSetupVault
                }
                initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                whileTap={reduced ? undefined : { scale: 0.97 }}
                transition={
                  reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                }
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-[11px] font-medium text-foreground outline-none transition-colors hover:border-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
              >
                <AppIcon
                  icon={vaultStatus.unlocked ? ShieldCheck : Lock}
                  size={12}
                  className={
                    vaultStatus.unlocked
                      ? "size-3 text-(--color-success)"
                      : "size-3 text-(--color-warning)"
                  }
                />
                <span>私密</span>
              </motion.button>
            ) : null}
          </AnimatePresence>
        </div>

        <div className="order-last w-full md:order-none md:max-w-md md:flex-1">
          <div className="relative flex h-10 items-center rounded-full border border-border bg-background px-4 transition-colors focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/20">
            <AppIcon
              icon={Search}
              size={16}
              className="mr-2 size-4 text-muted-foreground"
            />
            <input
              ref={searchInputRef}
              id="global-prompt-search"
              name="query"
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  if (query) {
                    event.preventDefault();
                    onQueryChange("");
                  } else {
                    event.currentTarget.blur();
                  }
                }
              }}
              aria-label={activeSpace === "vault" ? "搜索私密空间" : "搜索"}
              placeholder="搜索"
              className="h-full min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            <div className="relative ml-1 flex shrink-0 items-center justify-end">
              <AnimatePresence mode="popLayout" initial={false}>
                {query ? (
                  <motion.span
                    key="clear-search"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }}
                    transition={
                      reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                    }
                    className="-mr-2 inline-flex shrink-0"
                  >
                    <Tooltip content="清空" side="bottom">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="清空搜索"
                        onClick={() => onQueryChange("")}
                        className="shrink-0"
                      >
                        <AppIcon icon={X} size={14} className="size-3.5" />
                      </Button>
                    </Tooltip>
                  </motion.span>
                ) : (
                  <motion.kbd
                    key="search-shortcut"
                    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
                    transition={{
                      duration: motionTokens.duration.fast,
                      ease: [...motionTokens.ease.standard],
                    }}
                    className="ml-1 hidden shrink-0 items-center rounded-md border border-border bg-card px-1.5 py-0.5 font-mono text-[11px] font-medium text-muted-foreground sm:inline-flex"
                  >
                    Ctrl+K
                  </motion.kbd>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Tooltip content="看板模式" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="进入看板模式"
              onClick={onEnterBoardMode}
            >
              <AppIcon icon={Kanban} size={16} className="size-4" />
            </Button>
          </Tooltip>

          <Tooltip content={THEME_LABELS[theme]} side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`切换主题，当前${THEME_LABELS[theme]}`}
              onClick={onCycleTheme}
            >
              <span className="relative inline-grid size-4 place-items-center">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={theme}
                    initial={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, rotate: -35, scale: 0.72 }
                    }
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={
                      reduced
                        ? { opacity: 0 }
                        : { opacity: 0, rotate: 35, scale: 0.72 }
                    }
                    transition={
                      reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                    }
                    className="col-start-1 row-start-1 inline-flex items-center justify-center"
                  >
                    <AppIcon icon={ThemeIcon} size={16} className="size-4" />
                  </motion.span>
                </AnimatePresence>
              </span>
            </Button>
          </Tooltip>

          <Tooltip content="设置" side="bottom">
            <Button
              variant="ghost"
              size="icon"
              aria-label="打开设置"
              onClick={onOpenSettings}
            >
              <AppIcon icon={Settings} size={16} className="size-4" />
            </Button>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}
