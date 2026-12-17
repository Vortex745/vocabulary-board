export type SpaceKind = "public" | "vault";

export type ThemeMode = "light" | "dark" | "system";

export type PromptSortBy = "updatedAt" | "copyCount" | "createdAt";

export interface CategoryItem {
  id: string;
  space: SpaceKind;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface TagItem {
  id: string;
  space: SpaceKind;
  name: string;
  createdAt: string;
  updatedAt: string;
}

export type TodoScope = "short" | "long";

export interface TodoItem {
  id: string;
  title: string;
  note: string;
  scope: TodoScope;
  dueDate: string | null;
  completed: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface PromptItem {
  id: string;
  space: SpaceKind;
  categoryId: string | null;
  title: string;
  content: string;
  tags: string[];
  inBoard: boolean;
  copyCount: number;
  lastCopiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface PromptFilter {
  space: SpaceKind;
  categoryId: string;
  onlyTrash: boolean;
  onlyInBoard?: boolean;
  tag: string;
  query: string;
  sortBy: PromptSortBy;
}

export interface CreatePromptInput {
  space: SpaceKind;
  categoryId: string | null;
  title: string;
  content: string;
  tags: string[];
  inBoard: boolean;
}

export interface UpdatePromptInput {
  categoryId: string | null;
  title: string;
  content: string;
  tags: string[];
  inBoard: boolean;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
}

export interface VaultAuthResult {
  token: string;
}

export interface AppSettings {
  theme: ThemeMode;
  globalHotkey: string;
  hideOnCopy: boolean;
  dataDir: string;
  hotkeyError?: string;
}

export interface AppSettingsPatch {
  theme?: ThemeMode;
  globalHotkey?: string;
  hideOnCopy?: boolean;
}

export interface WindowState {
  boardMode: boolean;
  pinned: boolean;
}
