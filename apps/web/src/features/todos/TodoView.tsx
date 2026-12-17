import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  useReducedMotion,
} from "motion/react";
import type { TodoItem, TodoScope } from "@vocabulary-board/core";
import {
  Button,
  Checkbox,
  EmptyState,
  IconButton,
  Input,
  SegmentedControl,
  Skeleton,
} from "@sakaniui/react";
import {
  IconAlertTriangle,
  IconArrowDown,
  IconArrowUp,
  IconChecklist,
  IconPencil,
  IconPlus,
  IconTrash,
} from "@sakaniui/react/icons";
import { cn } from "../../lib/cn";
import { motionTokens } from "../../lib/motion-tokens";
import {
  classifyTodoDueDate,
  describeTodoDueDate,
  formatCompactTodoDate,
  getCurrentLocalDate,
  isOptimisticTodoId,
  MAX_TODO_TITLE_LENGTH,
  sortTodos,
  swapTodoOrder,
} from "../../lib/todo-helpers";
import { TodoDatePicker } from "./TodoDatePicker";

const MAX_ANIMATED_TODO_LAYOUT_ITEMS = 48;

const SCOPE_LABEL: Record<TodoScope, string> = {
  short: "短期待办",
  long: "长期待办",
};

type TodoFocusIntent =
  | { kind: "checkbox"; id: string }
  | { kind: "move"; id: string; direction: "up" | "down" }
  | { kind: "after-delete"; scope: TodoScope; index: number }
  | { kind: "after-clear"; scope: TodoScope }
  | { kind: "clear-button"; scope: TodoScope };

interface TodoGroup {
  scope: TodoScope;
  all: TodoItem[];
  pending: TodoItem[];
  completed: TodoItem[];
  pendingIndexById: Map<string, number>;
}

function groupTodos(todos: readonly TodoItem[], scope: TodoScope): TodoGroup {
  const all = todos.filter((item) => item.scope === scope);
  const pending = all.filter((item) => !item.completed);
  const completed = all.filter((item) => item.completed);
  const pendingIndexById = new Map<string, number>();
  pending.forEach((item, index) => pendingIndexById.set(item.id, index));
  return { scope, all, pending, completed, pendingIndexById };
}

export interface TodoViewProps {
  todos: readonly TodoItem[];
  loading: boolean;
  busyIds: ReadonlySet<string>;
  onCreate: (
    title: string,
    scope: TodoScope,
    dueDate: string | null,
  ) => Promise<boolean>;
  onToggle: (todo: TodoItem, completed: boolean) => Promise<boolean>;
  onMove: (scope: TodoScope, orderedIds: string[]) => Promise<boolean>;
  onDelete: (todo: TodoItem) => Promise<boolean>;
  onClearCompleted: (scope: TodoScope) => Promise<boolean>;
  onEdit: (todo: TodoItem, trigger?: HTMLElement | null) => void;
}

