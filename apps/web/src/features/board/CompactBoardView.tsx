import { useEffect, useRef, useState } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import type { PromptItem, SpaceKind } from "@vocabulary-board/core";
import {
  Badge,
  Card,
  EmptyState,
  IconButton,
  Skeleton,
  Tooltip,
} from "@sakaniui/react";
import {
  IconArrowUpRight,
  IconCheck,
  IconFileText,
  IconLock,
  IconPin,
  IconPinFilled,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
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
          "flex h-11 shrink-0 items-center justify-between gap-inline-sm border-b border-border pl-inset-md",
          showWindowControls ? "wails-drag pr-0" : "pr-inset-md",
        )}
      >
        <div className="flex min-w-0 items-center gap-inline-sm">
          {activeSpace === "vault" ? (
            <IconLock size={14} className="shrink-0 text-success" />
          ) : null}
          <h1 className="font-display truncate text-sm font-medium tracking-tight text-foreground">
            {viewTitle}
          </h1>
        </div>

        <div className="flex h-full shrink-0 items-center">
          <div
            className={cn(
              "wails-no-drag flex items-center gap-inline-xs",
              showWindowControls && "pr-inset-xs",
            )}
          >
            <Tooltip
              title={pinned ? "取消置顶" : "置顶并锁定尺寸"}
              pointer="bottom-center"
            >
              <IconButton
                icon={pinned ? IconPinFilled : IconPin}
                variant="ghost"
                size="sm"
                aria-label={pinned ? "取消置顶" : "置顶窗口"}
                aria-pressed={pinned}
                onClick={onTogglePin}
                className={cn(pinned && "text-foreground")}
              />
            </Tooltip>

            <Tooltip title="退出看板" pointer="bottom-center">
              <IconButton
                icon={IconArrowUpRight}
                variant="ghost"
                size="sm"
                aria-label="退出看板模式"
                onClick={onExitBoard}
              />
            </Tooltip>
          </div>

          {showWindowControls ? (
            <WindowControls mode="board" onClose={onCloseWindow} />
          ) : null}
        </div>
      </header>

      <div
        role="region"
        aria-label="看板提示词列表"
        className="scrollbar-hide min-h-0 flex-1 overflow-y-auto p-inset-md"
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
              className="space-y-stack-sm"
            >
              {[0, 1, 2, 3].map((item) => (
                <Skeleton key={item} variant="rect" height={64} />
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
              className="flex h-full flex-col items-center justify-center px-inset-lg text-center"
            >
              <EmptyState
                type="no-data"
                title="暂无看板条目"
                icon={<IconFileText size={18} />}
                className="app-board-empty"
              />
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
                className="space-y-stack-sm"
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
                          interactive
                          className={cn(
                            "app-board-card",
                            isCopied && "border-border-strong",
                          )}
                        >
                          <button
                            type="button"
                            onClick={() => void handleCopyItem(prompt)}
                            className="block min-w-0 w-full text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            <span className="flex items-center justify-between gap-inline-sm">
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
                                    className="pointer-events-none relative z-10 inline-flex shrink-0"
                                  >
                                    <Badge
                                      variant="success"
                                      emphasis="solid"
                                      leftIcon={<IconCheck size={12} />}
                                    >
                                      已复制
                                    </Badge>
                                  </motion.span>
                                ) : null}
                              </AnimatePresence>
                            </span>

                            <span className="mt-stack-xs line-clamp-2 block break-words text-xs leading-relaxed text-muted-foreground">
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
      </div>
    </>
  );

  if (isPreviewMode) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-card p-inset-lg text-foreground">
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
