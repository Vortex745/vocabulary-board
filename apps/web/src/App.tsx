import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  MotionConfig,
  motion,
  useReducedMotion,
  type Transition,
} from "motion/react";
import type {
  AppSettings,
  AppSettingsPatch,
  CategoryItem,
  CreatePromptInput,
  PromptItem,
  PromptSortBy,
  SpaceKind,
  TagItem,
  TodoItem,
  TodoScope,
  UpdatePromptInput,
  VaultStatus,
  WindowState,
} from "@vocabulary-board/core";
import { Button, Skeleton, Toaster, toast } from "@sakaniui/react";
import {
  IconFileText,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@sakaniui/react/icons";
import { SidebarDrawer } from "./components/SidebarDrawer";
import { motionTokens } from "./lib/motion-tokens";
import { CompactBoardView } from "./features/board/CompactBoardView";
import { SidebarNav } from "./features/categories/SidebarNav";
import { TrayMenuView } from "./features/tray/TrayMenuView";
import {
  ConfirmDeleteModal,
  MoveSpaceModal,
} from "./features/prompts/ConfirmModals";
import { PromptCard, resolveCategoryLabel } from "./features/prompts/PromptCard";
import { PromptEditorModal } from "./features/prompts/PromptEditorModal";
import { SettingsModal } from "./features/settings/SettingsModal";
import {
  buildBoardFilter,
  buildPromptFilter,
  deriveSidebarCounts,
  deriveSpaceTagCounts,
  formatErrorMessage,
  getToggledThemeMode,
  isVaultLockedError,
  resolveBoardModeNav,
  resolveEffectiveDark,
  resolveNavTitle,
  type NavSelection,
} from "./features/shared/board-helpers";
import {
  ChangePasswordModal,
  ResetVaultModal,
  SetupVaultModal,
  UnlockVaultModal,
} from "./features/vault/VaultModals";
import { TodoEditModal } from "./features/todos/TodoEditModal";
import { TodoView } from "./features/todos/TodoView";
import { TopBar } from "./features/workspace/TopBar";
import { WorkspaceToolbar } from "./features/workspace/WorkspaceToolbar";
import { getBridge } from "./lib/bridge";
import {
  isOptimisticTodoId,
  nextPendingTopSortOrder,
  OPTIMISTIC_TODO_PREFIX,
  sortTodos,
} from "./lib/todo-helpers";

type DeleteTarget =
  | { kind: "category"; category: CategoryItem }
  | { kind: "prompt"; prompt: PromptItem }
  | { kind: "emptyTrash"; space: SpaceKind }
  | null;

const DEFAULT_SETTINGS: AppSettings = {
  theme: "system",
  globalHotkey: "Alt+Space",
  hideOnCopy: false,
  dataDir: "",
};

const DEFAULT_WINDOW_STATE: WindowState = {
  boardMode: false,
  pinned: false,
};

const MAX_ANIMATED_GRID_LAYOUT_ITEMS = 48;

type ModeTransitionPhase = "idle" | "exiting";
type ModeTransitionDirection = "to-board" | "to-workspace";

interface ModeTransitionState {
  phase: ModeTransitionPhase;
  direction: ModeTransitionDirection;
}

const MODE_EXIT_DURATION_MS = 55;
const MODE_EXIT_REDUCED_MS = 45;
const MODE_ENTER_REDUCED_DURATION_S = 0.1;
const MODE_MORPH_EASE: [number, number, number, number] = [0.32, 0.72, 0, 1];
const MODE_ENTER_BOARD_SPRING = {
  type: "spring" as const,
  stiffness: 460,
  damping: 34,
  mass: 0.8,
};
const MODE_ENTER_WORKSPACE_SPRING = {
  type: "spring" as const,
  stiffness: 440,
  damping: 34,
  mass: 0.85,
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void) => unknown;
};

