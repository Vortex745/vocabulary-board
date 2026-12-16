import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import type { CategoryItem, SpaceKind, VaultStatus } from "@vocabulary-board/core";
import {
  AppIcon,
  Button,
  cn,
  motionTokens,
  ScrollArea,
  Tooltip,
} from "@vocabulary-board/ui";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Folder,
  FolderOpen,
  LayoutGrid,
  ListTodo,
  Lock,
  LockOpen,
  Pencil,
  Plus,
  ShieldCheck,
  Trash,
  X,
  type KubaiIconComponent,
} from "kubai-icons-react/line";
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
  const navGroupId = useId();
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
    icon: KubaiIconComponent;
  }> = [
    {
      key: "todo",
      nav: { kind: "todo" },
      label: "待办",
      count: counts.todoCount,
      icon: ListTodo,
    },
    {
      key: "all",
      nav: { kind: "all" },
      label: "全部",
      count: counts.allCount,
      icon: LayoutGrid,
    },
    {
      key: "trash",
      nav: { kind: "trash" },
      label: "回收站",
      count: counts.trashCount,
      icon: Trash,
    },
  ];

  const vaultFooterState = !vaultStatus.initialized
    ? "setup"
    : !vaultStatus.unlocked
      ? "locked"
      : "unlocked";

  const activePillTransition = reduced
    ? { duration: 0 }
    : motionTokens.spring.morph;

  return (
    <div className="flex h-full flex-col justify-between gap-4 p-3">
      <ScrollArea
        className="min-h-0 flex-1"
        viewportClassName="space-y-5 pr-0.5"
        label="分类导航"
      >
        <LayoutGroup id={navGroupId}>
          <nav aria-label="视图" className="space-y-1">
            {quickViews.map((item) => {
              const Icon = item.icon;
              const active = nav.kind === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => selectAndCloseMobile(item.nav)}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative isolate flex h-9 w-full items-center justify-between gap-2 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                    active
                      ? "text-foreground"
                      : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
                  )}
                >
                  {active ? (
                    <motion.span
                      layoutId="sidebar-nav-active"
                      transition={activePillTransition}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-card"
                    />
                  ) : null}
                  <span className="flex items-center gap-2.5">
                    <AppIcon icon={Icon} size={16} className="size-4" />
                    <span>{item.label}</span>
                  </span>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    {item.count}
                  </span>
                </button>
              );
            })}
          </nav>

          <section aria-label="分类" className="space-y-1.5">
            <div className="flex items-center justify-between px-3">
              <h2 className="text-xs font-medium text-muted-foreground">分类</h2>
              <Tooltip content="新建分类" side="right">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="新建分类"
                  onClick={() => {
                    setAddingCategory((prev) => !prev);
                    setNewCategoryName("");
                  }}
                >
                  <AppIcon icon={Plus} size={14} className="size-3.5" />
                </Button>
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
                    className="flex items-center gap-1 rounded-full border border-border-strong bg-background p-1 pl-3"
                  >
                    <input
                      ref={addInputRef}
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
                      className="h-8 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground outline-none"
                    />
                    <Tooltip content="确认" side="top">
                      <Button
                        type="submit"
                        variant="primary"
                        size="icon"
                        aria-label="确认创建分类"
                        disabled={!newCategoryName.trim() || categorySubmitting}
                        className="shrink-0"
                      >
                        <AppIcon icon={Check} size={14} className="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="取消" side="top">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="取消新建分类"
                        onClick={() => {
                          setAddingCategory(false);
                          setNewCategoryName("");
                        }}
                        className="shrink-0"
                      >
                        <AppIcon icon={X} size={14} className="size-3.5" />
                      </Button>
                    </Tooltip>
                  </form>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <div className="space-y-1">
              <button
                type="button"
                onClick={() => selectAndCloseMobile({ kind: "uncategorized" })}
                aria-current={nav.kind === "uncategorized" ? "page" : undefined}
                className={cn(
                  "relative isolate flex h-9 w-full items-center justify-between gap-2 rounded-full px-3 text-sm font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                  nav.kind === "uncategorized"
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-card/60 hover:text-foreground",
                )}
              >
                {nav.kind === "uncategorized" ? (
                  <motion.span
                    layoutId="sidebar-nav-active"
                    transition={activePillTransition}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-card"
                  />
                ) : null}
                <span className="flex items-center gap-2.5">
                  <AppIcon icon={FolderOpen} size={16} className="size-4" />
                  <span>未分类</span>
                </span>
                <span className="text-xs font-medium tabular-nums text-muted-foreground">
                  {counts.uncategorizedCount}
                </span>
              </button>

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
                      className="flex items-center gap-1 rounded-full border border-border-strong bg-background p-1 pl-3"
                    >
                      <input
                        ref={renameInputRef}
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
                        className="h-8 min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none"
                      />
                      <Tooltip content="保存" side="top">
                        <Button
                          type="submit"
                          variant="primary"
                          size="icon"
                          aria-label="保存分类名称"
                          disabled={!renameDraft.trim() || categorySubmitting}
                          className="shrink-0"
                        >
                          <AppIcon icon={Check} size={14} className="size-3.5" />
                        </Button>
                      </Tooltip>
                      <Tooltip content="取消" side="top">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="取消重命名"
                          onClick={() => {
                            setRenamingId(null);
                            setRenameDraft("");
                          }}
                          className="shrink-0"
                        >
                          <AppIcon icon={X} size={14} className="size-3.5" />
                        </Button>
                      </Tooltip>
                    </motion.form>
                  );
                }

                const actionButtons = (
                  <>
                    <Tooltip content="上移" side="bottom">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`上移分类 ${category.name}`}
                        disabled={index === 0 || reordering}
                        onClick={() => void handleMoveCategory(index, "up")}
                        className="size-7"
                      >
                        <AppIcon icon={ArrowUp} size={13} className="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="下移" side="bottom">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`下移分类 ${category.name}`}
                        disabled={index === categories.length - 1 || reordering}
                        onClick={() => void handleMoveCategory(index, "down")}
                        className="size-7"
                      >
                        <AppIcon icon={ArrowDown} size={13} className="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="重命名" side="bottom">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`重命名分类 ${category.name}`}
                        onClick={() => {
                          setRenamingId(category.id);
                          setRenameDraft(category.name);
                        }}
                        className="size-7"
                      >
                        <AppIcon icon={Pencil} size={13} className="size-3.5" />
                      </Button>
                    </Tooltip>
                    <Tooltip content="删除" side="bottom">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`删除分类 ${category.name}`}
                        onClick={() => onRequestDeleteCategory(category)}
                        className="size-7 hover:bg-destructive/10 hover:text-destructive"
                      >
                        <AppIcon icon={Trash} size={13} className="size-3.5" />
                      </Button>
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
                        "relative isolate flex h-9 items-center justify-between gap-1 rounded-full px-1 transition-colors",
                        !isSelected && "hover:bg-card/60",
                      )}
                    >
                      {isSelected ? (
                        <motion.span
                          layoutId="sidebar-nav-active"
                          transition={activePillTransition}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-card"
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
                          "flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-full px-2 text-left text-sm font-medium outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                          isSelected
                            ? "text-foreground"
                            : "text-muted-foreground group-hover:text-foreground",
                        )}
                      >
                        <AppIcon icon={Folder} size={16} className="size-4" />
                        <span className="truncate">{category.name}</span>
                      </button>

                      <span className="shrink-0 pr-2 text-xs font-medium tabular-nums text-muted-foreground transition-opacity duration-150 md:group-hover:opacity-0 md:group-focus-within:opacity-0">
                        {count}
                      </span>

                      <div className="pointer-events-none absolute right-1 top-1/2 z-10 hidden -translate-y-1/2 translate-x-1 items-center gap-0.5 rounded-full border border-border bg-background px-0.5 py-0.5 opacity-0 transition-[opacity,transform] duration-150 ease-out md:flex md:group-hover:pointer-events-auto md:group-hover:translate-x-0 md:group-hover:opacity-100 md:group-focus-within:pointer-events-auto md:group-focus-within:translate-x-0 md:group-focus-within:opacity-100">
                        {actionButtons}
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-0.5 px-1.5 pt-1 md:hidden">
                      {actionButtons}
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </section>
        </LayoutGroup>
      </ScrollArea>

      <div className="shrink-0 pt-2">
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
              className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-background p-3"
            >
              <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                <AppIcon
                  icon={Lock}
                  size={16}
                  className="size-4 text-muted-foreground"
                />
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
              className="flex items-center justify-between gap-2 rounded-2xl border border-border bg-background p-3"
            >
              <span className="inline-flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                <AppIcon
                  icon={Lock}
                  size={16}
                  className="size-4 text-(--color-warning)"
                />
                <span className="truncate">私密空间</span>
              </span>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  onOpenUnlockVault();
                  onNavigateComplete?.();
                }}
              >
                <AppIcon icon={LockOpen} size={14} className="size-3.5" />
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
              className="space-y-2.5 rounded-2xl border border-border bg-background p-3"
            >
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <AppIcon
                  icon={ShieldCheck}
                  size={16}
                  className="size-4 text-(--color-success)"
                />
                <span className="truncate">私密空间</span>
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant={activeSpace === "vault" ? "secondary" : "primary"}
                  size="sm"
                  onClick={() => {
                    onSwitchSpace(activeSpace === "vault" ? "public" : "vault");
                    onNavigateComplete?.();
                  }}
                  className="flex-1"
                >
                  {activeSpace === "vault" ? "返回" : "进入"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={locking}
                  onClick={() => void handleLockClick()}
                  aria-label="锁定私密空间"
                >
                  <AppIcon icon={Lock} size={14} className="size-3.5" />
                  锁定
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
