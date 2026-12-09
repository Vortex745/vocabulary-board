import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { CategoryItem, PromptItem } from "@vocabulary-board/core";
import {
  AppIcon,
  ArcSwitch,
  Button,
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
  CopyGlyph,
  motionTokens,
  type CopyFeedbackState,
} from "@vocabulary-board/ui";
import { Folder, RotateCcw, Trash } from "kubai-icons-react/line";

export interface PromptCardProps {
  prompt: PromptItem;
  categoryName: string;
  isTrashView: boolean;
  onEdit: (prompt: PromptItem) => void;
  onCopy: (prompt: PromptItem) => Promise<void>;
  onToggleBoard: (prompt: PromptItem) => Promise<void>;
  onRestore: (prompt: PromptItem) => Promise<void>;
  onRequestPermanentDelete: (prompt: PromptItem) => void;
}

export function PromptCard({
  prompt,
  categoryName,
  isTrashView,
  onEdit,
  onCopy,
  onToggleBoard,
  onRestore,
  onRequestPermanentDelete,
}: PromptCardProps) {
  const reduced = useReducedMotion() ?? false;
  const [copyState, setCopyState] = useState<CopyFeedbackState>("idle");
  const [copyPulse, setCopyPulse] = useState(0);
  const [copyBusy, setCopyBusy] = useState(false);
  const [boardBusy, setBoardBusy] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);

  const clickTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const scheduleCopyReset = (delay: number) => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setCopyState("idle");
    }, delay);
  };

  const triggerCopy = async () => {
    if (isTrashView || copyBusy) {
      return;
    }
    setCopyBusy(true);
    try {
      await onCopy(prompt);
      setCopyState("copied");
      setCopyPulse((count) => count + 1);
      scheduleCopyReset(1400);
    } catch {
      setCopyState("error");
      scheduleCopyReset(1600);
    } finally {
      setCopyBusy(false);
    }
  };

  const handleCardBodyClick = () => {
    if (isTrashView) {
      return;
    }
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      onEdit(prompt);
    }, 150);
  };

  const handleCardBodyDoubleClick = () => {
    if (isTrashView) {
      return;
    }
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    void triggerCopy();
  };

  const handleBoardToggle = async () => {
    if (boardBusy) return;
    setBoardBusy(true);
    try {
      await onToggleBoard(prompt);
    } finally {
      setBoardBusy(false);
    }
  };

  const handleRestoreClick = async () => {
    if (restoreBusy) return;
    setRestoreBusy(true);
    try {
      await onRestore(prompt);
    } finally {
      setRestoreBusy(false);
    }
  };

  const copyLabel =
    copyState === "copied"
      ? "已复制"
      : copyState === "error"
        ? "失败"
        : "复制";

  return (
    <Card
      variant="outlined"
      size="compact"
      interactive={!isTrashView}
      className="h-full w-full justify-between"
      onClick={handleCardBodyClick}
      onDoubleClick={handleCardBodyDoubleClick}
    >
      <CardHeader className="grid-rows-1 items-center">
        <CardTitle
          as="h3"
          className="min-w-0 font-display text-sm font-medium tracking-tight text-foreground"
        >
          {isTrashView ? (
            <span className="block truncate">{prompt.title}</span>
          ) : (
            <button
              type="button"
              onClick={(event) => {
                if (event.detail === 0) {
                  event.stopPropagation();
                  onEdit(prompt);
                }
              }}
              className="block max-w-full truncate rounded-full text-left outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
            >
              {prompt.title}
            </button>
          )}
        </CardTitle>

        {!isTrashView ? (
          <CardAction
            className="row-span-1 self-center"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Button
              variant="primary"
              size="sm"
              aria-label={`复制提示词 ${prompt.title}`}
              onClick={() => void triggerCopy()}
              className="gap-1.5"
            >
              <CopyGlyph
                state={copyState}
                pulse={copyPulse}
                size={14}
                reduced={reduced}
              />
              <span
                className="relative inline-grid place-items-center overflow-hidden"
                aria-hidden="true"
              >
                <span className="invisible col-start-1 row-start-1">已复制</span>
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={copyLabel}
                    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={
                      reduced
                        ? { opacity: 0, transition: { duration: 0.08 } }
                        : {
                            opacity: 0,
                            y: -4,
                            transition: {
                              duration: motionTokens.duration.instant,
                              ease: [...motionTokens.ease.standard],
                            },
                          }
                    }
                    transition={
                      reduced
                        ? { duration: 0.08 }
                        : {
                            duration: motionTokens.duration.standard,
                            ease: [...motionTokens.ease.enter],
                          }
                    }
                    className="col-start-1 row-start-1"
                  >
                    {copyLabel}
                  </motion.span>
                </AnimatePresence>
              </span>
            </Button>
          </CardAction>
        ) : null}
      </CardHeader>

      <CardContent className="flex-1">
        <p className="line-clamp-3 break-words text-xs leading-relaxed text-muted-foreground">
          {prompt.content}
        </p>
      </CardContent>

      <CardFooter className="flex-col items-stretch gap-2.5 border-t border-border pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-foreground">
              <AppIcon
                icon={Folder}
                size={12}
                className="size-3 text-muted-foreground"
              />
              <span className="max-w-[8rem] truncate">{categoryName}</span>
            </span>

            {prompt.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground"
              >
                #{tag}
              </span>
            ))}
            {prompt.tags.length > 3 ? (
              <span className="text-[11px] tabular-nums text-muted-foreground">
                +{prompt.tags.length - 3}
              </span>
            ) : null}
          </div>

          <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
            {prompt.copyCount} 次
          </span>
        </div>

        {!isTrashView ? (
          <div
            className="flex items-center justify-between gap-2 pt-0.5"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span className="text-[11px] font-medium text-muted-foreground">
              看板
            </span>
            <ArcSwitch
              checked={prompt.inBoard}
              disabled={boardBusy}
              onCheckedChange={() => void handleBoardToggle()}
              aria-label={`加入看板 ${prompt.title}`}
            />
          </div>
        ) : null}

        {isTrashView ? (
          <div
            className="flex items-center justify-end gap-2 pt-0.5"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Button
              variant="secondary"
              size="sm"
              disabled={restoreBusy}
              onClick={() => void handleRestoreClick()}
            >
              <AppIcon icon={RotateCcw} size={14} className="size-3.5" />
              还原
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onRequestPermanentDelete(prompt)}
              className="border-destructive/30 text-destructive hover:bg-destructive/10"
            >
              <AppIcon icon={Trash} size={14} className="size-3.5" />
              删除
            </Button>
          </div>
        ) : null}
      </CardFooter>
    </Card>
  );
}

export function resolveCategoryLabel(
  categoryId: string | null,
  categories: readonly CategoryItem[],
): string {
  if (!categoryId) {
    return "未分类";
  }
  const found = categories.find((item) => item.id === categoryId);
  return found ? found.name : "未分类";
}
