import { useEffect, useRef, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { CategoryItem, SpaceKind, VaultStatus } from "@vocabulary-board/core";
import {
  Button,
  IconButton,
  Input,
  Sidebar,
  SidebarItem,
  Tooltip,
  type IconComponent,
} from "@sakaniui/react";
import {
  IconCheck,
  IconChecklist,
  IconChevronDown,
  IconChevronUp,
  IconFolder,
  IconFolderOpen,
  IconLayoutGrid,
  IconLock,
  IconLockOpen,
  IconPencil,
  IconPlus,
  IconShieldCheck,
  IconTrash,
  IconX,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
import {
  swapCategoryIds,
  type NavSelection,
  type SidebarCounts,
} from "../shared/board-helpers";

interface SidebarNavProps {
  activeSpace: SpaceKind;
  nav: NavSelection;
  onSelectNav: (next: NavSelection) => void;
  onSwitchSpace: (space: SpaceKind) => void;
  counts: SidebarCounts;
  categories: readonly CategoryItem[];
  vaultStatus: VaultStatus;
  onCreateCategory: (name: string) => Promise<void>;
  onRenameCategory: (id: string, name: string) => Promise<void>;
  onReorderCategory: (orderedIds: string[]) => Promise<void>;
  onRequestDeleteCategory: (category: CategoryItem) => void;
  onOpenSetupVault: () => void;
  onOpenUnlockVault: () => void;
  onLockVault: () => Promise<void>;
  onNavigateComplete?: () => void;
}

export function SidebarNav({
  activeSpace,
  nav,
  onSelectNav,
  onSwitchSpace,
  counts,
  categories,
  vaultStatus,
  onCreateCategory,
  onRenameCategory,
  onReorderCategory,
  onRequestDeleteCategory,
  onOpenSetupVault,
  onOpenUnlockVault,
  onLockVault,
  onNavigateComplete,
}: SidebarNavProps) {
  const reduced = useReducedMotion() ?? false;
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categorySubmitting, setCategorySubmitting] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [reordering, setReordering] = useState(false);
  const [locking, setLocking] = useState(false);

  const addInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (addingCategory) {
      addInputRef.current?.focus();
    }
  }, [addingCategory]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  const selectAndCloseMobile = (nextNav: NavSelection) => {
    onSelectNav(nextNav);
    onNavigateComplete?.();
  };

  const handleAddSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed || categorySubmitting) {
      return;
    }
    setCategorySubmitting(true);
    try {
      await onCreateCategory(trimmed);
      setNewCategoryName("");
      setAddingCategory(false);
    } catch {
      return;
    } finally {
      setCategorySubmitting(false);
    }
  };

  const handleRenameSubmit = async (event: FormEvent, id: string) => {
    event.preventDefault();
    const trimmed = renameDraft.trim();
    if (!trimmed || categorySubmitting) {
      return;
    }
    setCategorySubmitting(true);
    try {
      await onRenameCategory(id, trimmed);
      setRenamingId(null);
      setRenameDraft("");
    } catch {
      return;
    } finally {
      setCategorySubmitting(false);
    }
  };

  const handleMoveCategory = async (index: number, direction: "up" | "down") => {
    if (reordering) return;
    const orderedIds = categories.map((item) => item.id);
    const nextIds = swapCategoryIds(orderedIds, index, direction);
    if (nextIds.every((id, idx) => id === orderedIds[idx])) {
      return;
    }
    setReordering(true);
    try {
      await onReorderCategory(nextIds);
    } finally {
      setReordering(false);
    }
  };

  const handleLockClick = async () => {
    if (locking) return;
    setLocking(true);
    try {
      await onLockVault();
      onNavigateComplete?.();
    } finally {
      setLocking(false);
    }
  };

  const quickViews: Array<{
    key: NavSelection["kind"];
    nav: NavSelection;
    label: string;
    count: number;
    icon: IconComponent;
  }> = [
    {
      key: "todo",
      nav: { kind: "todo" },
      label: "待办",
      count: counts.todoCount,
      icon: IconChecklist,
    },
    {
      key: "all",
      nav: { kind: "all" },
      label: "全部",
      count: counts.allCount,
      icon: IconLayoutGrid,
    },
    {
      key: "trash",
      nav: { kind: "trash" },
      label: "回收站",
      count: counts.trashCount,
      icon: IconTrash,
    },
  ];

  const vaultFooterState = !vaultStatus.initialized
    ? "setup"
    : !vaultStatus.unlocked
      ? "locked"
      : "unlocked";

  return (
    <Sidebar className="app-sidebar">
      <div className="scrollbar-hide min-h-0 flex-1 space-y-section overflow-y-auto">
        <nav aria-label="视图" className="space-y-stack-xs">
          {quickViews.map((item) => (
            <SidebarItem
              key={item.key}
              icon={item.icon}
              label={item.label}
              active={nav.kind === item.key}
              activeIndicator={false}
              badge={String(item.count)}
              onClick={() => selectAndCloseMobile(item.nav)}
            />
          ))}
        </nav>

        <section aria-label="分类" className="space-y-stack-sm">
          <div className="flex items-center justify-between px-inset-md">
            <h2 className="text-xs font-medium text-muted-foreground">分类</h2>
            <Tooltip title="新建分类" pointer="center-right">
              <IconButton
                icon={IconPlus}
                variant="ghost"
                size="sm"
                aria-label="新建分类"
                onClick={() => {
                  setAddingCategory((prev) => !prev);
                  setNewCategoryName("");
                }}
              />
            </Tooltip>
          </div>

          <AnimatePresence initial={false}>
            {addingCategory ? (
              <motion.div
                key="add-category-form"
                initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0.1 } }
                    : {
                        height: 0,
                        opacity: 0,
                        transition: {
                          duration: motionTokens.duration.exit,
                          ease: [...motionTokens.ease.standard],
                        },
                      }
                }
                transition={
                  reduced ? { duration: 0.1 } : motionTokens.spring.smooth
                }
                className="overflow-hidden"
              >
                <form
                  onSubmit={(event) => void handleAddSubmit(event)}
                  className="flex items-start gap-inline-xs px-inset-xs"
                >
                  <div className="min-w-0 flex-1">
                    <Input
                      ref={addInputRef}
                      size="sm"
                      type="text"
                      value={newCategoryName}
                      onChange={(event) => setNewCategoryName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          setAddingCategory(false);
                          setNewCategoryName("");
                        }
                      }}
                      aria-label="新分类名称"
                      placeholder="分类名称"
                    />
                  </div>
                  <Tooltip title="确认" pointer="top-center">
                    <IconButton
                      type="submit"
                      icon={IconCheck}
                      variant="primary"
                      size="sm"
                      aria-label="确认创建分类"
                      disabled={!newCategoryName.trim() || categorySubmitting}
                    />
                  </Tooltip>
                  <Tooltip title="取消" pointer="top-center">
                    <IconButton
                      type="button"
                      icon={IconX}
                      variant="ghost"
                      size="sm"
                      aria-label="取消新建分类"
                      onClick={() => {
                        setAddingCategory(false);
                        setNewCategoryName("");
                      }}
                    />
                  </Tooltip>
                </form>
              </motion.div>
            ) : null}
          </AnimatePresence>

          <div className="space-y-stack-xs">
            <SidebarItem
              icon={IconFolderOpen}
              label="未分类"
              active={nav.kind === "uncategorized"}
              activeIndicator={false}
              badge={String(counts.uncategorizedCount)}
              onClick={() => selectAndCloseMobile({ kind: "uncategorized" })}
            />

            {categories.map((category, index) => {
              const isSelected =
                nav.kind === "category" && nav.categoryId === category.id;
              const isRenaming = renamingId === category.id;
              const count = counts.categoryCounts[category.id] ?? 0;

              if (isRenaming) {
                return (
                  <motion.form
                    key={category.id}
                    layout={reduced ? false : "position"}
                    transition={motionTokens.spring.morph}
                    onSubmit={(event) => void handleRenameSubmit(event, category.id)}
                    className="flex items-start gap-inline-xs px-inset-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <Input
                        ref={renameInputRef}
                        size="sm"
                        type="text"
                        value={renameDraft}
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            setRenamingId(null);
                            setRenameDraft("");
                          }
                        }}
                        aria-label={`重命名分类 ${category.name}`}
                      />
                    </div>
                    <Tooltip title="保存" pointer="top-center">
                      <IconButton
                        type="submit"
                        icon={IconCheck}
                        variant="primary"
                        size="sm"
                        aria-label="保存分类名称"
                        disabled={!renameDraft.trim() || categorySubmitting}
                      />
                    </Tooltip>
                    <Tooltip title="取消" pointer="top-center">
                      <IconButton
                        type="button"
                        icon={IconX}
                        variant="ghost"
                        size="sm"
                        aria-label="取消重命名"
                        onClick={() => {
                          setRenamingId(null);
                          setRenameDraft("");
                        }}
                      />
                    </Tooltip>
                  </motion.form>
                );
              }

              const actionButtons = (
                <>
                  <Tooltip title="上移" pointer="bottom-center">
                    <IconButton
                      icon={IconChevronUp}
                      variant="ghost"
                      size="sm"
                      aria-label={`上移分类 ${category.name}`}
                      disabled={index === 0 || reordering}
                      onClick={() => void handleMoveCategory(index, "up")}
                    />
                  </Tooltip>
                  <Tooltip title="下移" pointer="bottom-center">
                    <IconButton
                      icon={IconChevronDown}
                      variant="ghost"
                      size="sm"
                      aria-label={`下移分类 ${category.name}`}
                      disabled={index === categories.length - 1 || reordering}
                      onClick={() => void handleMoveCategory(index, "down")}
                    />
                  </Tooltip>
                  <Tooltip title="重命名" pointer="bottom-center">
                    <IconButton
                      icon={IconPencil}
                      variant="ghost"
                      size="sm"
                      aria-label={`重命名分类 ${category.name}`}
                      onClick={() => {
                        setRenamingId(category.id);
                        setRenameDraft(category.name);
                      }}
                    />
                  </Tooltip>
                  <Tooltip title="删除" pointer="bottom-center">
                    <IconButton
                      icon={IconTrash}
                      variant="ghost"
                      size="sm"
                      aria-label={`删除分类 ${category.name}`}
                      onClick={() => onRequestDeleteCategory(category)}
                      className="app-icon-danger"
                    />
                  </Tooltip>
                </>
              );

              return (
                <motion.div
                  key={category.id}
                  layout={reduced ? false : "position"}
                  transition={motionTokens.spring.morph}
                  className="group"
                >
                  <div
                    className={cn(
                      "relative isolate flex h-9 items-center justify-between gap-inline-xs rounded-lg px-inset-xs transition-colors",
                      !isSelected && "hover:bg-card/60",
                    )}
                  >
                    {isSelected ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 -z-10 rounded-lg bg-card shadow-sm"
                      />
                    ) : null}

                    <button
                      type="button"
                      onClick={() =>
                        selectAndCloseMobile({
                          kind: "category",
                          categoryId: category.id,
                        })
                      }
                      aria-current={isSelected ? "page" : undefined}
                      className={cn(
                        "flex h-full min-w-0 flex-1 items-center gap-inline-sm rounded-lg px-inset-sm text-left text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent",
                        isSelected
                          ? "text-foreground"
                          : "text-muted-foreground group-hover:text-foreground",
                      )}
                    >
                      <IconFolder size={16} className="shrink-0" />
                      <span className="truncate">{category.name}</span>
                    </button>

                    <span className="shrink-0 pr-inset-sm text-xs font-medium tabular-nums text-muted-foreground transition-opacity duration-150 md:group-hover:opacity-0 md:group-focus-within:opacity-0">
                      {count}
                    </span>

                    <div className="pointer-events-none absolute right-1 top-1/2 z-10 hidden -translate-y-1/2 translate-x-1 items-center gap-inline-xs rounded-lg border border-border bg-background px-inset-xs opacity-0 transition-[opacity,transform] duration-150 ease-out md:flex md:group-hover:pointer-events-auto md:group-hover:translate-x-0 md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:translate-x-0 md:group-focus-within:opacity-100">
                      {actionButtons}
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-inline-xs px-inset-sm pt-inset-xs md:hidden">
                    {actionButtons}
                  </div>
                </motion.div>
              );
            })}
          </div>
        </section>
      </div>

      <div className="shrink-0 pt-inset-sm">
        <AnimatePresence mode="wait" initial={false}>
          {vaultFooterState === "setup" ? (
            <motion.div
              key="vault-setup"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{
                duration: motionTokens.duration.fast,
                ease: [...motionTokens.ease.standard],
              }}
              className="flex items-center justify-between gap-inline-sm rounded-xl border border-border bg-background p-inset-md"
            >
              <span className="inline-flex min-w-0 items-center gap-inline-sm text-sm font-medium text-foreground">
                <IconLock size={16} className="shrink-0 text-muted-foreground" />
                <span className="truncate">私密空间</span>
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  onOpenSetupVault();
                  onNavigateComplete?.();
                }}
              >
                开启
              </Button>
            </motion.div>
          ) : vaultFooterState === "locked" ? (
            <motion.div
              key="vault-locked"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{
                duration: motionTokens.duration.fast,
                ease: [...motionTokens.ease.standard],
              }}
              className="flex items-center justify-between gap-inline-sm rounded-xl border border-border bg-background p-inset-md"
            >
              <span className="inline-flex min-w-0 items-center gap-inline-sm text-sm font-medium text-foreground">
                <IconLock size={16} className="shrink-0 text-warning" />
                <span className="truncate">私密空间</span>
              </span>
              <Button
                variant="primary"
                size="sm"
                leftIcon={<IconLockOpen size={14} />}
                onClick={() => {
                  onOpenUnlockVault();
                  onNavigateComplete?.();
                }}
              >
                解锁
              </Button>
            </motion.div>
          ) : (
            <motion.div
              key="vault-unlocked"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{
                duration: motionTokens.duration.fast,
                ease: [...motionTokens.ease.standard],
              }}
              className="space-y-stack-md rounded-xl border border-border bg-background p-inset-md"
            >
              <div className="flex items-center gap-inline-sm text-sm font-medium text-foreground">
                <IconShieldCheck size={16} className="shrink-0 text-success" />
                <span className="truncate">私密空间</span>
              </div>

              <div className="flex items-center gap-inline-sm">
                <Button
                  variant={activeSpace === "vault" ? "secondary" : "primary"}
                  size="sm"
                  onClick={() => {
                    onSwitchSpace(activeSpace === "vault" ? "public" : "vault");
                    onNavigateComplete?.();
                  }}
                  className="app-grow"
                >
                  {activeSpace === "vault" ? "返回" : "进入"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locking}
                  onClick={() => void handleLockClick()}
                  aria-label="锁定私密空间"
                  leftIcon={<IconLock size={14} />}
                >
                  锁定
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </Sidebar>
  );
}
