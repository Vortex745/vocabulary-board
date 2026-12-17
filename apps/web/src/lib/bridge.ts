import type {
  AppSettings,
  AppSettingsPatch,
  CategoryItem,
  CreatePromptInput,
  PromptFilter,
  PromptItem,
  SpaceKind,
  TagItem,
  TodoItem,
  TodoScope,
  UpdatePromptInput,
  VaultAuthResult,
  VaultStatus,
  WindowState,
} from "@vocabulary-board/core";
import { createMockBridge } from "./mock-store";

export interface BoardBridge {
  readonly mode: "wails" | "preview";
  categories: {
    list: (space: SpaceKind, vaultToken: string) => Promise<CategoryItem[]>;
    create: (space: SpaceKind, name: string, vaultToken: string) => Promise<CategoryItem>;
    rename: (id: string, newName: string, vaultToken: string) => Promise<CategoryItem>;
    reorder: (space: SpaceKind, orderedIds: string[], vaultToken: string) => Promise<void>;
    delete: (id: string, vaultToken: string) => Promise<void>;
  };
  tags: {
    list: (space: SpaceKind, vaultToken: string) => Promise<TagItem[]>;
    create: (space: SpaceKind, name: string, vaultToken: string) => Promise<TagItem>;
    rename: (id: string, newName: string, vaultToken: string) => Promise<TagItem>;
    delete: (id: string, vaultToken: string) => Promise<void>;
  };
  prompts: {
    list: (filter: PromptFilter, vaultToken: string) => Promise<PromptItem[]>;
    create: (input: CreatePromptInput, vaultToken: string) => Promise<PromptItem>;
    update: (id: string, input: UpdatePromptInput, vaultToken: string) => Promise<PromptItem>;
    toggleBoard: (id: string, vaultToken: string) => Promise<PromptItem>;
    recordCopy: (id: string, renderedText: string, vaultToken: string) => Promise<PromptItem>;
    softDelete: (id: string, vaultToken: string) => Promise<void>;
    restore: (id: string, vaultToken: string) => Promise<void>;
    permanentDelete: (id: string, vaultToken: string) => Promise<void>;
    emptyTrash: (space: SpaceKind, vaultToken: string) => Promise<void>;
    moveSpace: (
      id: string,
      targetSpace: SpaceKind,
      targetCategoryId: string | null,
      vaultToken: string,
    ) => Promise<PromptItem>;
  };
  vault: {
    status: () => Promise<VaultStatus>;
    setup: (password: string) => Promise<VaultAuthResult>;
    unlock: (password: string) => Promise<VaultAuthResult>;
    lock: () => Promise<void>;
    changePassword: (oldPassword: string, newPassword: string, vaultToken: string) => Promise<void>;
    resetAndWipe: (confirmPhrase: string) => Promise<void>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: AppSettingsPatch) => Promise<AppSettings>;
    openDataDir: () => Promise<void>;
  };
  todos: {
    list: () => Promise<TodoItem[]>;
    create: (
      title: string,
      note: string,
      scope: TodoScope,
      dueDate: string | null,
    ) => Promise<TodoItem>;
    update: (
      id: string,
      title: string,
      note: string,
      scope: TodoScope,
      dueDate: string | null,
    ) => Promise<TodoItem>;
    setCompleted: (id: string, completed: boolean) => Promise<TodoItem>;
    reorder: (scope: TodoScope, orderedIds: string[]) => Promise<void>;
    delete: (id: string) => Promise<void>;
    clearCompleted: (scope: TodoScope) => Promise<number>;
  };
  window: {
    getState: () => Promise<WindowState>;
    enterBoardMode: () => Promise<WindowState>;
    exitBoardMode: () => Promise<WindowState>;
    setBoardPinned: (pinned: boolean) => Promise<WindowState>;
    minimise: () => Promise<void>;
    toggleMaximise: () => Promise<boolean>;
    isMaximised: () => Promise<boolean>;
    close: () => Promise<void>;
    syncTheme: (isDark: boolean) => Promise<void>;
    showMain: () => Promise<void>;
    toggleBoardModeFromTray: () => Promise<void>;
    hideTrayMenu: () => Promise<void>;
    quitApp: () => Promise<void>;
  };
  subscribeVaultLocked: (handler: () => void) => () => void;
  subscribeHotkeyConflict: (
    handler: (payload: { hotkey: string; error: string }) => void,
  ) => () => void;
  subscribeToggleBoardMode: (handler: () => void) => () => void;
  subscribeWindowMaximised: (handler: (maximised: boolean) => void) => () => void;
  subscribeTrayRefresh: (handler: () => void) => () => void;
  subscribeThemeChanged: (handler: (isDark: boolean) => void) => () => void;
}

