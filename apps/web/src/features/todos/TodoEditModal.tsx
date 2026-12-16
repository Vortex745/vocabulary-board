import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { TodoItem } from "@vocabulary-board/core";
import { Button, Input, Textarea } from "@sakaniui/react";
import { AppModal } from "../../components/AppModal";
import { motionTokens } from "../../lib/motion-tokens";
import {
  MAX_TODO_NOTE_LENGTH,
  MAX_TODO_TITLE_LENGTH,
  normalizeTodoNote,
  normalizeTodoTitle,
} from "../../lib/todo-helpers";
import { formatErrorMessage } from "../shared/board-helpers";
import { UnsavedChangesModal } from "../prompts/ConfirmModals";

export interface TodoEditModalProps {
  todo: TodoItem | null;
  sessionKey: number;
  onOpenChange: (open: boolean) => void;
  onSave: (id: string, title: string, note: string) => Promise<void>;
  returnFocusRef?: RefObject<HTMLElement | null>;
}

function TodoEditBody({
  todo,
  onDirtyChange,
  onRequestClose,
  onForceClose,
  onSave,
}: {
  todo: TodoItem;
  onDirtyChange: (dirty: boolean) => void;
  onRequestClose: (dirty: boolean) => void;
  onForceClose: () => void;
  onSave: (id: string, title: string, note: string) => Promise<void>;
}) {
  const reduced = useReducedMotion() ?? false;
  const [title, setTitle] = useState(todo.title);
  const [note, setNote] = useState(todo.note);
  const [saveState, setSaveState] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [formError, setFormError] = useState<string | null>(null);

  const dirty = title !== todo.title || note !== todo.note;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    let cleanTitle: string;
    try {
      cleanTitle = normalizeTodoTitle(title);
      setTitleError(undefined);
    } catch (err) {
      setTitleError(formatErrorMessage(err));
      return;
    }
    let cleanNote: string;
    try {
      cleanNote = normalizeTodoNote(note);
    } catch (err) {
      setFormError(formatErrorMessage(err));
      return;
    }

    setSaveState("loading");
    setFormError(null);
    try {
      await onSave(todo.id, cleanTitle, cleanNote);
      setSaveState("success");
      onDirtyChange(false);
      onForceClose();
    } catch (err) {
      setSaveState("error");
      setFormError(formatErrorMessage(err));
    }
  };

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="space-y-4">
        <Input
          label="标题"
          value={title}
          onChange={(event) => {
            const nextValue = event.target.value;
            setTitle(nextValue);
            if (titleError && nextValue.trim()) {
              setTitleError(undefined);
            }
            if (formError) {
              setFormError(null);
            }
          }}
          error={titleError}
          placeholder="标题"
          maxLength={MAX_TODO_TITLE_LENGTH}
          autoComplete="off"
        />

        <Textarea
          label="备注"
          rows={5}
          value={note}
          onChange={(event) => {
            setNote(event.target.value);
            if (formError) {
              setFormError(null);
            }
          }}
          maxLength={MAX_TODO_NOTE_LENGTH}
          placeholder="备注"
          className="app-textarea-mono"
        />

        <AnimatePresence initial={false}>
          {formError ? (
            <motion.p
              key="todo-form-error"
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
      </div>

      <div className="mt-4 flex shrink-0 items-center justify-end gap-2 border-t border-border pt-4">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onRequestClose(dirty)}
          disabled={saveState === "loading"}
        >
          取消
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={saveState === "loading"}
          disabled={saveState === "loading"}
        >
          {saveState === "loading"
            ? "保存中"
            : saveState === "error"
              ? "重试"
              : saveState === "success"
                ? "已保存"
                : "保存"}
        </Button>
      </div>
    </form>
  );
}

export function TodoEditModal({
  todo,
  sessionKey,
  onOpenChange,
  onSave,
  returnFocusRef,
}: TodoEditModalProps) {
  const open = todo !== null;
  const [wasOpen, setWasOpen] = useState(open);
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [frozen, setFrozen] = useState<{
    todo: TodoItem;
    sessionKey: number;
  } | null>(null);
  const prevOpenRef = useRef(open);

  useEffect(() => {
    const previous = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!previous || open) {
      return;
    }
    const target = returnFocusRef?.current;
    if (!target || !target.isConnected) {
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        active.getAttribute("role") === "dialog"
      ) {
        target.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, returnFocusRef]);

  if (
    open &&
    todo &&
    (frozen === null ||
      frozen.sessionKey !== sessionKey ||
      frozen.todo.id !== todo.id)
  ) {
    setFrozen({ todo, sessionKey });
  }

  if (open !== wasOpen) {
    setWasOpen(open);
    if (!open) {
      setIsDirty(false);
      setConfirmDiscardOpen(false);
    }
  }

  const activeTodo = open ? todo : (frozen?.todo ?? null);
  const activeSessionKey = open ? sessionKey : (frozen?.sessionKey ?? 0);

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
      <AppModal
        open={open}
        onClose={() => handleModalOpenChange(false)}
        title="编辑待办"
        maxWidth={520}
        returnFocusRef={returnFocusRef}
      >
        {activeTodo ? (
          <TodoEditBody
            key={`${activeSessionKey}-${activeTodo.id}`}
            todo={activeTodo}
            onDirtyChange={setIsDirty}
            onRequestClose={handleRequestClose}
            onForceClose={() => {
              setConfirmDiscardOpen(false);
              setIsDirty(false);
              onOpenChange(false);
            }}
            onSave={onSave}
          />
        ) : null}
      </AppModal>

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
