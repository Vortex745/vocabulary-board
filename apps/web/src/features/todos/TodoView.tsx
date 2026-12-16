import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from "motion/react";
import type { TodoItem } from "@vocabulary-board/core";
import { AppIcon, Button, cn, motionTokens } from "@vocabulary-board/ui";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  Trash,
} from "kubai-icons-react/line";
import {
  isOptimisticTodoId,
  MAX_TODO_TITLE_LENGTH,
  sortTodos,
  swapTodoOrder,
} from "../../lib/todo-helpers";

const MAX_ANIMATED_TODO_LAYOUT_ITEMS = 48;

type TodoFocusIntent =
  | { kind: "checkbox"; id: string }
  | { kind: "move"; id: string; direction: "up" | "down" }
  | { kind: "after-delete"; index: number }
  | { kind: "after-clear" }
  | { kind: "clear-button" };

export interface TodoViewProps {
  todos: readonly TodoItem[];
  loading: boolean;
  busyIds: ReadonlySet<string>;
  onCreate: (title: string) => Promise<boolean>;
  onToggle: (todo: TodoItem, completed: boolean) => Promise<boolean>;
  onMove: (orderedIds: string[]) => Promise<boolean>;
  onDelete: (todo: TodoItem) => Promise<boolean>;
  onClearCompleted: () => Promise<boolean>;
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
  const pendingTodos = useMemo(
    () => sortedTodos.filter((item) => !item.completed),
    [sortedTodos],
  );
  const completedTodos = useMemo(
    () => sortedTodos.filter((item) => item.completed),
    [sortedTodos],
  );
  const pendingIndexById = useMemo(() => {
    const map = new Map<string, number>();
    pendingTodos.forEach((item, index) => map.set(item.id, index));
    return map;
  }, [pendingTodos]);

  const inputRef = useRef<HTMLInputElement>(null);
  const clearButtonRef = useRef<HTMLButtonElement>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const checkboxRefs = useRef(new Map<string, HTMLInputElement>());
  const focusSeqRef = useRef(0);
  const handledFocusSeqRef = useRef(0);
  const [focusRequest, setFocusRequest] = useState<{
    intent: TodoFocusIntent;
    seq: number;
  } | null>(null);

