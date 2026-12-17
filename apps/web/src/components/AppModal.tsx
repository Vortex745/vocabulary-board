import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "@sakaniui/react";
import { IconX } from "@sakaniui/react/icons";

const modalStack: symbol[] = [];

export interface AppModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidth?: number;
  initialFocusRef?: RefObject<HTMLElement | null>;
  returnFocusRef?: RefObject<HTMLElement | null>;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  children: ReactNode;
}

export function AppModal({
  open,
  onClose,
  title,
  description,
  maxWidth = 480,
  initialFocusRef,
  returnFocusRef,
  onEscapeKeyDown,
  children,
}: AppModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const onCloseRef = useRef(onClose);
  const onEscapeRef = useRef(onEscapeKeyDown);

  useEffect(() => {
    onCloseRef.current = onClose;
    onEscapeRef.current = onEscapeKeyDown;
  }, [onClose, onEscapeKeyDown]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const explicitReturnFocus = returnFocusRef?.current ?? null;
    const initialFocusTarget = initialFocusRef?.current ?? null;
    const stackId = Symbol("app-modal");
    modalStack.push(stackId);
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const panel = panelRef.current;
    const field = panel?.querySelector<HTMLElement>(
      'input:not([type="hidden"]), textarea, select, [contenteditable="true"]',
    );
    const target = initialFocusTarget ?? field ?? panel;
    target?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== stackId) {
        return;
      }
      if (event.key === "Escape") {
        onEscapeRef.current?.(event);
        if (!event.defaultPrevented) {
          event.preventDefault();
          onCloseRef.current();
        }
        return;
      }
      if (event.key !== "Tab" || !panel) {
        return;
      }
      const nodes = panel.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (nodes.length === 0) {
        event.preventDefault();
        return;
      }
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      const stackIndex = modalStack.indexOf(stackId);
      if (stackIndex >= 0) {
        modalStack.splice(stackIndex, 1);
      }
      if (modalStack.length === 0) {
        document.body.style.overflow = previousOverflow;
      }
      const restore =
        explicitReturnFocus && explicitReturnFocus.isConnected
          ? explicitReturnFocus
          : previousFocus;
      if (restore && restore.isConnected) {
        window.requestAnimationFrame(() => {
          restore.focus({ preventScroll: true });
        });
      }
    };
  }, [open, initialFocusRef, returnFocusRef]);

  if (!open) {
    return null;
  }

  return createPortal(
    <div
      className="app-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        data-surface="glass"
        className="app-modal"
        style={{ ["--app-modal-width" as string]: `${maxWidth}px` }}
      >
        <div className="flex items-start justify-between gap-inline-md">
          <div className="min-w-0 space-y-stack-xs">
            <h2
              id={titleId}
              className="font-display text-base font-medium tracking-tight text-foreground"
            >
              {title}
            </h2>
            {description ? (
              <p
                id={descriptionId}
                className="text-[13px] leading-relaxed text-muted-foreground"
              >
                {description}
              </p>
            ) : null}
          </div>
          <IconButton
            icon={IconX}
            variant="ghost"
            size="sm"
            aria-label="关闭弹窗"
            onClick={onClose}
            className="app-modal-close"
          />
        </div>
        <div className="mt-stack-lg">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
