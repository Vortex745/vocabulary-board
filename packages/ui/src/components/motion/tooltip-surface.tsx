"use client";

import { motion, useReducedMotion, type Variants } from "motion/react";
import type { ComponentProps, ReactNode, Ref } from "react";
import { EASE_OUT } from "../../lib/ease";
import { cn } from "../../lib/utils";
import type { TooltipSide } from "./tooltip/use-position";

const ENTER = { duration: 0.16, ease: EASE_OUT };
const EXIT = { duration: 0.11, ease: EASE_OUT };
const INSTANT = { duration: 0 };

const SIDE_OFFSET: Record<TooltipSide, { x: number; y: number }> = {
  top: { x: 0, y: 4 },
  bottom: { x: 0, y: -4 },
  left: { x: 4, y: 0 },
  right: { x: -4, y: 0 },
};

const variants = (reduce: boolean, side: TooltipSide): Variants => {
  const offset = reduce ? { x: 0, y: 0 } : SIDE_OFFSET[side];
  return {
    closed: (instant = false) => ({
      opacity: 0,
      scale: reduce ? 1 : 0.97,
      x: offset.x,
      y: offset.y,
      transition: instant ? INSTANT : EXIT,
    }),
    open: (instant = false) => ({
      opacity: 1,
      scale: 1,
      x: 0,
      y: 0,
      transition: instant ? INSTANT : ENTER,
    }),
  };
};

export function TooltipSurface({
  children,
  className,
  ref,
  ready = true,
  instant = false,
  side = "top",
  style,
  ...props
}: Omit<ComponentProps<typeof motion.span>, "children"> & {
  children?: ReactNode;
  ready?: boolean;
  instant?: boolean;
  side?: TooltipSide;
  ref?: Ref<HTMLSpanElement>;
}) {
  const reduce = useReducedMotion() ?? false;
  return (
    <motion.span
      ref={ref}
      role="tooltip"
      custom={instant}
      variants={variants(reduce, side)}
      initial="closed"
      animate={ready ? "open" : "closed"}
      exit="closed"
      style={{ transformOrigin: "var(--tooltip-origin, center)", ...style }}
      className={cn(
        "block whitespace-nowrap rounded-[13px] border border-border bg-background px-3 py-1 text-xs font-medium text-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.16)]",
        className,
      )}
      {...props}
    >
      {children}
    </motion.span>
  );
}
