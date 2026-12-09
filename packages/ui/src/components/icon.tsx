import type { KubaiIconComponent } from "kubai-icons-react/line";
import { cn } from "../lib/utils";

export interface AppIconProps {
  icon: KubaiIconComponent;
  size?: number;
  filled?: boolean;
  className?: string;
  "aria-hidden"?: boolean;
}

export function AppIcon({
  icon: Glyph,
  size = 16,
  filled = false,
  className,
  "aria-hidden": ariaHidden = true,
}: AppIconProps) {
  return (
    <span
      aria-hidden={ariaHidden}
      className={cn(
        "inline-flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full",
        className,
      )}
    >
      <Glyph
        size={size}
        strokeWidth={1.75}
        variant={filled ? "fill" : "outline"}
        color="currentColor"
        trigger="none"
      />
    </span>
  );
}
