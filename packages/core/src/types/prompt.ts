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

export interface PromptItem {
  id: string;
  space: SpaceKind;
  categoryId: string | null;
  title: string;
  content: string;
  note: string;
  tags: string[];
  isFavorite: boolean;
  copyCount: number;
  lastCopiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface VaultStatus {
  initialized: boolean;
  unlocked: boolean;
}

export interface AppSettings {
  theme: ThemeMode;
  globalHotkey: string;
  hideOnCopy: boolean;
  dataDir: string;
}
