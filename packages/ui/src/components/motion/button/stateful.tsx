"use client";
// beui.dev/components/motion/button/stateful

import { Check, RotateCw, X } from "kubai-icons-react/line";
import { AppIcon } from "../../icon";
import {
  AnimatePresence,
  motion,
  useReducedMotion,
  type Variants,
} from "motion/react";
import { forwardRef, type ReactNode } from "react";
import { SPRING_SWAP } from "../../../lib/ease";
import { useMessages } from "../../../lib/i18n";
import { Button, type ButtonProps } from "./base";

export type ButtonState = "idle" | "loading" | "success" | "error";

/** English defaults. Override per instance with `labels`, or app-wide with `LocaleProvider`. */
export const statefulButtonMessages = {
  loading: "Loading",
  success: "Done",
  error: "Try again",
};

export type StatefulButtonMessages = typeof statefulButtonMessages;

export interface StatefulButtonProps extends Omit<ButtonProps, "children"> {
  /** Which state to show. Loading also disables the button. Default: "idle" */
  state?: ButtonState;
  children: ReactNode;
  /** Text shown while loading. Default: "Loading" */
  loadingText?: ReactNode;
  /** Text shown on success. Default: "Done" */
  successText?: ReactNode;
  /** Text shown on error. Default: "Try again" */
  errorText?: ReactNode;
  /** Trailing icon shown only while idle. */
  icon?: ReactNode;
  /** Override any built-in string. */
  labels?: Partial<StatefulButtonMessages>;
}

const SWAP_VARIANTS: Variants = {
  initial: { opacity: 0, y: 6, scale: 0.96 },
  animate: { opacity: 1, y: 0, scale: 1, transition: SPRING_SWAP },
  exit: { opacity: 0, y: -6, scale: 0.96, transition: { duration: 0.12 } },
};

export const StatefulButton = forwardRef<HTMLButtonElement, StatefulButtonProps>(function StatefulButton(
  {
    state = "idle",
    children,
    loadingText,
    successText,
    errorText,
    icon,
    labels,
    disabled,
    ...rest
  },
  ref,
) {
  const t = useMessages("statefulButton", statefulButtonMessages, labels);
  const reduce = useReducedMotion();
  const isBusy = state === "loading";
  const resolvedLoading = loadingText ?? t("loading");
  const resolvedSuccess = successText ?? t("success");
  const resolvedError = errorText ?? t("error");
  const stateText =
    state === "loading"
      ? resolvedLoading
      : state === "success"
        ? resolvedSuccess
        : state === "error"
          ? resolvedError
          : children;
  const contentKey =
    typeof stateText === "string" ? `${state}-${stateText}` : state;

  const sizers: Array<{ label: ReactNode; hasIcon: boolean }> = [
    { label: children, hasIcon: Boolean(icon) },
    { label: resolvedLoading, hasIcon: true },
    { label: resolvedSuccess, hasIcon: true },
    { label: resolvedError, hasIcon: true },
  ];

  const leadingIcon =
    state === "loading" ? (
      <AppIcon icon={RotateCw} size={14} className="size-3.5 animate-spin" />
    ) : state === "success" ? (
      <AppIcon icon={Check} size={14} className="size-3.5" />
    ) : state === "error" ? (
      <AppIcon icon={X} size={14} className="size-3.5" />
    ) : null;

  return (
    <Button ref={ref} disabled={disabled || isBusy} aria-busy={isBusy} {...rest}>
      <span
        aria-live="polite"
        className="relative inline-grid items-center justify-items-center whitespace-nowrap"
      >
        {sizers.map((entry, index) => (
          <span
            key={index}
            aria-hidden
            className="invisible col-start-1 row-start-1 inline-flex items-center gap-1.5"
          >
            {entry.hasIcon ? <span className="size-3.5 shrink-0" /> : null}
            <span>{entry.label}</span>
          </span>
        ))}

        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={contentKey}
            variants={SWAP_VARIANTS}
            initial={reduce ? { opacity: 0 } : "initial"}
            animate={reduce ? { opacity: 1 } : "animate"}
            exit={reduce ? { opacity: 0 } : "exit"}
            transition={reduce ? { duration: 0.12 } : undefined}
            className="col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5"
          >
            {leadingIcon}
            <span>{stateText}</span>
            {state === "idle" && icon ? icon : null}
          </motion.span>
        </AnimatePresence>
      </span>
    </Button>
  );
});
