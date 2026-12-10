import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import type { PromptItem, SpaceKind } from "@vocabulary-board/core";
import {
  AppIcon,
  Button,
  CARD_TARGET_CLASS,
  Card,
  cn,
  motionTokens,
  ScrollArea,
  Tooltip,
} from "@vocabulary-board/ui";
import {
  Check,
  FileText,
  Lock,
  Pin,
  SquareArrowUpRight,
} from "kubai-icons-react/line";
import { WindowControls } from "../workspace/WindowControls";

const MAX_ANIMATED_BOARD_LAYOUT_ITEMS = 48;

export interface CompactBoardViewProps {
  activeSpace: SpaceKind;
  viewTitle: string;
  prompts: readonly PromptItem[];
  loading: boolean;
  pinned: boolean;
  isPreviewMode: boolean;
  showWindowControls: boolean;
  animateEntrance?: boolean;
  onTogglePin: () => void;
  onExitBoard: () => void;
  onCloseWindow: () => void;
  onCopy: (prompt: PromptItem) => Promise<void>;
}

export function CompactBoardView({
  activeSpace,
  viewTitle,
  prompts,
  loading,
  pinned,
  isPreviewMode,
  showWindowControls,
  animateEntrance = false,
  onTogglePin,
  onExitBoard,
  onCloseWindow,
  onCopy,
}: CompactBoardViewProps) {
  const reduced = useReducedMotion() ?? false;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyItem = async (prompt: PromptItem) => {
    try {
      await onCopy(prompt);
      setCopiedId(prompt.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId((prev) => (prev === prompt.id ? null : prev));
        copyTimerRef.current = null;
      }, 1200);
    } catch {
      return;
    }
  };

  const enableListLayout =
    !reduced && prompts.length <= MAX_ANIMATED_BOARD_LAYOUT_ITEMS;

  const boardBody = (
    <>
      <header
        className={cn(
          "flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border pl-3",
          showWindowControls ? "wails-drag pr-0" : "pr-3",
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {activeSpace === "vault" ? (
            <AppIcon
              icon={Lock}
              size={14}
              className="size-3.5 shrink-0 text-(--color-success)"
            />
          ) : null}
          <h1 className="font-display truncate text-sm font-medium tracking-tight text-foreground">
            {viewTitle}
          </h1>
        </div>

        <div className="flex h-full shrink-0 items-center">
          <div
            className={cn(
              "wails-no-drag flex items-center gap-1",
              showWindowControls && "pr-1",
            )}
          >
            <Tooltip content={pinned ? "取消置顶" : "置顶并锁定尺寸"} side="bottom">
              <Button
                variant="ghost"
                size="icon"
                aria-label={pinned ? "取消置顶" : "置顶窗口"}
                aria-pressed={pinned}
                onClick={onTogglePin}
                className={cn(pinned && "text-foreground")}
              >
                <motion.span
                  key={pinned ? "pinned" : "unpinned"}
                  initial={
                    reduced
                      ? false
                      : { scale: 0.84, rotate: pinned ? -14 : 14 }
                  }
                  animate={{ scale: 1, rotate: 0 }}
                  transition={motionTokens.spring.snappy}
                  className="inline-flex items-center justify-center"
                >
                  <AppIcon icon={Pin} filled={pinned} size={16} className="size-4" />
                </motion.span>
              </Button>
            </Tooltip>

            <Tooltip content="退出看板" side="bottom">
              <Button
                variant="ghost"
                size="icon"
                aria-label="退出看板模式"
                onClick={onExitBoard}
              >
                <AppIcon
                  icon={SquareArrowUpRight}
                  size={16}
                  className="size-4"
                />
              </Button>
            </Tooltip>
          </div>

          {showWindowControls ? (
            <WindowControls mode="board" onClose={onCloseWindow} />
          ) : null}
        </div>
      </header>

      <ScrollArea
        className="min-h-0 flex-1"
        viewportClassName="p-2.5"
        label="看板提示词列表"
      >
        <AnimatePresence mode="wait" initial={false}>
          {loading ? (
            <motion.div
              key="board-loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{
                duration: motionTokens.duration.exit,
                ease: [...motionTokens.ease.standard],
              }}
              aria-busy="true"
              aria-label="加载中"
              className="space-y-2"
            >
              {[0, 1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="h-16 animate-pulse rounded-2xl border border-border bg-card"
                />
              ))}
            </motion.div>
          ) : prompts.length === 0 ? (
            <motion.div
              key="board-empty"
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{
                duration: motionTokens.duration.standard,
                ease: [...motionTokens.ease.enter],
              }}
              className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center"
            >
              <span className="inline-flex size-10 items-center justify-center rounded-full bg-card text-muted-foreground">
                <AppIcon icon={FileText} size={18} className="size-4" />
              </span>
              <p className="text-xs font-medium text-muted-foreground">
                暂无看板条目
              </p>
            </motion.div>
          ) : (
            <LayoutGroup id="compact-board-list">
              <motion.div
                key="board-list"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{
                  duration: motionTokens.duration.fast,
                  ease: [...motionTokens.ease.standard],
                }}
                role="list"
                aria-label="看板提示词列表"
                className="space-y-2"
              >
                <AnimatePresence mode="popLayout" initial={animateEntrance}>
                  {prompts.map((prompt, index) => {
                    const isCopied = copiedId === prompt.id;
                    const staggerDelay = reduced
                      ? 0
                      : Math.min(index * 0.018, 0.09);
                    return (
                      <motion.div
                        key={prompt.id}
                        role="listitem"
                        layout={enableListLayout ? "position" : false}
                        initial={
                          reduced
                            ? { opacity: 0 }
                            : { opacity: 0, y: 5, scale: 0.988 }
                        }
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={
                          reduced
                            ? { opacity: 0, transition: { duration: 0.1 } }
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
                            duration: reduced ? 0.1 : 0.17,
                            ease: [...motionTokens.ease.standard],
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
                      >
                        <Card
                          variant="outlined"
                          interactive
                          className={cn(
                            "gap-1 px-3 py-2.5 hover:bg-card",
                            isCopied && "border-border-strong bg-card/60",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => void handleCopyItem(prompt)}
                            className={cn(
                              CARD_TARGET_CLASS,
                              "block min-w-0 text-left outline-none",
                            )}
                          >
                            <span className="flex items-center justify-between gap-2">
                              <span className="block min-w-0 truncate text-sm font-medium text-foreground">
                                {prompt.title}
                              </span>

                              <AnimatePresence initial={false}>
                                {isCopied ? (
                                  <motion.span
                                    key="copied-badge"
                                    initial={
                                      reduced
                                        ? { opacity: 0 }
                                        : { opacity: 0, scale: 0.88 }
                                    }
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={
                                      reduced
                                        ? { opacity: 0 }
                                        : { opacity: 0, scale: 0.88 }
                                    }
                                    transition={
                                      reduced
                                        ? { duration: 0.1 }
                                        : motionTokens.spring.snappy
                                    }
                                    className="pointer-events-none relative z-10 inline-flex shrink-0 items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-medium text-primary-foreground"
                                  >
                                    <AppIcon
                                      icon={Check}
                                      size={12}
                                      className="size-3"
                                    />
                                    已复制
                                  </motion.span>
                                ) : null}
                              </AnimatePresence>
                            </span>

                            <span className="mt-1 line-clamp-2 block break-words text-xs leading-relaxed text-muted-foreground">
                              {prompt.content}
                            </span>
                          </button>
                        </Card>
                      </motion.div>
                    );
                  })}
                </AnimatePresence>
              </motion.div>
            </LayoutGroup>
          )}
        </AnimatePresence>
      </ScrollArea>
    </>
  );

  if (isPreviewMode) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-card p-4 text-foreground">
        <div
          style={{ resize: pinned ? "none" : "both" }}
          className="flex h-[513px] w-[315px] min-h-[360px] min-w-[260px] max-h-[calc(100vh-2rem)] max-w-full flex-col overflow-hidden rounded-2xl border border-border-strong bg-background shadow-[0_8px_24px_-8px_rgb(0_0_0/0.16)]"
        >
          {boardBody}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background text-foreground">
      {boardBody}
    </div>
  );
}