function AppWorkspace() {
  const bridge = useMemo(() => getBridge(), []);
  const reducedMotion = useReducedMotion() ?? false;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const themeAppliedRef = useRef(false);

  const showToast = useCallback(
    (input: {
      status: "success" | "info" | "error";
      title: string;
      description?: string;
      action?: { label: string; onClick: () => void };
    }) => {
      const options = {
        description: input.description,
        action: input.action
          ? {
              label: input.action.label,
              onClick: () => input.action?.onClick(),
            }
          : undefined,
      };
      if (input.status === "success") {
        toast.success(input.title, options);
      } else if (input.status === "error") {
        toast.error(input.title, options);
      } else {
        toast.info(input.title, options);
      }
    },
    [],
  );

  const [vaultToken, setVaultToken] = useState<string>("");
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({
    initialized: false,
    unlocked: false,
  });
  const vaultUnlockedRef = useRef(false);
  const [activeSpace, setActiveSpace] = useState<SpaceKind>("public");
  const activeSpaceRef = useRef<SpaceKind>("public");

  const [windowState, setWindowState] =
    useState<WindowState>(DEFAULT_WINDOW_STATE);
  const windowStateRef = useRef<WindowState>(DEFAULT_WINDOW_STATE);
  const [isMaximised, setIsMaximised] = useState(false);
  const [modeTransition, setModeTransition] = useState<ModeTransitionState>({
    phase: "idle",
    direction: "to-workspace",
  });
  const [modeEntranceSeq, setModeEntranceSeq] = useState(0);
  const modeTransitionSeqRef = useRef(0);
  const modeTransitionTargetRef = useRef<boolean | null>(null);
  const modeExitTimerRef = useRef<number | null>(null);

  const clearModeExitTimer = useCallback(() => {
    if (modeExitTimerRef.current !== null) {
      window.clearTimeout(modeExitTimerRef.current);
      modeExitTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      modeTransitionSeqRef.current += 1;
      modeTransitionTargetRef.current = null;
      clearModeExitTimer();
    };
  }, [clearModeExitTimer]);

  const waitModeExit = useCallback(
    (ms: number) =>
      new Promise<void>((resolve) => {
        if (modeExitTimerRef.current !== null) {
          window.clearTimeout(modeExitTimerRef.current);
        }
        modeExitTimerRef.current = window.setTimeout(() => {
          modeExitTimerRef.current = null;
          resolve();
        }, ms);
      }),
    [],
  );

  const showWindowControls = useMemo(() => {
    if (bridge.mode === "wails") {
      return true;
    }
    if (typeof window === "undefined") {
      return false;
    }
    return new URLSearchParams(window.location.search).get("chrome") === "desktop";
  }, [bridge.mode]);

  useEffect(() => {
    activeSpaceRef.current = activeSpace;
  }, [activeSpace]);

  useEffect(() => {
    windowStateRef.current = windowState;
  }, [windowState]);

  const [nav, setNav] = useState<NavSelection>({ kind: "all" });
  const navRef = useRef<NavSelection>({ kind: "all" });
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState("");
  const [sortBy, setSortBy] = useState<PromptSortBy>("updatedAt");

  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [customTags, setCustomTags] = useState<TagItem[]>([]);
  const [otherSpaceCategories, setOtherSpaceCategories] = useState<CategoryItem[]>([]);
  const [prompts, setPrompts] = useState<PromptItem[]>([]);
  const [boardPrompts, setBoardPrompts] = useState<PromptItem[]>([]);
  const [spaceActivePrompts, setSpaceActivePrompts] = useState<PromptItem[]>([]);
  const [trashCount, setTrashCount] = useState(0);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const todosRef = useRef<TodoItem[]>([]);
  const busyTodoIdsRef = useRef<Set<string>>(new Set());
  const [busyTodoIds, setBusyTodoIds] = useState<ReadonlySet<string>>(new Set());
  const tempTodoSeqRef = useRef(0);
  const todoCreateInFlightRef = useRef(false);
  const todoReorderInFlightRef = useRef(false);
  const todoClearInFlightRef = useRef(false);
  const [loading, setLoading] = useState(true);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSessionKey, setEditorSessionKey] = useState(0);
  const [editingPrompt, setEditingPrompt] = useState<PromptItem | null>(null);
  const [editingTodo, setEditingTodo] = useState<TodoItem | null>(null);
  const [todoEditorSessionKey, setTodoEditorSessionKey] = useState(0);
  const todoEditTriggerRef = useRef<HTMLElement | null>(null);
  const [moveModalState, setMoveModalState] = useState<{
    prompt: PromptItem;
    targetSpace: SpaceKind;
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null);

  const [setupVaultOpen, setSetupVaultOpen] = useState(false);
  const [unlockVaultOpen, setUnlockVaultOpen] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [resetVaultOpen, setResetVaultOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    navRef.current = nav;
  }, [nav]);

  const applyTodos = useCallback((next: TodoItem[]) => {
    const sorted = sortTodos(next);
    todosRef.current = sorted;
    setTodos(sorted);
  }, []);

  const applyLoadedTodos = useCallback(
    (loaded: TodoItem[]) => {
      applyTodos([
        ...loaded,
        ...todosRef.current.filter((item) => isOptimisticTodoId(item.id)),
      ]);
    },
    [applyTodos],
  );

  const setTodoBusy = useCallback((id: string, busy: boolean) => {
    if (busy) {
      busyTodoIdsRef.current.add(id);
    } else {
      busyTodoIdsRef.current.delete(id);
    }
    setBusyTodoIds(new Set(busyTodoIdsRef.current));
  }, []);

  const handleSessionLocked = useCallback(
    (notify: boolean) => {
      const wasUnlocked = vaultUnlockedRef.current;
      const wasInVault = activeSpaceRef.current === "vault";
      vaultUnlockedRef.current = false;
      activeSpaceRef.current = "public";
      setVaultToken("");
      setVaultStatus((prev) => ({ ...prev, unlocked: false }));
      setOtherSpaceCategories([]);
      setMoveModalState(null);
      setChangePasswordOpen(false);
      if (wasInVault) {
        setActiveSpace("public");
        setNav({ kind: "all" });
        setSearchQuery("");
        setActiveTag("");
        setCustomTags([]);
        setEditorOpen(false);
        setEditingPrompt(null);
        setDeleteTarget(null);
      }
      if (notify && wasUnlocked) {
        showToast({
          status: "info",
          title: "已锁定",
        });
      }
    },
    [showToast],
  );

  const handleEnterBoardMode = useCallback(async () => {
    if (modeTransitionTargetRef.current === true) {
      return;
    }
    if (windowStateRef.current.boardMode) {
      // Mid-exit interruption: cancel leaving board mode and settle back smoothly.
      modeTransitionSeqRef.current += 1;
      modeTransitionTargetRef.current = null;
      clearModeExitTimer();
      setModeTransition({ phase: "idle", direction: "to-board" });
      return;
    }

    const seq = ++modeTransitionSeqRef.current;
    modeTransitionTargetRef.current = true;
    clearModeExitTimer();

    setMobileDrawerOpen(false);
    setEditorOpen(false);
    setEditingPrompt(null);
    setEditingTodo(null);
    setSettingsOpen(false);
    setMoveModalState(null);
    setDeleteTarget(null);
    setModeTransition({ phase: "exiting", direction: "to-board" });

    await waitModeExit(
      reducedMotion ? MODE_EXIT_REDUCED_MS : MODE_EXIT_DURATION_MS,
    );
    if (modeTransitionSeqRef.current !== seq) {
      return;
    }

    try {
      const next = await bridge.window.enterBoardMode();
      if (modeTransitionSeqRef.current !== seq) {
        return;
      }
      windowStateRef.current = next;
      modeTransitionTargetRef.current = null;
      setNav((prev) => resolveBoardModeNav(prev));
      setWindowState(next);
      setModeEntranceSeq((prev) => prev + 1);
      setModeTransition({ phase: "idle", direction: "to-board" });
      void bridge.window.isMaximised().then(setIsMaximised).catch(() => {});
    } catch (err) {
      if (modeTransitionSeqRef.current === seq) {
        modeTransitionTargetRef.current = null;
        setModeTransition({ phase: "idle", direction: "to-workspace" });
      }
      showToast({
        status: "error",
        title: "切换失败",
        description: formatErrorMessage(err),
      });
    }
  }, [bridge, clearModeExitTimer, reducedMotion, showToast, waitModeExit]);

  const handleExitBoardMode = useCallback(async () => {
    if (modeTransitionTargetRef.current === false) {
      return;
    }
    if (!windowStateRef.current.boardMode) {
      // Mid-exit interruption: cancel leaving workspace and settle back smoothly.
      modeTransitionSeqRef.current += 1;
      modeTransitionTargetRef.current = null;
      clearModeExitTimer();
      setModeTransition({ phase: "idle", direction: "to-workspace" });
      return;
    }

    const seq = ++modeTransitionSeqRef.current;
    modeTransitionTargetRef.current = false;
    clearModeExitTimer();
    setModeTransition({ phase: "exiting", direction: "to-workspace" });

    await waitModeExit(
      reducedMotion ? MODE_EXIT_REDUCED_MS : MODE_EXIT_DURATION_MS,
    );
    if (modeTransitionSeqRef.current !== seq) {
      return;
    }

    try {
      const next = await bridge.window.exitBoardMode();
      if (modeTransitionSeqRef.current !== seq) {
        return;
      }
      windowStateRef.current = next;
      modeTransitionTargetRef.current = null;
      setWindowState(next);
      setModeEntranceSeq((prev) => prev + 1);
      setModeTransition({ phase: "idle", direction: "to-workspace" });
      void bridge.window.isMaximised().then(setIsMaximised).catch(() => {});
    } catch (err) {
      if (modeTransitionSeqRef.current === seq) {
        modeTransitionTargetRef.current = null;
        setModeTransition({ phase: "idle", direction: "to-board" });
      }
      showToast({
        status: "error",
        title: "切换失败",
        description: formatErrorMessage(err),
      });
    }
  }, [bridge, clearModeExitTimer, reducedMotion, showToast, waitModeExit]);

  const handleMinimiseWindow = useCallback(() => {
    void bridge.window.minimise().catch(() => {});
  }, [bridge]);

  const handleToggleMaximiseWindow = useCallback(() => {
    void bridge.window
      .toggleMaximise()
      .then((nextMaximised) => setIsMaximised(nextMaximised))
      .catch(() => {});
  }, [bridge]);

  const handleCloseWindow = useCallback(() => {
    void bridge.window.close().catch(() => {});
  }, [bridge]);

  const handleToggleBoardPin = useCallback(async () => {
    try {
      const next = await bridge.window.setBoardPinned(!windowStateRef.current.pinned);
      windowStateRef.current = next;
      setWindowState(next);
    } catch (err) {
      showToast({
        status: "error",
        title: "置顶失败",
        description: formatErrorMessage(err),
      });
    }
  }, [bridge, showToast]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const updatePreference = () => setSystemPrefersDark(media.matches);
    updatePreference();
    media.addEventListener("change", updatePreference);
    return () => media.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    const isDark = resolveEffectiveDark(settings.theme, systemPrefersDark);
    const root = document.documentElement;
    const applyClass = () => {
      root.classList.toggle("dark", isDark);
    };

    void bridge.window.syncTheme(isDark).catch(() => {});

    if (!themeAppliedRef.current) {
      themeAppliedRef.current = true;
      applyClass();
      return;
    }

    if (root.classList.contains("dark") === isDark) {
      return;
    }

    const doc = document as ViewTransitionDocument;
    if (
      !reducedMotion &&
      typeof doc.startViewTransition === "function"
    ) {
      doc.startViewTransition(applyClass);
    } else {
      applyClass();
    }
  }, [bridge, settings.theme, systemPrefersDark, reducedMotion]);

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if (windowStateRef.current.boardMode) {
        return;
      }
      if (navRef.current.kind === "todo") {
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  }, []);

  useEffect(() => {
    return bridge.subscribeVaultLocked(() => {
      handleSessionLocked(true);
    });
  }, [bridge, handleSessionLocked]);

  useEffect(() => {
    return bridge.subscribeToggleBoardMode(() => {
      const effectiveBoardMode =
        modeTransitionTargetRef.current ?? windowStateRef.current.boardMode;
      if (effectiveBoardMode) {
        void handleExitBoardMode();
      } else {
        void handleEnterBoardMode();
      }
    });
  }, [bridge, handleEnterBoardMode, handleExitBoardMode]);

  useEffect(() => {
    return bridge.subscribeHotkeyConflict(({ hotkey, error }) => {
      setSettings((prev) => ({
        ...prev,
        globalHotkey: hotkey || prev.globalHotkey,
        hotkeyError: error || "快捷键冲突",
      }));
      showToast({
        status: "error",
        title: "快捷键冲突",
        description: error || "请在设置中更换",
      });
    });
  }, [bridge, showToast]);

  useEffect(() => {
    return bridge.subscribeWindowMaximised((maximised) => {
      setIsMaximised(maximised);
    });
  }, [bridge]);

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [
          loadedSettings,
          loadedVaultStatus,
          loadedWindowState,
          loadedMaximised,
        ] = await Promise.all([
          bridge.settings.get(),
          bridge.vault.status(),
          bridge.window.getState(),
          bridge.window.isMaximised().catch(() => false),
        ]);
        if (!active) return;
        vaultUnlockedRef.current = loadedVaultStatus.unlocked;
        windowStateRef.current = loadedWindowState;
        setSettings(loadedSettings);
        setVaultStatus(loadedVaultStatus);
        setWindowState(loadedWindowState);
        setIsMaximised(loadedMaximised);
        if (loadedWindowState.boardMode) {
          setNav((prev) => resolveBoardModeNav(prev));
        }
        if (loadedSettings.hotkeyError) {
          showToast({
            status: "error",
            title: "快捷键冲突",
            description: loadedSettings.hotkeyError,
          });
        }
      } catch (err) {
        if (!active) return;
        showToast({
          status: "error",
          title: "加载失败",
          description: formatErrorMessage(err),
        });
      }
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, [bridge, showToast]);

  const fetchBoardSnapshot = useCallback(async () => {
    const token = activeSpace === "vault" ? vaultToken : "";
    if (activeSpace === "vault" && !token) {
      return null;
    }

    const activeFilter = buildPromptFilter(
      activeSpace,
      nav,
      activeTag,
      searchQuery,
      sortBy,
    );

    const otherSpace: SpaceKind = activeSpace === "public" ? "vault" : "public";
    const canLoadOtherCategories =
      otherSpace === "public" || (vaultStatus.unlocked && Boolean(vaultToken));

    const [
      loadedCategories,
      loadedTags,
      loadedFilteredPrompts,
      loadedAllActive,
      loadedTrash,
      loadedBoardPrompts,
      loadedOtherCategories,
      loadedTodos,
    ] = await Promise.all([
      bridge.categories.list(activeSpace, token),
      bridge.tags.list(activeSpace, token),
      bridge.prompts.list(activeFilter, token),
      bridge.prompts.list(
        {
          space: activeSpace,
          categoryId: "all",
          onlyTrash: false,
          tag: "",
          query: "",
          sortBy,
        },
        token,
      ),
      bridge.prompts.list(
        {
          space: activeSpace,
          categoryId: "all",
          onlyTrash: true,
          tag: "",
          query: "",
          sortBy,
        },
        token,
      ),
      bridge.prompts.list(buildBoardFilter(activeSpace, sortBy), token),
      canLoadOtherCategories
        ? bridge.categories.list(otherSpace, otherSpace === "vault" ? vaultToken : "")
        : Promise.resolve([]),
      bridge.todos.list(),
    ]);

    return {
      loadedCategories,
      loadedTags,
      loadedFilteredPrompts,
      loadedAllActive,
      loadedTrashCount: loadedTrash.length,
      loadedBoardPrompts,
      loadedOtherCategories,
      loadedTodos,
    };
  }, [
    activeSpace,
    vaultToken,
    nav,
    activeTag,
    searchQuery,
    sortBy,
    vaultStatus.unlocked,
    bridge,
  ]);

  const refreshBoard = useCallback(async () => {
    try {
      const snapshot = await fetchBoardSnapshot();
      if (!snapshot) {
        return;
      }
      setCategories(snapshot.loadedCategories);
      setCustomTags(snapshot.loadedTags);
      setPrompts(snapshot.loadedFilteredPrompts);
      setSpaceActivePrompts(snapshot.loadedAllActive);
      setTrashCount(snapshot.loadedTrashCount);
      setBoardPrompts(snapshot.loadedBoardPrompts);
      setOtherSpaceCategories(snapshot.loadedOtherCategories);
      applyLoadedTodos(snapshot.loadedTodos);

      if (
        nav.kind === "category" &&
        !snapshot.loadedCategories.some((item) => item.id === nav.categoryId)
      ) {
        setNav({ kind: "all" });
      }
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "加载失败",
          description: formatErrorMessage(err),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [applyLoadedTodos, fetchBoardSnapshot, handleSessionLocked, nav, showToast]);

  useEffect(() => {
    let cancelled = false;
    const syncBoard = async () => {
      try {
        const snapshot = await fetchBoardSnapshot();
        if (cancelled || !snapshot) {
          return;
        }
        setCategories(snapshot.loadedCategories);
        setCustomTags(snapshot.loadedTags);
        setPrompts(snapshot.loadedFilteredPrompts);
        setSpaceActivePrompts(snapshot.loadedAllActive);
        setTrashCount(snapshot.loadedTrashCount);
        setBoardPrompts(snapshot.loadedBoardPrompts);
        setOtherSpaceCategories(snapshot.loadedOtherCategories);
        applyLoadedTodos(snapshot.loadedTodos);
        setLoading(false);
      } catch (err) {
        if (cancelled) {
          return;
        }
        setLoading(false);
        if (isVaultLockedError(err)) {
          handleSessionLocked(true);
          setUnlockVaultOpen(true);
        } else {
          showToast({
            status: "error",
            title: "加载失败",
            description: formatErrorMessage(err),
          });
        }
      }
    };
    void syncBoard();
    return () => {
      cancelled = true;
    };
  }, [applyLoadedTodos, fetchBoardSnapshot, handleSessionLocked, showToast]);

  const sidebarCounts = useMemo(
    () => deriveSidebarCounts(spaceActivePrompts, trashCount, todos),
    [spaceActivePrompts, trashCount, todos],
  );

  const spaceTags = useMemo(
    () => deriveSpaceTagCounts(spaceActivePrompts),
    [spaceActivePrompts],
  );

  const viewTitle = useMemo(
    () => resolveNavTitle(nav, categories),
    [nav, categories],
  );

  const effectiveVaultStatus = useMemo<VaultStatus>(
    () => ({
      initialized: vaultStatus.initialized,
      unlocked: vaultStatus.unlocked && Boolean(vaultToken),
    }),
    [vaultStatus.initialized, vaultStatus.unlocked, vaultToken],
  );

  const openPromptEditor = (prompt: PromptItem | null) => {
    setEditingPrompt(prompt);
    setEditorSessionKey((prev) => prev + 1);
    setEditorOpen(true);
  };

  const handleSwitchSpace = (nextSpace: SpaceKind) => {
    if (nextSpace === activeSpace) {
      return;
    }
    if (nextSpace === "vault") {
      if (!effectiveVaultStatus.initialized) {
        setSetupVaultOpen(true);
        return;
      }
      if (!effectiveVaultStatus.unlocked) {
        setUnlockVaultOpen(true);
        return;
      }
    }
    setActiveSpace(nextSpace);
    setNav({ kind: "all" });
    setSearchQuery("");
    setActiveTag("");
    setEditorOpen(false);
    setEditingPrompt(null);
  };

  const handleCreateCategory = async (name: string) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.categories.create(activeSpace, name, token);
      await refreshBoard();
      showToast({
        status: "success",
        title: "已创建",
      });
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "创建失败",
          description: formatErrorMessage(err),
        });
      }
      throw err;
    }
  };

  const handleRenameCategory = async (id: string, name: string) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.categories.rename(id, name, token);
      await refreshBoard();
      showToast({
        status: "success",
        title: "已重命名",
      });
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "重命名失败",
          description: formatErrorMessage(err),
        });
      }
      throw err;
    }
  };

  const handleReorderCategory = async (orderedIds: string[]) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.categories.reorder(activeSpace, orderedIds, token);
      await refreshBoard();
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "排序失败",
          description: formatErrorMessage(err),
        });
      }
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const token = activeSpace === "vault" ? vaultToken : "";

    try {
      if (deleteTarget.kind === "category") {
        await bridge.categories.delete(deleteTarget.category.id, token);
        if (
          nav.kind === "category" &&
          nav.categoryId === deleteTarget.category.id
        ) {
          setNav({ kind: "all" });
        }
        await refreshBoard();
        showToast({
          status: "success",
          title: "已删除分类",
        });
      } else if (deleteTarget.kind === "prompt") {
        await bridge.prompts.permanentDelete(deleteTarget.prompt.id, token);
        await refreshBoard();
        showToast({
          status: "success",
          title: "已删除",
        });
      } else if (deleteTarget.kind === "emptyTrash") {
        await bridge.prompts.emptyTrash(deleteTarget.space, token);
        await refreshBoard();
        showToast({
          status: "success",
          title: "已清空",
        });
      }
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      }
      throw err;
    }
  };

  const handleCopyPrompt = async (prompt: PromptItem) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.prompts.recordCopy(prompt.id, prompt.content, token);
      const bump = (items: PromptItem[]) =>
        items.map((item) =>
          item.id === prompt.id
            ? { ...item, copyCount: item.copyCount + 1 }
            : item,
        );
      setPrompts(bump);
      setSpaceActivePrompts(bump);
      setBoardPrompts(bump);
      if (!windowStateRef.current.boardMode) {
        showToast({
          status: "success",
          title: "已复制",
        });
      }
      void refreshBoard();
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "复制失败",
          description: formatErrorMessage(err),
        });
      }
      throw err;
    }
  };

  const handleToggleBoard = async (prompt: PromptItem) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    const optimisticNext = !prompt.inBoard;
    const patchInBoard = (items: PromptItem[]) =>
      items.map((item) =>
        item.id === prompt.id ? { ...item, inBoard: optimisticNext } : item,
      );
    setPrompts(patchInBoard);
    setSpaceActivePrompts(patchInBoard);
    setBoardPrompts((prev) =>
      optimisticNext
        ? prev.some((item) => item.id === prompt.id)
          ? patchInBoard(prev)
          : [{ ...prompt, inBoard: true }, ...prev]
        : prev.filter((item) => item.id !== prompt.id),
    );
    try {
      const updated = await bridge.prompts.toggleBoard(prompt.id, token);
      showToast({
        status: "info",
        title: updated.inBoard ? "已加入看板" : "已移出看板",
      });
      void refreshBoard();
    } catch (err) {
      void refreshBoard();
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "操作失败",
          description: formatErrorMessage(err),
        });
      }
    }
  };

  const handleCreateTag = async (name: string): Promise<TagItem> => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      const created = await bridge.tags.create(activeSpace, name, token);
      await refreshBoard();
      return created;
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      }
      throw err;
    }
  };

  const handleRenameTag = async (
    id: string,
    newName: string,
  ): Promise<TagItem> => {
    const token = activeSpace === "vault" ? vaultToken : "";
    const existing = customTags.find((item) => item.id === id);
    try {
      const renamed = await bridge.tags.rename(id, newName, token);
      setCustomTags((prev) =>
        prev.map((item) => (item.id === renamed.id ? renamed : item)),
      );
      const activeTagChanged = Boolean(
        existing &&
          activeTag &&
          activeTag.toLowerCase() === existing.name.toLowerCase() &&
          activeTag !== renamed.name,
      );
      if (activeTagChanged) {
        setActiveTag(renamed.name);
      } else {
        await refreshBoard();
      }
      return renamed;
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      }
      throw err;
    }
  };

  const handleDeleteTag = async (tag: TagItem): Promise<void> => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.tags.delete(tag.id, token);
      setCustomTags((prev) => prev.filter((item) => item.id !== tag.id));
      const activeTagCleared = Boolean(
        activeTag && activeTag.toLowerCase() === tag.name.toLowerCase(),
      );
      if (activeTagCleared) {
        setActiveTag("");
      } else {
        await refreshBoard();
      }
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      }
      throw err;
    }
  };

  const handleCreatePrompt = async (input: CreatePromptInput) => {
    const token = input.space === "vault" ? vaultToken : "";
    await bridge.prompts.create(input, token);
    await refreshBoard();
    showToast({
      status: "success",
      title: "已创建",
    });
  };

  const handleUpdatePrompt = async (id: string, input: UpdatePromptInput) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    await bridge.prompts.update(id, input, token);
    await refreshBoard();
    showToast({
      status: "success",
      title: "已保存",
    });
  };

  const handleSoftDeletePrompt = async (prompt: PromptItem) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    await bridge.prompts.softDelete(prompt.id, token);
    await refreshBoard();
    showToast({
      status: "info",
      title: "已移入回收站",
      action: {
        label: "撤销",
        onClick: () => {
          void handleRestorePrompt(prompt);
        },
      },
    });
  };

  const handleRestorePrompt = async (prompt: PromptItem) => {
    const token = activeSpace === "vault" ? vaultToken : "";
    try {
      await bridge.prompts.restore(prompt.id, token);
      await refreshBoard();
      showToast({
        status: "success",
        title: "已还原",
      });
    } catch (err) {
      if (isVaultLockedError(err)) {
        handleSessionLocked(true);
        setUnlockVaultOpen(true);
      } else {
        showToast({
          status: "error",
          title: "还原失败",
          description: formatErrorMessage(err),
        });
      }
    }
  };

  const handleConfirmMoveSpace = async (
    targetSpace: SpaceKind,
    targetCategoryId: string | null,
  ) => {
    if (!moveModalState) return;
    const { prompt } = moveModalState;
    await bridge.prompts.moveSpace(
      prompt.id,
      targetSpace,
      targetCategoryId,
      vaultToken,
    );
    setEditorOpen(false);
    setEditingPrompt(null);
    await refreshBoard();
    showToast({
      status: "success",
      title: targetSpace === "vault" ? "已移入私密" : "已移出到普通",
    });
  };

  const handleSetupVault = async (password: string) => {
    const { token } = await bridge.vault.setup(password);
    vaultUnlockedRef.current = true;
    setVaultToken(token);
    setVaultStatus({ initialized: true, unlocked: true });
    setActiveSpace("vault");
    setNav({ kind: "all" });
    setSearchQuery("");
    setActiveTag("");
    showToast({
      status: "success",
      title: "已开启私密空间",
    });
  };

  const handleUnlockVault = async (password: string) => {
    const { token } = await bridge.vault.unlock(password);
    vaultUnlockedRef.current = true;
    setVaultToken(token);
    setVaultStatus({ initialized: true, unlocked: true });
    setActiveSpace("vault");
    setNav({ kind: "all" });
    setSearchQuery("");
    setActiveTag("");
    showToast({
      status: "success",
      title: "已解锁",
    });
  };

  const handleLockVault = async () => {
    handleSessionLocked(true);
    await bridge.vault.lock();
  };

  const handleChangePassword = async (
    oldPassword: string,
    newPassword: string,
  ) => {
    await bridge.vault.changePassword(oldPassword, newPassword, vaultToken);
    showToast({
      status: "success",
      title: "密码已更新",
    });
  };

  const handleResetVault = async (confirmPhrase: string) => {
    const wasUnlocked = vaultUnlockedRef.current;
    vaultUnlockedRef.current = false;
    try {
      await bridge.vault.resetAndWipe(confirmPhrase);
    } catch (err) {
      vaultUnlockedRef.current = wasUnlocked;
      throw err;
    }
    setVaultToken("");
    setVaultStatus({ initialized: false, unlocked: false });
    setOtherSpaceCategories([]);
    if (activeSpace === "vault") {
      setActiveSpace("public");
      setNav({ kind: "all" });
      setSearchQuery("");
      setActiveTag("");
      setCustomTags([]);
    }
    showToast({
      status: "info",
      title: "已重置私密空间",
    });
  };

  const handleUpdateSettings = async (patch: AppSettingsPatch) => {
    try {
      const updated = await bridge.settings.update(patch);
      setSettings(updated);
      if (patch.globalHotkey !== undefined) {
        showToast({
          status: "success",
          title: "快捷键已更新",
        });
      } else if (patch.hideOnCopy !== undefined) {
        showToast({
          status: "info",
          title: updated.hideOnCopy ? "已开启自动隐藏" : "已关闭自动隐藏",
        });
      }
    } catch (err) {
      showToast({
        status: "error",
        title: "保存失败",
        description: formatErrorMessage(err),
      });
      throw err;
    }
  };

  const handleOpenDataDir = async () => {
    try {
      await bridge.settings.openDataDir();
      if (bridge.mode === "preview") {
        showToast({
          status: "info",
          title: "预览模式",
          description: settings.dataDir,
        });
      } else {
        showToast({
          status: "success",
          title: "已打开目录",
        });
      }
    } catch (err) {
      showToast({
        status: "error",
        title: "打开失败",
        description: formatErrorMessage(err),
      });
    }
  };

  const handleSelectNav = (nextNav: NavSelection) => {
    if (nextNav.kind === "todo") {
      setSearchQuery("");
      setActiveTag("");
      if (activeSpace === "vault") {
        setActiveSpace("public");
        setEditorOpen(false);
        setEditingPrompt(null);
        setMoveModalState(null);
        setDeleteTarget(null);
      }
    } else if (nextNav.kind === "trash") {
      setActiveTag("");
    }
    setNav(nextNav);
  };

  const openTodoEditor = (todo: TodoItem, trigger?: HTMLElement | null) => {
    todoEditTriggerRef.current =
      trigger ??
      (typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setEditingTodo(todo);
    setTodoEditorSessionKey((prev) => prev + 1);
  };

  const handleCreateTodo = async (
    rawTitle: string,
    scope: TodoScope,
    dueDate: string | null,
  ): Promise<boolean> => {
    const title = rawTitle.trim();
    if (!title || todoCreateInFlightRef.current) {
      return false;
    }
    todoCreateInFlightRef.current = true;
    tempTodoSeqRef.current += 1;
    const tempId = `${OPTIMISTIC_TODO_PREFIX}${tempTodoSeqRef.current}`;
    const now = new Date().toISOString();
    const optimistic: TodoItem = {
      id: tempId,
      title,
      note: "",
      scope,
      dueDate: scope === "short" ? dueDate : null,
      completed: false,
      sortOrder: nextPendingTopSortOrder(todosRef.current, scope),
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    setTodoBusy(tempId, true);
    applyTodos([optimistic, ...todosRef.current]);
    try {
      const created = await bridge.todos.create(title, "", scope, dueDate);
      const rest = todosRef.current.filter(
        (item) => item.id !== tempId && item.id !== created.id,
      );
      applyTodos([...rest, created]);
      return true;
    } catch (err) {
      applyTodos(todosRef.current.filter((item) => item.id !== tempId));
      showToast({
        status: "error",
        title: "添加失败",
        description: formatErrorMessage(err),
      });
      return false;
    } finally {
      setTodoBusy(tempId, false);
      todoCreateInFlightRef.current = false;
    }
  };

  const handleUpdateTodo = async (
    id: string,
    title: string,
    note: string,
    scope: TodoScope,
    dueDate: string | null,
  ): Promise<void> => {
    const updated = await bridge.todos.update(id, title, note, scope, dueDate);
    const rest = todosRef.current.filter(
      (item) => item.id !== id && item.id !== updated.id,
    );
    applyTodos([...rest, updated]);
  };

  const handleToggleTodo = async (
    todo: TodoItem,
    completed: boolean,
  ): Promise<boolean> => {
    if (
      isOptimisticTodoId(todo.id) ||
      busyTodoIdsRef.current.has(todo.id)
    ) {
      return false;
    }
    const current = todosRef.current;
    const target = current.find((item) => item.id === todo.id);
    if (!target || target.completed === completed) {
      return true;
    }
    setTodoBusy(todo.id, true);
    const now = new Date().toISOString();
    const optimistic: TodoItem = completed
      ? { ...target, completed: true, completedAt: now, updatedAt: now }
      : {
          ...target,
          completed: false,
          completedAt: null,
          sortOrder: nextPendingTopSortOrder(current, target.scope),
          updatedAt: now,
        };
    applyTodos(
      current.map((item) => (item.id === todo.id ? optimistic : item)),
    );
    try {
      const server = await bridge.todos.setCompleted(todo.id, completed);
      const latest = todosRef.current;
      if (latest.some((item) => item.id === todo.id)) {
        applyTodos(
          latest.map((item) => (item.id === todo.id ? server : item)),
        );
      } else {
        applyTodos([...latest, server]);
      }
      return true;
    } catch (err) {
      const latest = todosRef.current;
      applyTodos(
        latest.some((item) => item.id === todo.id)
          ? latest.map((item) => (item.id === todo.id ? target : item))
          : [...latest, target],
      );
      showToast({
        status: "error",
        title: "操作失败",
        description: formatErrorMessage(err),
      });
      return false;
    } finally {
      setTodoBusy(todo.id, false);
    }
  };

  const handleReorderTodos = async (
    scope: TodoScope,
    orderedIds: string[],
  ): Promise<boolean> => {
    if (todoReorderInFlightRef.current) {
      return false;
    }
    const current = todosRef.current;
    const pendingById = new Map(
      current
        .filter((item) => !item.completed && item.scope === scope)
        .map((item) => [item.id, item]),
    );
    if (
      orderedIds.length !== pendingById.size ||
      orderedIds.some((id) => !pendingById.has(id))
    ) {
      return false;
    }
    todoReorderInFlightRef.current = true;
    const indexById = new Map(orderedIds.map((id, index) => [id, index]));
    const now = new Date().toISOString();
    applyTodos(
      current.map((item) => {
        if (item.scope !== scope) {
          return item;
        }
        const nextIndex = indexById.get(item.id);
        return nextIndex === undefined
          ? item
          : { ...item, sortOrder: nextIndex, updatedAt: now };
      }),
    );
    try {
      await bridge.todos.reorder(scope, orderedIds);
      return true;
    } catch (err) {
      const latest = todosRef.current;
      applyTodos(
        latest.map((item) => {
          const previous = pendingById.get(item.id);
          return previous && !item.completed
            ? {
                ...item,
                sortOrder: previous.sortOrder,
                updatedAt: previous.updatedAt,
              }
            : item;
        }),
      );
      showToast({
        status: "error",
        title: "排序失败",
        description: formatErrorMessage(err),
      });
      return false;
    } finally {
      todoReorderInFlightRef.current = false;
    }
  };

  const handleDeleteTodo = async (todo: TodoItem): Promise<boolean> => {
    if (
      isOptimisticTodoId(todo.id) ||
      busyTodoIdsRef.current.has(todo.id)
    ) {
      return false;
    }
    const snapshot = todosRef.current.find((item) => item.id === todo.id);
    if (!snapshot) {
      return true;
    }
    setTodoBusy(todo.id, true);
    applyTodos(todosRef.current.filter((item) => item.id !== todo.id));
    try {
      await bridge.todos.delete(todo.id);
      return true;
    } catch (err) {
      const latest = todosRef.current;
      if (!latest.some((item) => item.id === todo.id)) {
        applyTodos([...latest, snapshot]);
      }
      showToast({
        status: "error",
        title: "删除失败",
        description: formatErrorMessage(err),
      });
      return false;
    } finally {
      setTodoBusy(todo.id, false);
    }
  };

  const handleClearCompletedTodos = async (
    scope: TodoScope,
  ): Promise<boolean> => {
    if (todoClearInFlightRef.current) {
      return false;
    }
    const removed = todosRef.current.filter(
      (item) => item.completed && item.scope === scope,
    );
    if (removed.length === 0) {
      return true;
    }
    todoClearInFlightRef.current = true;
    applyTodos(
      todosRef.current.filter(
        (item) => !(item.completed && item.scope === scope),
      ),
    );
    try {
      await bridge.todos.clearCompleted(scope);
      return true;
    } catch (err) {
      const latest = todosRef.current;
      const existingIds = new Set(latest.map((item) => item.id));
      applyTodos([
        ...latest,
        ...removed.filter((item) => !existingIds.has(item.id)),
      ]);
      showToast({
        status: "error",
        title: "清除失败",
        description: formatErrorMessage(err),
      });
      return false;
    } finally {
      todoClearInFlightRef.current = false;
    }
  };

  const defaultEditorCategoryId =
    nav.kind === "category" ? nav.categoryId : null;
  const isTrashView = nav.kind === "trash";
  const isTodoView = nav.kind === "todo";
  const hasFilters = Boolean(searchQuery.trim() || activeTag);

  const sidebarProps = {
    activeSpace,
    nav,
    onSelectNav: handleSelectNav,
    onSwitchSpace: handleSwitchSpace,
    counts: sidebarCounts,
    categories,
    vaultStatus: effectiveVaultStatus,
    onCreateCategory: handleCreateCategory,
    onRenameCategory: handleRenameCategory,
    onReorderCategory: handleReorderCategory,
    onRequestDeleteCategory: (category: CategoryItem) =>
      setDeleteTarget({ kind: "category", category }),
    onOpenSetupVault: () => setSetupVaultOpen(true),
    onOpenUnlockVault: () => setUnlockVaultOpen(true),
    onLockVault: handleLockVault,
  };

  const deleteModalProps = useMemo(() => {
    if (!deleteTarget) {
      return {
        open: false,
        title: "",
        description: "",
        confirmLabel: "删除",
      };
    }
    if (deleteTarget.kind === "category") {
      return {
        open: true,
        title: `删除分类「${deleteTarget.category.name}」？`,
        description: "该分类下的条目将转入未分类。",
        confirmLabel: "删除",
      };
    }
    if (deleteTarget.kind === "prompt") {
      return {
        open: true,
        title: `彻底删除「${deleteTarget.prompt.title}」？`,
        description: "删除后无法恢复。",
        confirmLabel: "删除",
      };
    }
    return {
      open: true,
      title: "清空回收站？",
      description: "将永久删除回收站内全部条目。",
      confirmLabel: "清空",
    };
  }, [deleteTarget]);

  const enableGridLayout =
    !reducedMotion && prompts.length <= MAX_ANIMATED_GRID_LAYOUT_ITEMS;

  const modeTransformOrigin =
    bridge.mode === "preview" ? "center" : "top right";
  const modeExitDurationS =
    (reducedMotion ? MODE_EXIT_REDUCED_MS : MODE_EXIT_DURATION_MS) / 1000;
  const boardEnteringPose = reducedMotion
    ? { opacity: 0, scale: 1, y: 0 }
    : { opacity: 0, scale: 1.032, y: -4 };
  const boardExitingPose = reducedMotion
    ? { opacity: 0, scale: 1, y: 0 }
    : { opacity: 0, scale: 1.024, y: -2 };
  const workspaceEnteringPose = reducedMotion
    ? { opacity: 0, scale: 1, y: 0 }
    : { opacity: 0, scale: 0.97, y: 4 };
  const workspaceExitingPose = reducedMotion
    ? { opacity: 0, scale: 1, y: 0 }
    : { opacity: 0, scale: 0.976, y: -3 };
  const settledModePose = { opacity: 1, scale: 1, y: 0 };
  const isModeExiting = modeTransition.phase === "exiting";
  const boardTransition: Transition = isModeExiting
    ? { duration: modeExitDurationS, ease: MODE_MORPH_EASE }
    : reducedMotion
      ? { duration: MODE_ENTER_REDUCED_DURATION_S, ease: [...motionTokens.ease.standard] }
      : {
          scale: MODE_ENTER_BOARD_SPRING,
          y: MODE_ENTER_BOARD_SPRING,
          opacity: { duration: 0.14, ease: [...motionTokens.ease.standard] },
        };
  const workspaceTransition: Transition = isModeExiting
    ? { duration: modeExitDurationS, ease: MODE_MORPH_EASE }
    : reducedMotion
      ? { duration: MODE_ENTER_REDUCED_DURATION_S, ease: [...motionTokens.ease.standard] }
      : {
          scale: MODE_ENTER_WORKSPACE_SPRING,
          y: MODE_ENTER_WORKSPACE_SPRING,
          opacity: { duration: 0.15, ease: [...motionTokens.ease.standard] },
        };

  return (
    <>
        <div className="h-screen w-full overflow-hidden bg-background text-foreground">
          {windowState.boardMode ? (
            <motion.div
              key="board-mode"
              initial={modeEntranceSeq > 0 ? boardEnteringPose : false}
              animate={isModeExiting ? boardExitingPose : settledModePose}
              transition={boardTransition}
              style={{
                transformOrigin: modeTransformOrigin,
                willChange: isModeExiting ? "transform, opacity" : undefined,
              }}
              className={
                isModeExiting
                  ? "pointer-events-none h-full w-full"
                  : "h-full w-full"
              }
            >
              <CompactBoardView
                activeSpace={activeSpace}
                viewTitle={viewTitle}
                prompts={boardPrompts}
                loading={loading}
                pinned={windowState.pinned}
                isPreviewMode={bridge.mode === "preview"}
                showWindowControls={showWindowControls}
                animateEntrance={modeEntranceSeq > 0}
                onTogglePin={() => void handleToggleBoardPin()}
                onExitBoard={() => void handleExitBoardMode()}
                onCloseWindow={handleCloseWindow}
                onCopy={handleCopyPrompt}
              />
            </motion.div>
          ) : (
            <motion.div
              key="workspace-mode"
              initial={modeEntranceSeq > 0 ? workspaceEnteringPose : false}
              animate={isModeExiting ? workspaceExitingPose : settledModePose}
              transition={workspaceTransition}
              style={{
                transformOrigin: modeTransformOrigin,
                willChange: isModeExiting ? "transform, opacity" : undefined,
              }}
              className={
                isModeExiting
                  ? "pointer-events-none flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
                  : "flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
              }
            >
              <TopBar
                activeSpace={activeSpace}
                vaultStatus={effectiveVaultStatus}
                isTodoView={isTodoView}
                query={searchQuery}
                onQueryChange={setSearchQuery}
                searchInputRef={searchInputRef}
                theme={settings.theme}
                onCycleTheme={() => {
                  void handleUpdateSettings({
                    theme: getToggledThemeMode(
                      resolveEffectiveDark(settings.theme, systemPrefersDark),
                    ),
                  }).catch(() => {});
                }}
                onEnterBoardMode={() => void handleEnterBoardMode()}
                onOpenSettings={() => setSettingsOpen(true)}
                onOpenMobileMenu={() => setMobileDrawerOpen(true)}
                onSwitchSpace={handleSwitchSpace}
                onOpenUnlockOrSetupVault={() => {
                  if (!effectiveVaultStatus.initialized) {
                    setSetupVaultOpen(true);
                  } else {
                    setUnlockVaultOpen(true);
                  }
                }}
                showWindowControls={showWindowControls}
                isMaximised={isMaximised}
                onMinimiseWindow={handleMinimiseWindow}
                onToggleMaximiseWindow={handleToggleMaximiseWindow}
                onCloseWindow={handleCloseWindow}
              />

              <div className="flex min-h-0 w-full flex-1 overflow-hidden">
                <aside
                  aria-label="分类与空间导航"
                  data-surface="glass"
                  className="hidden h-full w-64 shrink-0 border-r border-border md:block lg:w-72"
                >
                  <SidebarNav {...sidebarProps} />
                </aside>

                <div
                  role="region"
                  aria-label="工作区主内容"
                  className="scrollbar-hide min-h-0 min-w-0 flex-1 overflow-y-auto px-inset-lg py-inset-xl sm:px-inset-xl lg:px-inset-2xl"
                >
                  <main className="mx-auto w-full max-w-[1200px] space-y-section">
                    {isTodoView ? (
                      <TodoView
                        todos={todos}
                        loading={loading}
                        busyIds={busyTodoIds}
                        onCreate={handleCreateTodo}
                        onToggle={handleToggleTodo}
                        onMove={handleReorderTodos}
                        onDelete={handleDeleteTodo}
                        onClearCompleted={handleClearCompletedTodos}
                        onEdit={openTodoEditor}
                      />
                    ) : (
                      <>
                    <WorkspaceToolbar
                      activeSpace={activeSpace}
                      viewTitle={viewTitle}
                      promptCount={prompts.length}
                      isTrashView={isTrashView}
                      sortBy={sortBy}
                      onSortChange={setSortBy}
                      spaceTags={spaceTags}
                      activeTag={activeTag}
                      onSelectTag={setActiveTag}
                      query={searchQuery}
                      onClearFilters={() => {
                        setSearchQuery("");
                        setActiveTag("");
                      }}
                      onCreatePrompt={() => openPromptEditor(null)}
                      onRequestEmptyTrash={() =>
                        setDeleteTarget({ kind: "emptyTrash", space: activeSpace })
                      }
                      onOpenChangePassword={() => setChangePasswordOpen(true)}
                      onLockVault={handleLockVault}
                      onSwitchToPublic={() => handleSwitchSpace("public")}
                    />

                    <AnimatePresence mode="wait" initial={false}>
                      {loading ? (
                        <motion.div
                          key="loading"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{
                            duration: motionTokens.duration.exit,
                            ease: [...motionTokens.ease.standard],
                          }}
                          aria-busy="true"
                          aria-label="正在加载提示词"
                          className="grid grid-cols-1 gap-gutter md:grid-cols-2 xl:grid-cols-3"
                        >
                          {[0, 1, 2].map((item) => (
                            <Skeleton
                              key={item}
                              variant="rect"
                              height={176}
                            />
                          ))}
                        </motion.div>
                      ) : prompts.length === 0 ? (
                        <motion.section
                          key="empty"
                          initial={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, y: 6, scale: 0.99 }
                          }
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={
                            reducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, y: -4, scale: 0.99 }
                          }
                          transition={{
                            duration: motionTokens.duration.standard,
                            ease: [...motionTokens.ease.enter],
                          }}
                          className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-background px-inset-xl py-inset-3xl text-center"
                        >
                          <span className="inline-flex size-12 items-center justify-center rounded-full bg-card text-muted-foreground">
                            {isTrashView ? (
                              <IconTrash size={20} />
                            ) : hasFilters ? (
                              <IconSearch size={20} />
                            ) : (
                              <IconFileText size={20} />
                            )}
                          </span>
                          <h3 className="font-display mt-stack-md text-base font-medium tracking-tight text-foreground">
                            {isTrashView
                              ? "回收站为空"
                              : hasFilters
                                ? "无匹配项"
                                : "暂无内容"}
                          </h3>
                          <div className="mt-stack-lg flex flex-wrap items-center justify-center gap-inline-sm">
                            {hasFilters ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setSearchQuery("");
                                  setActiveTag("");
                                }}
                              >
                                重置
                              </Button>
                            ) : null}
                            {!isTrashView ? (
                              <Button
                                variant="primary"
                                size="sm"
                                leftIcon={<IconPlus size={14} />}
                                onClick={() => openPromptEditor(null)}
                              >
                                新建
                              </Button>
                            ) : null}
                          </div>
                        </motion.section>
                      ) : (
                        <LayoutGroup id="prompt-grid">
                          <motion.section
                            key="grid"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{
                              duration: motionTokens.duration.fast,
                              ease: [...motionTokens.ease.standard],
                            }}
                            aria-label="提示词卡片网格"
                            className="grid grid-cols-1 gap-gutter md:grid-cols-2 xl:grid-cols-3"
                          >
                            <AnimatePresence
                              mode="popLayout"
                              initial={modeEntranceSeq > 0}
                            >
                              {prompts.map((prompt, index) => {
                                const staggerDelay = reducedMotion
                                  ? 0
                                  : Math.min(index * 0.018, 0.108);
                                return (
                                  <motion.div
                                    key={prompt.id}
                                    layout={enableGridLayout ? "position" : false}
                                    initial={
                                      reducedMotion
                                        ? { opacity: 0 }
                                        : { opacity: 0, y: 8, scale: 0.985 }
                                    }
                                    animate={{ opacity: 1, y: 0, scale: 1 }}
                                    exit={
                                      reducedMotion
                                        ? {
                                            opacity: 0,
                                            transition: { duration: 0.1 },
                                          }
                                        : {
                                            opacity: 0,
                                            scale: 0.97,
                                            transition: {
                                              duration: motionTokens.duration.exit,
                                              ease: [...motionTokens.ease.standard],
                                            },
                                          }
                                    }
                                    transition={{
                                      layout: motionTokens.spring.smooth,
                                      opacity: {
                                        duration: motionTokens.duration.standard,
                                        ease: [...motionTokens.ease.enter],
                                        delay: staggerDelay,
                                      },
                                      y: {
                                        ...motionTokens.spring.smooth,
                                        delay: staggerDelay,
                                      },
                                      scale: {
                                        ...motionTokens.spring.smooth,
                                        delay: staggerDelay,
                                      },
                                    }}
                                    className="flex flex-col"
                                  >
                                    <PromptCard
                                      prompt={prompt}
                                      categoryName={resolveCategoryLabel(
                                        prompt.categoryId,
                                        categories,
                                      )}
                                      isTrashView={isTrashView}
                                      onEdit={openPromptEditor}
                                      onCopy={handleCopyPrompt}
                                      onToggleBoard={handleToggleBoard}
                                      onRestore={handleRestorePrompt}
                                      onRequestPermanentDelete={(selected) =>
                                        setDeleteTarget({
                                          kind: "prompt",
                                          prompt: selected,
                                        })
                                      }
                                    />
                                  </motion.div>
                                );
                              })}
                            </AnimatePresence>
                          </motion.section>
                        </LayoutGroup>
                      )}
                    </AnimatePresence>
                      </>
                    )}
                  </main>
                </div>
              </div>

              <SidebarDrawer
                open={mobileDrawerOpen}
                onClose={() => setMobileDrawerOpen(false)}
                ariaLabel="导航侧边栏"
              >
                <SidebarNav
                  {...sidebarProps}
                  onNavigateComplete={() => setMobileDrawerOpen(false)}
                />
              </SidebarDrawer>

              <PromptEditorModal
                open={editorOpen}
                editorSessionKey={editorSessionKey}
                onOpenChange={setEditorOpen}
                prompt={editingPrompt}
                space={activeSpace}
                defaultCategoryId={defaultEditorCategoryId}
                categories={categories}
                customTags={customTags}
                vaultUnlocked={effectiveVaultStatus.unlocked}
                onCreate={handleCreatePrompt}
                onUpdate={handleUpdatePrompt}
                onSoftDelete={handleSoftDeletePrompt}
                onRequestMoveSpace={(prompt, targetSpace) =>
                  setMoveModalState({ prompt, targetSpace })
                }
                onCreateTag={handleCreateTag}
                onRenameTag={handleRenameTag}
                onDeleteTag={handleDeleteTag}
              />

              <TodoEditModal
                todo={editingTodo}
                sessionKey={todoEditorSessionKey}
                onOpenChange={(open) => {
                  if (!open) {
                    setEditingTodo(null);
                  }
                }}
                onSave={handleUpdateTodo}
                returnFocusRef={todoEditTriggerRef}
              />

              <MoveSpaceModal
                open={moveModalState !== null}
                onOpenChange={(open) => {
                  if (!open) {
                    setMoveModalState(null);
                  }
                }}
                prompt={moveModalState?.prompt ?? null}
                targetSpace={moveModalState?.targetSpace ?? "vault"}
                targetCategories={otherSpaceCategories}
                onConfirmMove={handleConfirmMoveSpace}
              />

              <ConfirmDeleteModal
                open={deleteModalProps.open}
                onOpenChange={(open) => {
                  if (!open) {
                    setDeleteTarget(null);
                  }
                }}
                title={deleteModalProps.title}
                description={deleteModalProps.description}
                confirmLabel={deleteModalProps.confirmLabel}
                onConfirm={handleConfirmDelete}
              />

              <SetupVaultModal
                open={setupVaultOpen}
                onOpenChange={setSetupVaultOpen}
                onSetup={handleSetupVault}
              />

              <UnlockVaultModal
                open={unlockVaultOpen}
                onOpenChange={setUnlockVaultOpen}
                onUnlock={handleUnlockVault}
                onForgotPassword={() => setResetVaultOpen(true)}
              />

              <ChangePasswordModal
                open={changePasswordOpen}
                onOpenChange={setChangePasswordOpen}
                onChangePassword={handleChangePassword}
              />

              <ResetVaultModal
                open={resetVaultOpen}
                onOpenChange={setResetVaultOpen}
                onResetAndWipe={handleResetVault}
              />

              <SettingsModal
                open={settingsOpen}
                onOpenChange={setSettingsOpen}
                settings={settings}
                onUpdateSettings={handleUpdateSettings}
                onOpenDataDir={handleOpenDataDir}
              />
            </motion.div>
          )}
        </div>
        <Toaster
          position="bottom-right"
          visibleToasts={4}
          duration={3600}
          containerAriaLabel="通知消息"
          className="app-toaster"
        />
    </>
  );
}

function isTrayMenuViewRoute(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return new URLSearchParams(window.location.search).get("view") === "tray-menu";
}

export function App() {
  if (isTrayMenuViewRoute()) {
    return (
      <MotionConfig reducedMotion="user">
        <TrayMenuView />
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <AppWorkspace />
    </MotionConfig>
  );
}