const SERVICE_PREFIX = "vocabulary-board/desktop/internal/service";

interface WailsWindowLike {
  chrome?: {
    webview?: {
      postMessage?: unknown;
    };
  };
  webkit?: {
    messageHandlers?: {
      external?: {
        postMessage?: unknown;
      };
    };
  };
  wails?: {
    invoke?: unknown;
  };
}

export function isWailsDesktopRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  const win = window as unknown as WailsWindowLike;
  return Boolean(
    Reflect.get(window, "_wails") ||
      win.chrome?.webview?.postMessage ||
      win.webkit?.messageHandlers?.external?.postMessage ||
      win.wails?.invoke ||
      window.location.hostname === "wails.localhost",
  );
}

function normalizeError(err: unknown): Error {
  if (err instanceof Error) {
    return err;
  }
  if (typeof err === "string") {
    return new Error(err);
  }
  return new Error("操作失败，请稍后重试");
}

function createWailsBridge(): BoardBridge {
  const runtimePromise = import("@wailsio/runtime");
  const callService = async <T>(service: string, method: string, ...args: unknown[]): Promise<T> => {
    const runtime = await runtimePromise;
    try {
      const result = await runtime.Call.ByName(`${SERVICE_PREFIX}.${service}.${method}`, ...args);
      return result as T;
    } catch (err) {
      throw normalizeError(err);
    }
  };

  return {
    mode: "wails",
    categories: {
      list: async (space, vaultToken) =>
        (await callService<CategoryItem[] | null>("CategoryService", "List", space, vaultToken)) ?? [],
      create: (space, name, vaultToken) =>
        callService<CategoryItem>("CategoryService", "Create", space, name, vaultToken),
      rename: (id, newName, vaultToken) =>
        callService<CategoryItem>("CategoryService", "Rename", id, newName, vaultToken),
      reorder: (space, orderedIds, vaultToken) =>
        callService<void>("CategoryService", "Reorder", space, orderedIds, vaultToken),
      delete: (id, vaultToken) =>
        callService<void>("CategoryService", "Delete", id, vaultToken),
    },
    tags: {
      list: async (space, vaultToken) =>
        (await callService<TagItem[] | null>("TagService", "List", space, vaultToken)) ?? [],
      create: (space, name, vaultToken) =>
        callService<TagItem>("TagService", "Create", space, name, vaultToken),
      rename: (id, newName, vaultToken) =>
        callService<TagItem>("TagService", "Rename", id, newName, vaultToken),
      delete: (id, vaultToken) =>
        callService<void>("TagService", "Delete", id, vaultToken),
    },
    prompts: {
      list: async (filter, vaultToken) =>
        (await callService<PromptItem[] | null>("PromptService", "List", filter, vaultToken)) ?? [],
      create: (input, vaultToken) =>
        callService<PromptItem>("PromptService", "Create", input, vaultToken),
      update: (id, input, vaultToken) =>
        callService<PromptItem>("PromptService", "Update", id, input, vaultToken),
      toggleBoard: (id, vaultToken) =>
        callService<PromptItem>("PromptService", "ToggleBoard", id, vaultToken),
      recordCopy: (id, renderedText, vaultToken) =>
        callService<PromptItem>("PromptService", "RecordCopy", id, renderedText, vaultToken),
      softDelete: (id, vaultToken) =>
        callService<void>("PromptService", "SoftDelete", id, vaultToken),
      restore: (id, vaultToken) =>
        callService<void>("PromptService", "Restore", id, vaultToken),
      permanentDelete: (id, vaultToken) =>
        callService<void>("PromptService", "PermanentDelete", id, vaultToken),
      emptyTrash: (space, vaultToken) =>
        callService<void>("PromptService", "EmptyTrash", space, vaultToken),
      moveSpace: (id, targetSpace, targetCategoryId, vaultToken) =>
        callService<PromptItem>(
          "PromptService",
          "MoveSpace",
          id,
          targetSpace,
          targetCategoryId,
          vaultToken,
        ),
    },
    vault: {
      status: () => callService<VaultStatus>("VaultService", "Status"),
      setup: (password) => callService<VaultAuthResult>("VaultService", "Setup", password),
      unlock: (password) => callService<VaultAuthResult>("VaultService", "Unlock", password),
      lock: () => callService<void>("VaultService", "Lock"),
      changePassword: (oldPassword, newPassword, vaultToken) =>
        callService<void>("VaultService", "ChangePassword", oldPassword, newPassword, vaultToken),
      resetAndWipe: (confirmPhrase) =>
        callService<void>("VaultService", "ResetAndWipe", confirmPhrase),
    },
    settings: {
      get: () => callService<AppSettings>("SettingsService", "Get"),
      update: (patch) => callService<AppSettings>("SettingsService", "Update", patch),
      openDataDir: () => callService<void>("SettingsService", "OpenDataDir"),
    },
    todos: {
      list: async () =>
        (await callService<TodoItem[] | null>("TodoService", "List")) ?? [],
      create: (title, note, scope, dueDate) =>
        callService<TodoItem>(
          "TodoService",
          "Create",
          title,
          note,
          scope,
          dueDate ?? "",
        ),
      update: (id, title, note, scope, dueDate) =>
        callService<TodoItem>(
          "TodoService",
          "Update",
          id,
          title,
          note,
          scope,
          dueDate ?? "",
        ),
      setCompleted: (id, completed) =>
        callService<TodoItem>("TodoService", "SetCompleted", id, completed),
      reorder: (scope, orderedIds) =>
        callService<void>("TodoService", "Reorder", scope, orderedIds),
      delete: (id) => callService<void>("TodoService", "Delete", id),
      clearCompleted: async (scope) =>
        Number(await callService<number>("TodoService", "ClearCompleted", scope)) || 0,
    },
    window: {
      getState: () => callService<WindowState>("WindowService", "GetState"),
      enterBoardMode: () => callService<WindowState>("WindowService", "EnterBoardMode"),
      exitBoardMode: () => callService<WindowState>("WindowService", "ExitBoardMode"),
      setBoardPinned: (pinned) =>
        callService<WindowState>("WindowService", "SetBoardPinned", pinned),
      minimise: async () => {
        const runtime = await runtimePromise;
        await runtime.Window.Minimise();
      },
      toggleMaximise: async () => {
        const runtime = await runtimePromise;
        await runtime.Window.ToggleMaximise();
        return runtime.Window.IsMaximised();
      },
      isMaximised: async () => {
        const runtime = await runtimePromise;
        return runtime.Window.IsMaximised();
      },
      close: async () => {
        const runtime = await runtimePromise;
        await runtime.Window.Close();
      },
      syncTheme: async (isDark) => {
        const runtime = await runtimePromise;
        await Promise.all([
          isDark
            ? runtime.Window.SetBackgroundColour(21, 21, 21, 255)
            : runtime.Window.SetBackgroundColour(252, 252, 252, 255),
          callService<void>("WindowService", "SyncTheme", isDark),
        ]);
      },
      showMain: () => callService<void>("WindowService", "ShowMainWindow"),
      toggleBoardModeFromTray: () =>
        callService<void>("WindowService", "ToggleBoardModeFromTray"),
      hideTrayMenu: () => callService<void>("WindowService", "HideTrayMenu"),
      quitApp: () => callService<void>("WindowService", "QuitApp"),
    },
    subscribeVaultLocked: (handler) => {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        unsubscribe = runtime.Events.On("vault:locked", () => {
          handler();
        });
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
    subscribeHotkeyConflict: (handler) => {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        unsubscribe = runtime.Events.On("hotkey:conflict", (event) => {
          const data = event?.data as { hotkey?: string; error?: string } | undefined;
          handler({
            hotkey: data?.hotkey ?? "",
            error: data?.error ?? "",
          });
        });
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
    subscribeToggleBoardMode: (handler) => {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        unsubscribe = runtime.Events.On("window:toggle-board-mode", () => {
          handler();
        });
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
    subscribeWindowMaximised: (handler) => {
      const unsubscribers: Array<() => void> = [];
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        const { Common } = runtime.Events.Types;
        unsubscribers.push(
          runtime.Events.On(Common.WindowMaximise, () => handler(true)),
          runtime.Events.On(Common.WindowUnMaximise, () => handler(false)),
          runtime.Events.On(Common.WindowRestore, () => handler(false)),
        );
      });
      return () => {
        disposed = true;
        for (const off of unsubscribers) {
          off();
        }
      };
    },
    subscribeTrayRefresh: (handler) => {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        unsubscribe = runtime.Events.On("tray:refresh", () => {
          handler();
        });
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
    subscribeThemeChanged: (handler) => {
      let unsubscribe: (() => void) | null = null;
      let disposed = false;
      void runtimePromise.then((runtime) => {
        if (disposed) {
          return;
        }
        unsubscribe = runtime.Events.On("theme:changed", (event) => {
          const data = event?.data as { isDark?: boolean } | undefined;
          if (typeof data?.isDark === "boolean") {
            handler(data.isDark);
          }
        });
      });
      return () => {
        disposed = true;
        unsubscribe?.();
      };
    },
  };
}

let cachedBridge: BoardBridge | null = null;

export function getBridge(): BoardBridge {
  if (!cachedBridge) {
    cachedBridge = isWailsDesktopRuntime() ? createWailsBridge() : createMockBridge();
  }
  return cachedBridge;
}
