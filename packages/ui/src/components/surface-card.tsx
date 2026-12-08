import { motion, type HTMLMotionProps } from "motion/react";
import { cn } from "../lib/utils";

export interface SurfaceCardProps extends HTMLMotionProps<"div"> {}

export function SurfaceCard({ className, ...props }: SurfaceCardProps) {
  return (
    <motion.div
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={cn(
        "rounded-xl border border-border bg-card text-card-foreground shadow-xs",
        className,
      )}
      {...props}
    />
  );
}
