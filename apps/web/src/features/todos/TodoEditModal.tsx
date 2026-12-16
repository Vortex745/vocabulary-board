import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { TodoItem } from "@vocabulary-board/core";
import {
  Button,
  Dialog,
  DialogContent,
  Input,
  motionTokens,
  StatefulButton,
  type ButtonState,
} from "@vocabulary-board/ui";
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
  const noteId = useId();
  const [title, setTitle] = useState(todo.title);
  const [note, setNote] = useState(todo.note);
  const [saveState, setSaveState] = useState<ButtonState>("idle");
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
          onChange={(nextValue) => {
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

        <div className="space-y-1.5">
          <label
            htmlFor={noteId}
            className="block px-1 text-xs font-medium text-foreground"
          >
            备注
          </label>
          <textarea
            id={noteId}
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
            className="scrollbar-hide w-full resize-y rounded-3xl border border-border bg-background px-4 py-3 font-mono text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/60 outline-none transition-colors focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-foreground/20"
          />
        </div>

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
        <StatefulButton
          type="submit"
          variant="primary"
          size="sm"
          state={saveState}
          loadingText="保存中"
          successText="已保存"
          errorText="重试"
        >
          保存
        </StatefulButton>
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
      <Dialog open={open} onOpenChange={handleModalOpenChange}>
        <DialogContent
          title="编辑待办"
          style={{ ["--dialog-max-width" as string]: "520px" }}
          onCloseAutoFocus={(event) => {
            const target = returnFocusRef?.current;
            if (target && target.isConnected) {
              event.preventDefault();
              target.focus({ preventScroll: true });
            }
          }}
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
