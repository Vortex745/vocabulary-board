import type { MouseEvent, RefObject } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { SpaceKind, ThemeMode, VaultStatus } from "@vocabulary-board/core";
import {
  Badge,
  Button,
  IconButton,
  Input,
  Tooltip,
  TopBar as SakaniTopBar,
} from "@sakaniui/react";
import {
  IconDeviceLaptop,
  IconLayoutKanban,
  IconLock,
  IconLockOpen,
  IconMenu2,
  IconMoon,
  IconSearch,
  IconSettings,
  IconShieldCheck,
  IconStack2,
  IconSun,
  IconX,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
import { WindowControls } from "./WindowControls";

interface TopBarProps {
  activeSpace: SpaceKind;
  vaultStatus: VaultStatus;
  isTodoView: boolean;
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
  showWindowControls: boolean;
  isMaximised: boolean;
  onMinimiseWindow: () => void;
  onToggleMaximiseWindow: () => void;
  onCloseWindow: () => void;
}

const THEME_LABELS: Record<ThemeMode, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};

export function TopBar({
  activeSpace,
  vaultStatus,
  isTodoView,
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
  showWindowControls,
  isMaximised,
  onMinimiseWindow,
  onToggleMaximiseWindow,
  onCloseWindow,
}: TopBarProps) {
  const reduced = useReducedMotion() ?? false;
  const ThemeIcon =
    theme === "light" ? IconSun : theme === "dark" ? IconMoon : IconDeviceLaptop;
  const vaultBadgeKey =
    activeSpace === "vault"
      ? "in-vault"
      : vaultStatus.initialized
        ? vaultStatus.unlocked
          ? "vault-unlocked"
          : "vault-locked"
        : "none";

  const handleHeaderDoubleClick = (event: MouseEvent<HTMLElement>) => {
    if (!showWindowControls) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    if (
      target.closest(
        '.wails-no-drag, button, a, input, textarea, select, [role="button"], [tabindex]:not([tabindex="-1"])',
      )
    ) {
      return;
    }
    onToggleMaximiseWindow();
  };

  const brand = (
    <div className="flex min-w-0 items-center gap-inline-sm">
      <Tooltip title="导航" pointer="bottom-center">
        <IconButton
          icon={IconMenu2}
          variant="ghost"
          size="sm"
          aria-label="打开导航侧边栏"
          onClick={onOpenMobileMenu}
          className="app-mobile-only"
        />
      </Tooltip>

      <div className="flex min-w-0 items-center gap-inline-sm">
        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
          <IconStack2 size={15} />
        </span>
        <h1 className="font-display hidden truncate text-[15px] font-medium tracking-tight text-foreground sm:block">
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
            transition={reduced ? { duration: 0.1 } : motionTokens.spring.snappy}
            className="inline-flex shrink-0"
          >
            <Badge
              variant="success"
              leftIcon={<IconLockOpen size={12} />}
            >
              私密
            </Badge>
          </motion.span>
        ) : vaultStatus.initialized ? (
          <motion.span
            key={vaultBadgeKey}
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }}
            whileTap={reduced ? undefined : { scale: 0.97 }}
            transition={reduced ? { duration: 0.1 } : motionTokens.spring.snappy}
            className="inline-flex shrink-0"
          >
            <Button
              variant="outline"
              size="sm"
              aria-label={vaultStatus.unlocked ? "进入私密空间" : "解锁私密空间"}
              onClick={
                vaultStatus.unlocked
                  ? () => onSwitchSpace("vault")
                  : onOpenUnlockOrSetupVault
              }
              leftIcon={
                <span
                  className={cn(
                    vaultStatus.unlocked ? "text-success" : "text-warning",
                  )}
                >
                  {vaultStatus.unlocked ? (
                    <IconShieldCheck size={14} />
                  ) : (
                    <IconLock size={14} />
                  )}
                </span>
              }
              className="app-vault-badge"
            >
              私密
            </Button>
          </motion.span>
        ) : null}
      </AnimatePresence>
    </div>
  );

  const rightSlot = (
    <div className="flex h-full min-w-0 flex-1 items-center justify-end gap-inline-sm">
      {!isTodoView ? (
        <div className="wails-no-drag min-w-0 flex-1 md:max-w-md">
          <div className="app-search-field">
            <span className="shrink-0 pl-inset-md text-muted-foreground">
              <IconSearch size={16} />
            </span>
            <Input
              unstyled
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
              className="min-w-0 flex-1"
            />
            {query ? (
              <IconButton
                icon={IconX}
                variant="ghost"
                size="sm"
                aria-label="清空搜索"
                onClick={() => onQueryChange("")}
              />
            ) : null}
          </div>
        </div>
      ) : null}

      <div
        className={cn(
          "wails-no-drag flex shrink-0 items-center gap-inline-xs",
          showWindowControls && "pr-inset-xs",
        )}
      >
        {!isTodoView ? (
          <Tooltip title="看板模式" pointer="bottom-center">
            <IconButton
              icon={IconLayoutKanban}
              variant="ghost"
              size="sm"
              aria-label="进入看板模式"
              onClick={onEnterBoardMode}
            />
          </Tooltip>
        ) : null}

        <Tooltip title={THEME_LABELS[theme]} pointer="bottom-center">
          <IconButton
            icon={ThemeIcon}
            variant="ghost"
            size="sm"
            aria-label={`切换主题，当前${THEME_LABELS[theme]}`}
            onClick={onCycleTheme}
          />
        </Tooltip>

        <Tooltip title="设置" pointer="bottom-center">
          <IconButton
            icon={IconSettings}
            variant="ghost"
            size="sm"
            aria-label="打开设置"
            onClick={onOpenSettings}
          />
        </Tooltip>
      </div>

      {showWindowControls ? (
        <WindowControls
          mode="workspace"
          maximised={isMaximised}
          onMinimise={onMinimiseWindow}
          onToggleMaximise={onToggleMaximiseWindow}
          onClose={onCloseWindow}
        />
      ) : null}
    </div>
  );

  return (
    <div
      onDoubleClick={handleHeaderDoubleClick}
      className={cn(
        "z-30 shrink-0",
        showWindowControls && "wails-drag",
      )}
    >
      <SakaniTopBar
        type="minimal"
        density="md"
        showToggle={false}
        showActions={false}
        left={brand}
        rightSlot={rightSlot}
        className="app-topbar"
      />
    </div>
  );
}
