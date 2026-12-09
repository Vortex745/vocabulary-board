import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type {
  CategoryItem,
  CreatePromptInput,
  PromptItem,
  SpaceKind,
  TagItem,
  UpdatePromptInput,
} from "@vocabulary-board/core";
import {
  AnimatedBadge,
  AppIcon,
  ArcSelect,
  ArcSwitch,
  Button,
  cn,
  Dialog,
  DialogContent,
  Input,
  motionTokens,
  ScrollArea,
  StatefulButton,
  type ButtonState,
} from "@vocabulary-board/ui";
import {
  ArrowLeftRight,
  Check,
  Lock,
  Pencil,
  Plus,
  Shield,
  Trash,
  X,
} from "kubai-icons-react/line";
import { formatErrorMessage } from "../shared/board-helpers";
import { UnsavedChangesModal } from "./ConfirmModals";

const UNCATEGORIZED_VALUE = "__uncategorized__";

interface FormSnapshot {
  title: string;
  categoryId: string;
  tags: string[];
  inBoard: boolean;
  content: string;
}

export interface PromptEditorModalProps {
  open: boolean;
  editorSessionKey: number;
  onOpenChange: (open: boolean) => void;
  prompt: PromptItem | null;
  space: SpaceKind;
  defaultCategoryId: string | null;
  categories: readonly CategoryItem[];
  customTags: readonly TagItem[];
  vaultUnlocked: boolean;
  onCreate: (input: CreatePromptInput) => Promise<void>;
  onUpdate: (id: string, input: UpdatePromptInput) => Promise<void>;
  onSoftDelete: (prompt: PromptItem) => Promise<void>;
  onRequestMoveSpace: (prompt: PromptItem, targetSpace: SpaceKind) => void;
  onCreateTag: (name: string) => Promise<TagItem>;
  onRenameTag: (id: string, newName: string) => Promise<TagItem>;
  onDeleteTag: (tag: TagItem) => Promise<void>;
}

function buildSnapshot(
  prompt: PromptItem | null,
  defaultCategoryId: string | null,
): FormSnapshot {
  if (prompt) {
    return {
      title: prompt.title,
      categoryId: prompt.categoryId ?? "",
      tags: [...prompt.tags],
      inBoard: prompt.inBoard,
      content: prompt.content,
    };
  }
  return {
    title: "",
    categoryId: defaultCategoryId ?? "",
    tags: [],
    inBoard: false,
    content: "",
  };
}

function snapshotsEqual(a: FormSnapshot, b: FormSnapshot): boolean {
  if (
    a.title !== b.title ||
    a.categoryId !== b.categoryId ||
    a.inBoard !== b.inBoard ||
    a.content !== b.content ||
    a.tags.length !== b.tags.length
  ) {
    return false;
  }
  return a.tags.every((tag, idx) => tag === b.tags[idx]);
}

function hasTag(list: readonly string[], name: string): boolean {
  const lower = name.toLowerCase();
  return list.some((item) => item.toLowerCase() === lower);
}

function removeTag(list: readonly string[], name: string): string[] {
  const lower = name.toLowerCase();
  return list.filter((item) => item.toLowerCase() !== lower);
}

function replaceTag(
  list: readonly string[],
  oldName: string,
  newName: string,
): string[] {
  const oldLower = oldName.toLowerCase();
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    const candidate = item.toLowerCase() === oldLower ? newName : item;
    const key = candidate.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      next.push(candidate);
    }
  }
  return next;
}