  const [draft, setDraft] = useState("");
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const clearingRef = useRef(false);
  const [clearing, setClearing] = useState(false);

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
      focus(clearButtonRef.current);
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
      const target =
        sortedTodos[Math.min(intent.index, sortedTodos.length - 1)] ??
        sortedTodos[sortedTodos.length - 1];
      if (target) {
        focus(checkboxRefs.current.get(target.id));
      } else {
        focus(inputRef.current);
      }
      return;
    }
    if (intent.kind === "after-clear") {
      const target = sortedTodos.find((item) => !item.completed);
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
    creatingRef.current = true;
    setCreating(true);
    setDraft("");
    try {
      const ok = await onCreate(trimmed);
      if (!ok) {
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
    const index = pendingIndexById.get(todo.id);
    if (index === undefined) {
      return;
    }
    const orderedIds = pendingTodos.map((item) => item.id);
    const nextIds = swapTodoOrder(orderedIds, index, direction);
    if (nextIds.every((id, idx) => id === orderedIds[idx])) {
      return;
    }
    requestFocus({ kind: "move", id: todo.id, direction });
    const ok = await onMove(nextIds);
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
    const index = sortedTodos.findIndex((item) => item.id === todo.id);
    requestFocus({ kind: "after-delete", index: index < 0 ? 0 : index });
    const ok = await onDelete(todo);
    if (!ok) {
      requestFocus({ kind: "checkbox", id: todo.id });
    }
  };

  const handleClearCompleted = async () => {
    if (clearingRef.current || completedTodos.length === 0) {
      return;
    }
    clearingRef.current = true;
    setClearing(true);
    requestFocus({ kind: "after-clear" });
    try {
      const ok = await onClearCompleted();
      if (!ok) {
        requestFocus({ kind: "clear-button" });
      }
    } finally {
      clearingRef.current = false;
      setClearing(false);
    }
  };

  const enableLayout =
    !reduced && sortedTodos.length <= MAX_ANIMATED_TODO_LAYOUT_ITEMS;

  const renderTodoRow = (todo: TodoItem) => {
    const optimistic = isOptimisticTodoId(todo.id);
    const pendingIndex = pendingIndexById.get(todo.id);
    const isFirstPending = pendingIndex === 0;
    const isLastPending = pendingIndex === pendingTodos.length - 1;
    const busy = optimistic || busyIds.has(todo.id);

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
          if (target instanceof Element && target.closest("input, button, a, label")) {
            return;
          }
          const trigger =
            rowRefs.current
              .get(todo.id)
              ?.querySelector<HTMLElement>('[data-todo-action="edit"]') ?? null;
          onEdit(todo, trigger);
        }}
        className={cn(
          "group flex flex-wrap items-start gap-x-2.5 gap-y-1 rounded-2xl border border-border bg-background px-3 py-2.5 sm:flex-nowrap sm:gap-x-3 sm:gap-y-0 sm:px-4",
          !optimistic && "cursor-pointer",
          !todo.completed && "hover:bg-card/60",
          reduced ? "" : "transition-colors duration-200",
        )}
      >
        <span className="relative mt-0.5 inline-flex size-5 shrink-0 items-center justify-center">
          <input
            ref={(element) => {
              if (element) {
                checkboxRefs.current.set(todo.id, element);
              } else {
                checkboxRefs.current.delete(todo.id);
              }
            }}
            type="checkbox"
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
            className="peer size-5 cursor-pointer appearance-none rounded-full border border-border-strong bg-background outline-none transition-colors checked:border-primary checked:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-default motion-reduce:transition-none"
          />
          <AppIcon
            icon={Check}
            size={12}
            className="pointer-events-none absolute size-3 text-primary-foreground opacity-0 transition-opacity duration-150 peer-checked:opacity-100 motion-reduce:transition-none"
          />
        </span>

        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "truncate text-sm font-medium",
              todo.completed
                ? "text-muted-foreground line-through decoration-muted-foreground/60"
                : "text-foreground",
            )}
          >
            {todo.title}
          </p>
          {todo.note ? (
            <p
              className={cn(
                "mt-0.5 truncate text-xs",
                todo.completed
                  ? "text-muted-foreground/70"
                  : "text-muted-foreground",
              )}
            >
              {todo.note}
            </p>
          ) : null}
        </div>

        <div
          className={cn(
            "flex w-full shrink-0 items-center justify-end gap-0.5 transition-opacity duration-150 motion-reduce:transition-none sm:-my-1 sm:w-auto sm:justify-start",
            "sm:[@media(hover:hover)]:pointer-events-none sm:[@media(hover:hover)]:opacity-0",
            "sm:[@media(hover:hover)]:group-hover:pointer-events-auto sm:[@media(hover:hover)]:group-hover:opacity-100",
            "sm:[@media(hover:hover)]:group-focus-within:pointer-events-auto sm:[@media(hover:hover)]:group-focus-within:opacity-100",
          )}
        >
          {!todo.completed ? (
            <>
              <Button
                variant="ghost"
                size="icon"
                data-todo-action="move-up"
                aria-label={`上移待办 ${todo.title}`}
                disabled={busy || isFirstPending}
                onClick={() => void handleMove(todo, "up")}
                className="size-7"
              >
                <AppIcon icon={ArrowUp} size={13} className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                data-todo-action="move-down"
                aria-label={`下移待办 ${todo.title}`}
                disabled={busy || isLastPending}
                onClick={() => void handleMove(todo, "down")}
                className="size-7"
              >
                <AppIcon icon={ArrowDown} size={13} className="size-3.5" />
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon"
            data-todo-action="edit"
            aria-label={`编辑待办 ${todo.title}`}
            disabled={busy}
            onClick={(event) => onEdit(todo, event.currentTarget)}
            className="size-7"
          >
            <AppIcon icon={Pencil} size={13} className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            data-todo-action="delete"
            aria-label={`删除待办 ${todo.title}`}
            disabled={busy}
            onClick={() => void handleDelete(todo)}
            className="size-7 hover:bg-destructive/10 hover:text-destructive"
          >
            <AppIcon icon={Trash} size={13} className="size-3.5" />
          </Button>
        </div>
      </motion.div>
    );
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="space-y-4">
        <h2 className="font-display text-xl font-medium tracking-tight text-foreground">
          待办
        </h2>
        <form
          onSubmit={(event) => void handleCreateSubmit(event)}
          className="flex items-center gap-1 rounded-full border border-border-strong bg-background p-1 pl-4 transition-colors focus-within:border-border-strong focus-within:ring-2 focus-within:ring-foreground/20"
        >
          <input
            ref={inputRef}
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="添加待办，回车保存"
            aria-label="添加待办标题"
            autoComplete="off"
            maxLength={MAX_TODO_TITLE_LENGTH}
            className="h-9 min-w-0 flex-1 bg-transparent text-sm text-foreground placeholder:text-muted-foreground/60 outline-none"
          />
          <Button
            type="submit"
            variant="primary"
            size="icon"
            aria-label="添加待办"
            disabled={!draft.trim() || creating}
            className="shrink-0"
          >
            <AppIcon icon={Plus} size={15} className="size-4" />
          </Button>
        </form>
      </div>

      {loading ? (
        <div
          aria-busy="true"
          aria-label="正在加载待办"
          className="space-y-2"
        >
          {[0, 1, 2].map((item) => (
            <div
              key={item}
              className="h-[46px] animate-pulse rounded-2xl border border-border bg-card"
            />
          ))}
        </div>
      ) : sortedTodos.length === 0 ? (
        <div className="flex items-center justify-center rounded-2xl border border-dashed border-border bg-background px-6 py-12 text-center text-sm text-muted-foreground">
          在上方输入标题，按回车添加第一条待办。
        </div>
      ) : (
        <LayoutGroup id="todo-list">
          <motion.div role="list" aria-label="待办列表" className="space-y-2">
            {pendingTodos.map((todo) => renderTodoRow(todo))}
            <AnimatePresence initial={false}>
              {completedTodos.length > 0 ? (
                <motion.div
                  key="completed-header"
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
                  className="flex items-center justify-between gap-2 px-1 pb-0.5 pt-2"
                >
                  <h3 className="text-xs font-medium text-muted-foreground">
                    已完成
                  </h3>
                  <Button
                    ref={clearButtonRef}
                    variant="ghost"
                    size="sm"
                    aria-label="清除已完成"
                    disabled={clearing}
                    onClick={() => void handleClearCompleted()}
                    className="h-7 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    清除已完成
                  </Button>
                </motion.div>
              ) : null}
            </AnimatePresence>
            {completedTodos.map((todo) => renderTodoRow(todo))}
          </motion.div>
        </LayoutGroup>
      )}
    </div>
  );
}