export function TodoView({
  todos,
  loading,
  busyIds,
  onCreate,
  onToggle,
  onMove,
  onDelete,
  onClearCompleted,
  onEdit,
}: TodoViewProps) {
  const reduced = useReducedMotion() ?? false;
  const sortedTodos = useMemo(() => sortTodos(todos), [todos]);
  const [todayDate] = useState(() => getCurrentLocalDate());

  const inputRef = useRef<HTMLInputElement>(null);
  const clearButtonRefs = useRef(new Map<TodoScope, HTMLButtonElement>());
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const checkboxRefs = useRef(new Map<string, HTMLInputElement>());
  const focusSeqRef = useRef(0);
  const handledFocusSeqRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<{
    intent: TodoFocusIntent;
    seq: number;
  } | null>(null);

  const [draft, setDraft] = useState("");
  const [createScope, setCreateScope] = useState<TodoScope>("short");
  const [createDueDate, setCreateDueDate] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const clearingRef = useRef(false);
  const [clearingScope, setClearingScope] = useState<TodoScope | null>(null);

  useEffect(() => {
    inputRef.current?.focus({ preventScroll: true });
  }, []);

  const requestFocus = useCallback((intent: TodoFocusIntent) => {
    focusSeqRef.current += 1;
    setFocusRequest({ intent, seq: focusSeqRef.current });
  }, []);

  useEffect(() => {
    if (!focusRequest || focusRequest.seq === handledFocusSeqRef.current) {
      return;
    }
    handledFocusSeqRef.current = focusRequest.seq;
    const intent = focusRequest.intent;

    const focus = (element: HTMLElement | null | undefined) => {
      element?.focus({ preventScroll: true });
    };

    if (intent.kind === "checkbox") {
      focus(checkboxRefs.current.get(intent.id));
      return;
    }
    if (intent.kind === "clear-button") {
      focus(clearButtonRefs.current.get(intent.scope));
      return;
    }
    if (intent.kind === "move") {
      const row = rowRefs.current.get(intent.id);
      if (!row) {
        return;
      }
      const action = intent.direction === "up" ? "move-up" : "move-down";
      const alternate = intent.direction === "up" ? "move-down" : "move-up";
      const primary = row.querySelector<HTMLButtonElement>(
        `[data-todo-action="${action}"]`,
      );
      if (primary && !primary.disabled) {
        focus(primary);
        return;
      }
      const fallback = row.querySelector<HTMLButtonElement>(
        `[data-todo-action="${alternate}"]`,
      );
      if (fallback && !fallback.disabled) {
        focus(fallback);
        return;
      }
      const edit = row.querySelector<HTMLButtonElement>(
        '[data-todo-action="edit"]',
      );
      if (edit) {
        focus(edit);
        return;
      }
      focus(checkboxRefs.current.get(intent.id));
      return;
    }
    if (intent.kind === "after-delete") {
      if (sortedTodos.length === 0) {
        focus(inputRef.current);
        return;
      }
      const group = groupTodos(sortedTodos, intent.scope);
      const target =
        group.all[Math.min(intent.index, group.all.length - 1)] ??
        group.all[group.all.length - 1];
      if (target) {
        focus(checkboxRefs.current.get(target.id));
      } else {
        focus(inputRef.current);
      }
      return;
    }
    if (intent.kind === "after-clear") {
      const group = groupTodos(sortedTodos, intent.scope);
      const target = group.pending[0];
      if (target) {
        focus(checkboxRefs.current.get(target.id));
      } else {
        focus(inputRef.current);
      }
    }
  }, [sortedTodos, focusRequest]);

  const handleCreateSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (creatingRef.current) {
      return;
    }
    const raw = draft;
    const trimmed = raw.trim();
    if (!trimmed) {
      return;
    }
    const dueDate = createScope === "short" ? createDueDate : null;
    creatingRef.current = true;
    setCreating(true);
    setDraft("");
    try {
      const ok = await onCreate(trimmed, createScope, dueDate);
      if (ok) {
        setCreateDueDate(null);
      } else {
        setDraft((prev) => (prev === "" ? trimmed : prev));
      }
    } catch {
      setDraft((prev) => (prev === "" ? trimmed : prev));
    } finally {
      creatingRef.current = false;
      setCreating(false);
      inputRef.current?.focus({ preventScroll: true });
    }
  };

  const handleToggle = async (todo: TodoItem, nextCompleted: boolean) => {
    if (isOptimisticTodoId(todo.id)) {
      return;
    }
    requestFocus({ kind: "checkbox", id: todo.id });
    const ok = await onToggle(todo, nextCompleted);
    if (!ok) {
      requestFocus({ kind: "checkbox", id: todo.id });
    }
  };

  const handleMove = async (todo: TodoItem, direction: "up" | "down") => {
    if (isOptimisticTodoId(todo.id)) {
      return;
    }
    if (busyIds.has(todo.id)) {
      return;
    }
    const group = groupTodos(sortedTodos, todo.scope);
    const index = group.pendingIndexById.get(todo.id);
    if (index === undefined) {
      return;
    }
    const orderedIds = group.pending.map((item) => item.id);
    const nextIds = swapTodoOrder(orderedIds, index, direction);
    if (nextIds.every((id, idx) => id === orderedIds[idx])) {
      return;
    }
    requestFocus({ kind: "move", id: todo.id, direction });
    const ok = await onMove(todo.scope, nextIds);
    if (!ok) {
      requestFocus({ kind: "move", id: todo.id, direction });
    }
  };

  const handleDelete = async (todo: TodoItem) => {
    if (isOptimisticTodoId(todo.id)) {
      return;
    }
    if (busyIds.has(todo.id)) {
      return;
    }
    const group = groupTodos(sortedTodos, todo.scope);
    const index = group.all.findIndex((item) => item.id === todo.id);
    requestFocus({
      kind: "after-delete",
      scope: todo.scope,
      index: index < 0 ? 0 : index,
    });
    const ok = await onDelete(todo);
    if (!ok) {
      requestFocus({ kind: "checkbox", id: todo.id });
    }
  };

  const handleClearCompleted = async (scope: TodoScope) => {
    const group = groupTodos(sortedTodos, scope);
    if (clearingRef.current || group.completed.length === 0) {
      return;
    }
    clearingRef.current = true;
    setClearingScope(scope);
    requestFocus({ kind: "after-clear", scope });
    try {
      const ok = await onClearCompleted(scope);
      if (!ok) {
        requestFocus({ kind: "clear-button", scope });
      }
    } finally {
      clearingRef.current = false;
      setClearingScope(null);
    }
  };

  const enableLayout =
    !reduced && sortedTodos.length <= MAX_ANIMATED_TODO_LAYOUT_ITEMS;

  const renderTodoRow = (todo: TodoItem, group: TodoGroup) => {
    const optimistic = isOptimisticTodoId(todo.id);
    const pendingIndex = group.pendingIndexById.get(todo.id);
    const isFirstPending = pendingIndex === 0;
    const isLastPending = pendingIndex === group.pending.length - 1;
    const busy = optimistic || busyIds.has(todo.id);
    const hasDue = todo.scope === "short" && Boolean(todo.dueDate);
    const dueState =
      hasDue && todo.dueDate && !todo.completed
        ? classifyTodoDueDate(todo.dueDate, todayDate)
        : null;
    const dueDescription =
      hasDue && todo.dueDate
        ? describeTodoDueDate(todo.dueDate, todayDate)
        : "";
    const dueTextColor =
      todo.completed || !dueState
        ? "text-muted-foreground/70"
        : dueState === "overdue"
          ? "font-medium text-destructive"
          : dueState === "today"
            ? "font-medium text-primary"
            : "text-muted-foreground";

    return (
      <motion.div
        key={todo.id}
        ref={(element) => {
          if (element) {
            rowRefs.current.set(todo.id, element);
          } else {
            rowRefs.current.delete(todo.id);
          }
        }}
        role="listitem"
        layout={enableLayout ? "position" : false}
        transition={reduced ? { duration: 0 } : motionTokens.spring.smooth}
        onClick={(event) => {
          if (optimistic) {
            return;
          }
          const target = event.target;
          if (
            target instanceof Element &&
            target.closest("input, button, a, label")
          ) {
            return;
          }
          const trigger =
            rowRefs.current
              .get(todo.id)
              ?.querySelector<HTMLElement>('[data-todo-action="edit"]') ?? null;
          onEdit(todo, trigger);
        }}
        className={cn(
          "group flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs rounded-2xl border border-border bg-background px-inset-md py-inset-md sm:flex-nowrap sm:gap-x-inline-md sm:px-inset-lg",
          !optimistic && "cursor-pointer",
          !todo.completed && "hover:bg-card/60",
          reduced ? "" : "transition-colors duration-200",
        )}
      >
        <div className="order-1 flex min-w-0 flex-1 items-center gap-inline-sm sm:gap-inline-md">
          <Checkbox
            ref={(element) => {
              if (element) {
                checkboxRefs.current.set(todo.id, element);
              } else {
                checkboxRefs.current.delete(todo.id);
              }
            }}
            checked={todo.completed}
            disabled={optimistic}
            onChange={(event) => void handleToggle(todo, event.target.checked)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void handleToggle(todo, !todo.completed);
              }
            }}
            aria-label={
              todo.completed
                ? `取消完成 ${todo.title}`
                : `标记完成 ${todo.title}`
            }
          />

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-inline-sm">
              <p
                className={cn(
                  "min-w-0 truncate text-sm font-medium",
                  todo.completed
                    ? "text-muted-foreground line-through decoration-muted-foreground/60"
                    : "text-foreground",
                )}
              >
                {todo.title}
              </p>
            </div>
            {todo.note ? (
              <p
                className={cn(
                  "mt-stack-xs truncate text-xs",
                  todo.completed
                    ? "text-muted-foreground/70"
                    : "text-muted-foreground",
                )}
              >
                {todo.note}
              </p>
            ) : null}
          </div>
        </div>

        {hasDue && todo.dueDate ? (
          <span
            title={dueDescription}
            className={cn(
              "order-2 inline-flex shrink-0 items-center gap-inline-xs text-xs tabular-nums sm:order-3",
              dueTextColor,
            )}
          >
            {dueState === "overdue" ? (
              <IconAlertTriangle size={13} aria-hidden="true" />
            ) : dueState === "today" ? (
              <span
                className="size-1.5 rounded-full bg-primary"
                aria-hidden="true"
              />
            ) : null}
            <span aria-hidden="true">
              {formatCompactTodoDate(todo.dueDate, todayDate)}
            </span>
            <span className="sr-only">{dueDescription}</span>
          </span>
        ) : null}

        <div
          className={cn(
            "order-3 flex w-full shrink-0 items-center justify-end gap-inline-xs transition-opacity duration-150 motion-reduce:transition-none sm:order-2 sm:w-auto sm:justify-start",
            "sm:[@media(hover:hover)]:pointer-events-none sm:[@media(hover:hover)]:opacity-0",
            "sm:[@media(hover:hover)]:group-hover:pointer-events-auto sm:[@media(hover:hover)]:group-hover:opacity-100",
            "sm:[@media(hover:hover)]:group-focus-within:pointer-events-auto sm:[@media(hover:hover)]:group-focus-within:opacity-100",
          )}
        >
          {!todo.completed ? (
            <>
              <IconButton
                icon={IconArrowUp}
                variant="ghost"
                size="sm"
                data-todo-action="move-up"
                aria-label={`上移待办 ${todo.title}`}
                disabled={busy || isFirstPending}
                onClick={() => void handleMove(todo, "up")}
              />
              <IconButton
                icon={IconArrowDown}
                variant="ghost"
                size="sm"
                data-todo-action="move-down"
                aria-label={`下移待办 ${todo.title}`}
                disabled={busy || isLastPending}
                onClick={() => void handleMove(todo, "down")}
              />
            </>
          ) : null}
          <IconButton
            icon={IconPencil}
            variant="ghost"
            size="sm"
            data-todo-action="edit"
            aria-label={`编辑待办 ${todo.title}`}
            disabled={busy}
            onClick={(event) => onEdit(todo, event.currentTarget)}
          />
          <IconButton
            icon={IconTrash}
            variant="ghost"
            size="sm"
            data-todo-action="delete"
            aria-label={`删除待办 ${todo.title}`}
            disabled={busy}
            onClick={() => void handleDelete(todo)}
            className="app-icon-danger"
          />
        </div>
      </motion.div>
    );
  };

  const renderGroup = (group: TodoGroup) => {
    const label = SCOPE_LABEL[group.scope];
    return (
      <section
        key={group.scope}
        aria-label={label}
        className="min-w-0 space-y-stack-md"
      >
        <h3 className="font-display text-base font-medium tracking-tight text-foreground">
          {label}
        </h3>
        {group.all.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-inset-lg py-inset-lg text-sm text-muted-foreground">
            {group.scope === "short"
              ? "暂无短期待办，可在上方添加并设置日期。"
              : "暂无长期待办，可在上方切换到长期后添加。"}
          </p>
        ) : (
          <motion.div
            role="list"
            aria-label={`${label}列表`}
            className="space-y-stack-sm"
          >
            {group.pending.map((todo) => renderTodoRow(todo, group))}
            <AnimatePresence initial={false}>
              {group.completed.length > 0 ? (
                <motion.div
                  key={`completed-header-${group.scope}`}
                  role="presentation"
                  layout={enableLayout ? "position" : false}
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduced ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{
                    duration: reduced
                      ? motionTokens.duration.instant
                      : motionTokens.duration.standard,
                    ease: [...motionTokens.ease.enter],
                  }}
                  className="flex items-center justify-between gap-inline-sm px-inset-xs pb-inset-xs pt-inset-sm"
                >
                  <h4 className="text-xs font-medium text-muted-foreground">
                    已完成
                  </h4>
                  <Button
                    ref={(element) => {
                      if (element) {
                        clearButtonRefs.current.set(group.scope, element);
                      } else {
                        clearButtonRefs.current.delete(group.scope);
                      }
                    }}
                    variant="ghost"
                    size="sm"
                    aria-label={`清除${label}中的已完成`}
                    disabled={clearingScope === group.scope}
                    onClick={() => void handleClearCompleted(group.scope)}
                  >
                    清除已完成
                  </Button>
                </motion.div>
              ) : null}
            </AnimatePresence>
            {group.completed.map((todo) => renderTodoRow(todo, group))}
          </motion.div>
        )}
      </section>
    );
  };

  const shortGroup = groupTodos(sortedTodos, "short");
  const longGroup = groupTodos(sortedTodos, "long");

  return (
    <div className="mx-auto w-full max-w-3xl space-y-section">
      <div className="space-y-stack-lg">
        <h2 className="font-display text-xl font-medium tracking-tight text-foreground">
          待办
        </h2>
        <form
          onSubmit={(event) => void handleCreateSubmit(event)}
          className="space-y-stack-sm"
        >
          <div className="flex items-center gap-inline-sm">
            <div className="min-w-0 flex-1">
              <Input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={
                  createScope === "short"
                    ? "添加短期待办，回车保存"
                    : "添加长期待办，回车保存"
                }
                aria-label="添加待办标题"
                autoComplete="off"
                maxLength={MAX_TODO_TITLE_LENGTH}
              />
            </div>
            <IconButton
              type="submit"
              icon={IconPlus}
              variant="primary"
              size="md"
              aria-label="添加待办"
              disabled={!draft.trim() || creating}
              className="shrink-0"
            />
          </div>
          <div className="flex flex-wrap items-center gap-inline-sm">
            <div role="group" aria-label="新待办分组">
              <SegmentedControl
                options={[
                  { value: "short", label: "短期" },
                  { value: "long", label: "长期" },
                ]}
                value={createScope}
                onChange={(next) => {
                  setCreateScope(next as TodoScope);
                  if (next === "long") {
                    setCreateDueDate(null);
                  }
                }}
              />
            </div>
            {createScope === "short" ? (
              <TodoDatePicker
                value={createDueDate}
                onChange={setCreateDueDate}
                disabled={creating}
              />
            ) : null}
          </div>
        </form>
      </div>

      {loading ? (
        <div
          aria-busy="true"
          aria-label="正在加载待办"
          className="space-y-stack-sm"
        >
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} variant="rect" height={46} />
          ))}
        </div>
      ) : sortedTodos.length === 0 ? (
        <EmptyState
          type="no-data"
          title="暂无待办"
          description="在上方输入标题，按回车添加第一条待办。"
          icon={<IconChecklist size={18} />}
        />
      ) : (
        <LayoutGroup id="todo-list">
          <div className="space-y-section">
            {renderGroup(shortGroup)}
            {renderGroup(longGroup)}
          </div>
        </LayoutGroup>
      )}
    </div>
  );
}