function PromptEditorBody({
  prompt,
  space,
  defaultCategoryId,
  categories,
  customTags,
  vaultUnlocked,
  onDirtyChange,
  onRenamingTagChange,
  onRequestClose,
  onForceClose,
  onCreate,
  onUpdate,
  onSoftDelete,
  onRequestMoveSpace,
  onCreateTag,
  onRenameTag,
  onDeleteTag,
}: {
  prompt: PromptItem | null;
  space: SpaceKind;
  defaultCategoryId: string | null;
  categories: readonly CategoryItem[];
  customTags: readonly TagItem[];
  vaultUnlocked: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onRenamingTagChange: (renaming: boolean) => void;
  onRequestClose: (dirty: boolean) => void;
  onForceClose: () => void;
  onCreate: (input: CreatePromptInput) => Promise<void>;
  onUpdate: (id: string, input: UpdatePromptInput) => Promise<void>;
  onSoftDelete: (prompt: PromptItem) => Promise<void>;
  onRequestMoveSpace: (prompt: PromptItem, targetSpace: SpaceKind) => void;
  onCreateTag: (name: string) => Promise<TagItem>;
  onRenameTag: (id: string, newName: string) => Promise<TagItem>;
  onDeleteTag: (tag: TagItem) => Promise<void>;
}) {
  const reduced = useReducedMotion() ?? false;
  const isEditing = prompt !== null;
  const [initialSnapshot, setInitialSnapshot] = useState<FormSnapshot>(() =>
    buildSnapshot(prompt, defaultCategoryId),
  );
  const [title, setTitle] = useState(initialSnapshot.title);
  const [categoryId, setCategoryId] = useState(initialSnapshot.categoryId);
  const [tags, setTags] = useState<string[]>(initialSnapshot.tags);
  const [tagDraft, setTagDraft] = useState("");
  const [tagBusy, setTagBusy] = useState(false);
  const [tagError, setTagError] = useState<string | null>(null);
  const [renamingTagId, setRenamingTagId] = useState<string | null>(null);
  const [renameTagDraft, setRenameTagDraft] = useState("");
  const renameTagInputRef = useRef<HTMLInputElement>(null);

  const [inBoard, setInBoard] = useState(initialSnapshot.inBoard);
  const [content, setContent] = useState(initialSnapshot.content);

  const [saveState, setSaveState] = useState<ButtonState>("idle");
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [contentError, setContentError] = useState<string | undefined>(
    undefined,
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const active = renamingTagId !== null;
    onRenamingTagChange(active);
    if (active) {
      renameTagInputRef.current?.focus();
      renameTagInputRef.current?.select();
    }
    return () => {
      onRenamingTagChange(false);
    };
  }, [renamingTagId, onRenamingTagChange]);

  const checkDirty = (
    next: FormSnapshot,
    base: FormSnapshot = initialSnapshot,
  ) => {
    const dirty = !snapshotsEqual(base, next);
    onDirtyChange(dirty);
    return dirty;
  };

  const currentSnapshot: FormSnapshot = {
    title,
    categoryId,
    tags,
    inBoard,
    content,
  };

  const orphanTags = useMemo(
    () =>
      tags.filter(
        (tag) =>
          !customTags.some(
            (item) => item.name.toLowerCase() === tag.toLowerCase(),
          ),
      ),
    [tags, customTags],
  );

  const cancelRenameTag = () => {
    setRenamingTagId(null);
    setRenameTagDraft("");
    setTagError(null);
  };

  const handleToggleTag = (tagName: string) => {
    const nextTags = hasTag(tags, tagName)
      ? removeTag(tags, tagName)
      : [...tags, tagName];
    setTags(nextTags);
    setTagError(null);
    checkDirty({ ...currentSnapshot, tags: nextTags });
  };

  const handleCreateAndSelectTag = async (rawTag: string) => {
    const clean = rawTag.trim();
    if (!clean || tagBusy) {
      return;
    }
    setTagBusy(true);
    setTagError(null);
    try {
      const created = await onCreateTag(clean);
      const nextTags = hasTag(tags, created.name)
        ? tags
        : [...tags, created.name];
      setTags(nextTags);
      setTagDraft("");
      checkDirty({ ...currentSnapshot, tags: nextTags });
    } catch (err) {
      setTagError(formatErrorMessage(err));
    } finally {
      setTagBusy(false);
    }
  };

  const handleCommitRenameTag = async (tagItem: TagItem) => {
    const trimmed = renameTagDraft.trim();
    if (!trimmed) {
      setTagError("标签名称不能为空");
      return;
    }
    if (tagBusy) {
      return;
    }
    if (trimmed === tagItem.name) {
      cancelRenameTag();
      return;
    }
    setTagBusy(true);
    setTagError(null);
    try {
      const renamed = await onRenameTag(tagItem.id, trimmed);
      const nextTags = replaceTag(tags, tagItem.name, renamed.name);
      const nextInitialSnapshot: FormSnapshot = {
        ...initialSnapshot,
        tags: replaceTag(initialSnapshot.tags, tagItem.name, renamed.name),
      };
      setTags(nextTags);
      setInitialSnapshot(nextInitialSnapshot);
      setRenamingTagId(null);
      setRenameTagDraft("");
      checkDirty({ ...currentSnapshot, tags: nextTags }, nextInitialSnapshot);
    } catch (err) {
      setTagError(formatErrorMessage(err));
    } finally {
      setTagBusy(false);
    }
  };

  const handleDeleteTagClick = async (tagItem: TagItem) => {
    if (tagBusy) {
      return;
    }
    setTagBusy(true);
    setTagError(null);
    try {
      await onDeleteTag(tagItem);
      const nextTags = removeTag(tags, tagItem.name);
      const nextInitialSnapshot: FormSnapshot = {
        ...initialSnapshot,
        tags: removeTag(initialSnapshot.tags, tagItem.name),
      };
      setTags(nextTags);
      setInitialSnapshot(nextInitialSnapshot);
      if (renamingTagId === tagItem.id) {
        setRenamingTagId(null);
        setRenameTagDraft("");
      }
      checkDirty({ ...currentSnapshot, tags: nextTags }, nextInitialSnapshot);
    } catch (err) {
      setTagError(formatErrorMessage(err));
    } finally {
      setTagBusy(false);
    }
  };

  const handleTagInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      void handleCreateAndSelectTag(tagDraft);
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    let invalid = false;

    if (!trimmedTitle) {
      setTitleError("请输入标题");
      invalid = true;
    } else {
      setTitleError(undefined);
    }

    if (!trimmedContent) {
      setContentError("请输入正文");
      invalid = true;
    } else {
      setContentError(undefined);
    }

    if (invalid) {
      return;
    }

    setSaveState("loading");
    setFormError(null);
    setTagError(null);
    try {
      let pendingTags = tags;
      const trimmedDraft = tagDraft.trim();
      if (trimmedDraft) {
        const created = await onCreateTag(trimmedDraft);
        pendingTags = hasTag(tags, created.name)
          ? tags
          : [...tags, created.name];
        setTags(pendingTags);
        setTagDraft("");
      }

      if (prompt) {
        await onUpdate(prompt.id, {
          categoryId: categoryId || null,
          title: trimmedTitle,
          content,
          tags: pendingTags,
          inBoard,
        });
      } else {
        await onCreate({
          space,
          categoryId: categoryId || null,
          title: trimmedTitle,
          content,
          tags: pendingTags,
          inBoard,
        });
      }
      setSaveState("success");
      onDirtyChange(false);
      onForceClose();
    } catch (err) {
      setSaveState("error");
      setFormError(formatErrorMessage(err));
    }
  };

  const handleSoftDeleteClick = async () => {
    if (!prompt || deleteBusy) {
      return;
    }
    setDeleteBusy(true);
    setFormError(null);
    try {
      await onSoftDelete(prompt);
      onDirtyChange(false);
      onForceClose();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "删除失败");
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleMoveSpaceClick = () => {
    if (!prompt) {
      return;
    }
    if (!snapshotsEqual(initialSnapshot, currentSnapshot)) {
      setFormError("请先保存当前修改");
      return;
    }
    const targetSpace: SpaceKind =
      prompt.space === "public" ? "vault" : "public";
    onRequestMoveSpace(prompt, targetSpace);
  };

  const isDirtyNow = !snapshotsEqual(initialSnapshot, currentSnapshot);
  const hasTagChips = customTags.length > 0 || orphanTags.length > 0;

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex min-h-0 flex-1 flex-col"
    >
      {space === "vault" ? (
        <div className="mb-3">
          <AnimatedBadge
            status="neutral"
            size="sm"
            icon={<AppIcon icon={Lock} size={12} className="size-3" />}
          >
            私密
          </AnimatedBadge>
        </div>
      ) : null}

      <ScrollArea
        scrollbars="hidden"
        fade={0}
        className="-mx-1 min-h-0"
        viewportClassName="space-y-4 px-1 py-0.5"
        maxHeight="62vh"
        label="提示词内容"
      >
        <Input
          label="标题"
          value={title}
          onChange={(nextValue) => {
            setTitle(nextValue);
            checkDirty({ ...currentSnapshot, title: nextValue });
            if (titleError && nextValue.trim()) {
              setTitleError(undefined);
            }
          }}
          error={titleError}
          placeholder="标题"
        />

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
          <ArcSelect
            id="prompt-editor-category"
            label="分类"
            value={categoryId || UNCATEGORIZED_VALUE}
            onValueChange={(nextValue) => {
              const nextCategory =
                nextValue === UNCATEGORIZED_VALUE ? "" : nextValue;
              setCategoryId(nextCategory);
              checkDirty({ ...currentSnapshot, categoryId: nextCategory });
            }}
            options={[
              { value: UNCATEGORIZED_VALUE, label: "未分类" },
              ...categories.map((cat) => ({ value: cat.id, label: cat.name })),
            ]}
          />

          <div className="flex h-10 items-center justify-between rounded-full border border-border bg-background px-4">
            <span className="text-sm font-medium text-foreground">加入看板</span>
            <ArcSwitch
              checked={inBoard}
              onCheckedChange={(checked) => {
                setInBoard(checked);
                checkDirty({ ...currentSnapshot, inBoard: checked });
              }}
              aria-label="加入看板"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <label
              htmlFor="prompt-editor-tag-input"
              className="text-xs font-medium text-foreground"
            >
              标签
            </label>
            {tags.length > 0 ? (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                已选 {tags.length}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <input
              id="prompt-editor-tag-input"
              type="text"
              value={tagDraft}
              onChange={(event) => {
                setTagDraft(event.target.value);
                if (tagError) {
                  setTagError(null);
                }
              }}
              onKeyDown={handleTagInputKeyDown}
              disabled={tagBusy}
              placeholder="输入自定义标签回车"
              className="h-10 min-w-0 flex-1 rounded-full border border-border bg-background px-4 text-sm text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:opacity-60"
            />
            <Button
              type="button"
              variant="secondary"
              size="md"
              onClick={() => void handleCreateAndSelectTag(tagDraft)}
              disabled={!tagDraft.trim() || tagBusy}
            >
              <AppIcon icon={Plus} size={16} className="size-4" />
              添加
            </Button>
          </div>

          {hasTagChips ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <AnimatePresence mode="popLayout" initial={false}>
                {customTags.map((tagItem) => {
                  const isRenaming = renamingTagId === tagItem.id;
                  if (isRenaming) {
                    return (
                      <motion.div
                        key={tagItem.id}
                        layout={reduced ? false : "position"}
                        initial={
                          reduced
                            ? { opacity: 0 }
                            : { opacity: 0, scale: 0.94 }
                        }
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          reduced
                            ? { opacity: 0 }
                            : { opacity: 0, scale: 0.94 }
                        }
                        transition={
                          reduced
                            ? { duration: 0.1 }
                            : motionTokens.spring.snappy
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            event.preventDefault();
                            event.stopPropagation();
                            cancelRenameTag();
                          }
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-full border border-border-strong bg-background pl-2.5 pr-1"
                      >
                        <input
                          ref={renameTagInputRef}
                          type="text"
                          value={renameTagDraft}
                          onChange={(event) => {
                            setRenameTagDraft(event.target.value);
                            if (tagError) {
                              setTagError(null);
                            }
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              event.stopPropagation();
                              void handleCommitRenameTag(tagItem);
                            } else if (event.key === "Escape") {
                              event.preventDefault();
                              event.stopPropagation();
                              cancelRenameTag();
                            }
                          }}
                          disabled={tagBusy}
                          aria-label={`重命名标签 ${tagItem.name}`}
                          className="h-6 w-24 min-w-0 bg-transparent text-xs text-foreground outline-none"
                        />
                        <button
                          type="button"
                          aria-label={`保存标签 ${tagItem.name}`}
                          disabled={!renameTagDraft.trim() || tagBusy}
                          onClick={() => void handleCommitRenameTag(tagItem)}
                          className="inline-flex size-5 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none transition-opacity hover:opacity-90 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
                        >
                          <AppIcon icon={Check} size={12} className="size-3" />
                        </button>
                        <button
                          type="button"
                          aria-label="取消修改标签"
                          disabled={tagBusy}
                          onClick={cancelRenameTag}
                          className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
                        >
                          <AppIcon icon={X} size={12} className="size-3" />
                        </button>
                      </motion.div>
                    );
                  }

                  const selected = hasTag(tags, tagItem.name);
                  return (
                    <motion.div
                      key={tagItem.id}
                      layout={reduced ? false : "position"}
                      initial={
                        reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
                      }
                      animate={{ opacity: 1, scale: 1 }}
                      exit={
                        reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
                      }
                      transition={
                        reduced
                          ? { duration: 0.1 }
                          : motionTokens.spring.snappy
                      }
                      className={cn(
                        "inline-flex h-8 items-center gap-0.5 rounded-full border pl-2.5 pr-1 text-xs font-medium transition-colors",
                        selected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-background text-foreground hover:border-border-strong hover:bg-card",
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={selected}
                        disabled={tagBusy}
                        onClick={() => handleToggleTag(tagItem.name)}
                        className="inline-flex h-full items-center pr-1 outline-none focus-visible:underline"
                      >
                        #{tagItem.name}
                      </button>
                      <button
                        type="button"
                        aria-label={`修改标签 ${tagItem.name}`}
                        disabled={tagBusy}
                        onClick={() => {
                          setRenamingTagId(tagItem.id);
                          setRenameTagDraft(tagItem.name);
                          setTagError(null);
                        }}
                        className={cn(
                          "inline-flex size-5 items-center justify-center rounded-full outline-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                          selected
                            ? "text-primary-foreground/80 hover:bg-primary-foreground/15 hover:text-primary-foreground"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <AppIcon icon={Pencil} size={12} className="size-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除标签 ${tagItem.name}`}
                        disabled={tagBusy}
                        onClick={() => void handleDeleteTagClick(tagItem)}
                        className={cn(
                          "inline-flex size-5 items-center justify-center rounded-full outline-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                          selected
                            ? "text-primary-foreground/80 hover:bg-primary-foreground/15 hover:text-primary-foreground"
                            : "text-muted-foreground hover:bg-destructive/10 hover:text-destructive",
                        )}
                      >
                        <AppIcon icon={Trash} size={12} className="size-3" />
                      </button>
                    </motion.div>
                  );
                })}

                {orphanTags.map((tag) => (
                  <motion.span
                    key={`orphan-${tag}`}
                    layout={reduced ? false : "position"}
                    initial={
                      reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
                    }
                    animate={{ opacity: 1, scale: 1 }}
                    exit={
                      reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92 }
                    }
                    transition={
                      reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-primary bg-primary pl-2.5 pr-1.5 text-xs font-medium text-primary-foreground"
                  >
                    <span>#{tag}</span>
                    <button
                      type="button"
                      aria-label={`移除标签 ${tag}`}
                      disabled={tagBusy}
                      onClick={() => handleToggleTag(tag)}
                      className="inline-flex size-5 items-center justify-center rounded-full text-primary-foreground/80 outline-none transition-colors hover:bg-primary-foreground/15 hover:text-primary-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
                    >
                      <AppIcon icon={X} size={12} className="size-3" />
                    </button>
                  </motion.span>
                ))}
              </AnimatePresence>
            </div>
          ) : null}

          <AnimatePresence initial={false}>
            {tagError ? (
              <motion.p
                key="tag-error"
                role="alert"
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="px-1 text-xs text-destructive"
              >
                {tagError}
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-1">
            <label
              htmlFor="prompt-editor-content"
              className="text-xs font-medium text-foreground"
            >
              正文
            </label>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {content.length}
            </span>
          </div>
          <textarea
            id="prompt-editor-content"
            rows={7}
            value={content}
            onChange={(event) => {
              const nextContent = event.target.value;
              setContent(nextContent);
              checkDirty({ ...currentSnapshot, content: nextContent });
              if (contentError && nextContent.trim()) {
                setContentError(undefined);
              }
            }}
            aria-invalid={Boolean(contentError) || undefined}
            placeholder="正文"
            className={cn(
              "scrollbar-hide w-full resize-y rounded-3xl border bg-background px-4 py-3 font-mono text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors",
              contentError
                ? "border-destructive focus-visible:ring-2 focus-visible:ring-destructive/25"
                : "border-border focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-foreground/20",
            )}
          />
          <AnimatePresence initial={false}>
            {contentError ? (
              <motion.p
                key="content-error"
                role="alert"
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={{ duration: motionTokens.duration.fast }}
                className="px-1 text-xs text-destructive"
              >
                {contentError}
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>

        <AnimatePresence initial={false}>
          {formError ? (
            <motion.p
              key="form-error"
              role="alert"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: motionTokens.duration.fast }}
              className="rounded-2xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
            >
              {formError}
            </motion.p>
          ) : null}
        </AnimatePresence>
      </ScrollArea>

      <div className="mt-4 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <div className="flex flex-wrap items-center gap-2">
          {isEditing && prompt ? (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={deleteBusy || saveState === "loading"}
                onClick={() => void handleSoftDeleteClick()}
                className="border-destructive/30 text-destructive hover:bg-destructive/10"
              >
                <AppIcon icon={Trash} size={14} className="size-3.5" />
                删除
              </Button>

              {vaultUnlocked ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={saveState === "loading"}
                  onClick={handleMoveSpaceClick}
                >
                  <AppIcon
                    icon={prompt.space === "public" ? Shield : ArrowLeftRight}
                    size={14}
                    className="size-3.5"
                  />
                  {prompt.space === "public" ? "移入私密" : "移出普通"}
                </Button>
              ) : null}
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onRequestClose(isDirtyNow)}
            disabled={saveState === "loading"}
          >
            取消
          </Button>
          <StatefulButton
            type="submit"
            variant="primary"
            size="sm"
            state={saveState}
            loadingText="保存中"
            successText="已保存"
            errorText="重试"
          >
            {isEditing ? "保存" : "创建"}
          </StatefulButton>
        </div>
      </div>
    </form>
  );
}

export function PromptEditorModal({
  open,
  editorSessionKey,
  onOpenChange,
  prompt,
  space,
  defaultCategoryId,
  categories,
  customTags,
  vaultUnlocked,
  onCreate,
  onUpdate,
  onSoftDelete,
  onRequestMoveSpace,
  onCreateTag,
  onRenameTag,
  onDeleteTag,
}: PromptEditorModalProps) {
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [wasOpen, setWasOpen] = useState(open);
  const [frozenSession, setFrozenSession] = useState<{
    prompt: PromptItem | null;
    editorSessionKey: number;
  }>({ prompt, editorSessionKey });
  const renamingTagRef = useRef(false);

  const handleRenamingTagChange = useCallback((renaming: boolean) => {
    renamingTagRef.current = renaming;
  }, []);

  if (
    open &&
    (frozenSession.prompt !== prompt ||
      frozenSession.editorSessionKey !== editorSessionKey)
  ) {
    setFrozenSession({ prompt, editorSessionKey });
  }

  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setIsDirty(false);
      setConfirmDiscardOpen(false);
    }
  }

  const activePrompt = open ? prompt : frozenSession.prompt;
  const activeSessionKey = open
    ? editorSessionKey
    : frozenSession.editorSessionKey;

  useEffect(() => {
    if (!open) {
      renamingTagRef.current = false;
    }
  }, [open]);

  const handleRequestClose = (dirtyNow: boolean) => {
    if (dirtyNow) {
      setConfirmDiscardOpen(true);
      return;
    }
    setConfirmDiscardOpen(false);
    setIsDirty(false);
    onOpenChange(false);
  };

  const handleModalOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      handleRequestClose(isDirty);
      return;
    }
    onOpenChange(true);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={handleModalOpenChange}>
        <DialogContent
          title={activePrompt !== null ? "编辑提示词" : "新建提示词"}
          style={{ ["--dialog-max-width" as string]: "520px" }}
          onEscapeKeyDown={(event) => {
            if (renamingTagRef.current) {
              event.preventDefault();
            }
          }}
        >
          <PromptEditorBody
            key={`${activeSessionKey}-${activePrompt?.id ?? "new"}`}
            prompt={activePrompt}
            space={space}
            defaultCategoryId={defaultCategoryId}
            categories={categories}
            customTags={customTags}
            vaultUnlocked={vaultUnlocked}
            onDirtyChange={setIsDirty}
            onRenamingTagChange={handleRenamingTagChange}
            onRequestClose={handleRequestClose}
            onForceClose={() => {
              setConfirmDiscardOpen(false);
              setIsDirty(false);
              onOpenChange(false);
            }}
            onCreate={onCreate}
            onUpdate={onUpdate}
            onSoftDelete={onSoftDelete}
            onRequestMoveSpace={onRequestMoveSpace}
            onCreateTag={onCreateTag}
            onRenameTag={onRenameTag}
            onDeleteTag={onDeleteTag}
          />
        </DialogContent>
      </Dialog>

      <UnsavedChangesModal
        open={confirmDiscardOpen}
        onOpenChange={setConfirmDiscardOpen}
        onDiscard={() => {
          setConfirmDiscardOpen(false);
          setIsDirty(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}
