import { useId } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import type { PromptSortBy, SpaceKind } from "@vocabulary-board/core";
import { Button, SegmentedControl } from "@sakaniui/react";
import {
  IconFingerprint,
  IconLock,
  IconPlus,
  IconShieldCheck,
  IconTrash,
  IconX,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
import type { TagCountItem } from "../shared/board-helpers";

interface WorkspaceToolbarProps {
  activeSpace: SpaceKind;
  viewTitle: string;
  promptCount: number;
  isTrashView: boolean;
  sortBy: PromptSortBy;
  onSortChange: (sort: PromptSortBy) => void;
  spaceTags: readonly TagCountItem[];
  activeTag: string;
  onSelectTag: (tag: string) => void;
  query: string;
  onClearFilters: () => void;
  onCreatePrompt: () => void;
  onRequestEmptyTrash: () => void;
  onOpenChangePassword: () => void;
  onLockVault: () => Promise<void>;
  onSwitchToPublic: () => void;
}

export function WorkspaceToolbar({
  activeSpace,
  viewTitle,
  promptCount,
  isTrashView,
  sortBy,
  onSortChange,
  spaceTags,
  activeTag,
  onSelectTag,
  query,
  onClearFilters,
  onCreatePrompt,
  onRequestEmptyTrash,
  onOpenChangePassword,
  onLockVault,
  onSwitchToPublic,
}: WorkspaceToolbarProps) {
  const tagGroupId = useId();
  const reduced = useReducedMotion() ?? false;
  const hasFilter = Boolean(activeTag || query.trim());
  const tagPillTransition = reduced
    ? { duration: 0 }
    : motionTokens.spring.morph;

  return (
    <div className="space-y-stack-lg">
      <AnimatePresence initial={false}>
        {activeSpace === "vault" ? (
          <motion.div
            key="vault-banner"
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
            <section
              aria-label="私密空间操作"
              className="flex flex-wrap items-center justify-between gap-inline-sm rounded-xl border border-border bg-card px-inset-lg py-inset-sm"
            >
              <span className="inline-flex items-center gap-inline-sm text-xs font-medium text-foreground">
                <IconShieldCheck size={14} className="text-success" />
                私密空间
              </span>

              <div className="flex flex-wrap items-center gap-inline-sm">
                <Button variant="ghost" size="sm" onClick={onSwitchToPublic}>
                  返回
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<IconFingerprint size={14} />}
                  onClick={onOpenChangePassword}
                >
                  改密
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<IconLock size={14} />}
                  onClick={() => void onLockVault()}
                >
                  锁定
                </Button>
              </div>
            </section>
          </motion.div>
        ) : null}
      </AnimatePresence>

      <div className="flex flex-col gap-stack-md sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-inline-sm">
          <h2 className="font-display relative inline-grid overflow-hidden text-xl font-medium tracking-tight text-foreground">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={viewTitle}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : {
                        opacity: 0,
                        y: -6,
                        transition: {
                          duration: motionTokens.duration.exit,
                          ease: [...motionTokens.ease.standard],
                        },
                      }
                }
                transition={{
                  duration: motionTokens.duration.standard,
                  ease: [...motionTokens.ease.enter],
                }}
                className="col-start-1 row-start-1"
              >
                {viewTitle}
              </motion.span>
            </AnimatePresence>
          </h2>

          <span className="relative inline-grid h-6 min-w-6 place-items-center overflow-hidden rounded-full bg-card px-inset-sm text-xs font-medium tabular-nums text-muted-foreground">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={promptCount}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={
                  reduced
                    ? { opacity: 0, transition: { duration: 0.08 } }
                    : {
                        opacity: 0,
                        y: -6,
                        transition: {
                          duration: motionTokens.duration.instant,
                          ease: [...motionTokens.ease.standard],
                        },
                      }
                }
                transition={
                  reduced ? { duration: 0.08 } : motionTokens.spring.snappy
                }
                className="col-start-1 row-start-1"
              >
                {promptCount}
              </motion.span>
            </AnimatePresence>
          </span>

          <AnimatePresence initial={false}>
            {hasFilter ? (
              <motion.span
                key="reset-filters"
                initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                transition={
                  reduced ? { duration: 0.1 } : motionTokens.spring.snappy
                }
                className="inline-flex"
              >
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<IconX size={14} />}
                  onClick={onClearFilters}
                >
                  重置
                </Button>
              </motion.span>
            ) : null}
          </AnimatePresence>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-inline-sm sm:justify-end">
          <div role="group" aria-label="排序">
            <SegmentedControl
              value={sortBy}
              onChange={(nextValue) =>
                onSortChange(nextValue as PromptSortBy)
              }
              options={[
                { value: "updatedAt", label: "最近" },
                { value: "copyCount", label: "常用" },
                { value: "createdAt", label: "创建" },
              ]}
            />
          </div>

          {isTrashView ? (
            <Button
              variant="outline"
              size="sm"
              disabled={promptCount === 0}
              onClick={onRequestEmptyTrash}
              leftIcon={<IconTrash size={14} />}
              className="app-btn-danger-outline"
            >
              清空
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<IconPlus size={14} />}
              onClick={onCreatePrompt}
            >
              新建
            </Button>
          )}
        </div>
      </div>

      <AnimatePresence initial={false}>
        {!isTrashView && spaceTags.length > 0 ? (
          <motion.div
            key="tag-filter-bar"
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
            <LayoutGroup id={tagGroupId}>
              <div
                role="group"
                aria-label="标签筛选"
                className="flex flex-wrap items-center gap-inline-sm py-inset-xs"
              >
                <button
                  type="button"
                  aria-pressed={activeTag === ""}
                  onClick={() => onSelectTag("")}
                  className={cn(
                    "press relative isolate inline-flex h-8 items-center rounded-full border px-inset-md text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent",
                    activeTag === ""
                      ? "border-transparent text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-card hover:text-foreground",
                  )}
                >
                  {activeTag === "" ? (
                    <motion.span
                      layoutId="workspace-tag-active"
                      transition={tagPillTransition}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-primary"
                    />
                  ) : null}
                  <span>全部</span>
                </button>
                {spaceTags.map((item) => {
                  const active = activeTag === item.tag;
                  return (
                    <button
                      key={item.tag}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelectTag(active ? "" : item.tag)}
                      className={cn(
                        "press relative isolate inline-flex h-8 items-center gap-inline-sm rounded-full border px-inset-md text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent",
                        active
                          ? "border-transparent text-primary-foreground"
                          : "border-border bg-background text-muted-foreground hover:bg-card hover:text-foreground",
                      )}
                    >
                      {active ? (
                        <motion.span
                          layoutId="workspace-tag-active"
                          transition={tagPillTransition}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 -z-10 rounded-full bg-primary"
                        />
                      ) : null}
                      <span>#{item.tag}</span>
                      <span
                        className={cn(
                          "tabular-nums text-[11px]",
                          active
                            ? "text-primary-foreground"
                            : "text-muted-foreground",
                        )}
                      >
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
