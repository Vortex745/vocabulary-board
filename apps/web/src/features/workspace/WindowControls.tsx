import { cn } from "../../lib/cn";
import {
  IconCopy,
  IconMinus,
  IconSquare,
  IconX,
} from "@sakaniui/react/icons";

export interface WindowControlsProps {
  mode: "workspace" | "board";
  maximised?: boolean;
  onMinimise?: () => void;
  onToggleMaximise?: () => void;
  onClose: () => void;
}

const CAPTION_BUTTON_BASE =
  "inline-flex h-full items-center justify-center text-muted-foreground outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent";

export function WindowControls({
  mode,
  maximised = false,
  onMinimise,
  onToggleMaximise,
  onClose,
}: WindowControlsProps) {
  const buttonWidth = mode === "workspace" ? "w-11" : "w-10";

  return (
    <div
      role="group"
      aria-label="窗口控制"
      className="wails-no-drag flex h-full shrink-0 items-stretch"
    >
      <span
        aria-hidden="true"
        className="my-auto mr-inline-xs h-4 w-px shrink-0 bg-border"
      />

      {mode === "workspace" ? (
        <>
          <button
            type="button"
            aria-label="最小化窗口"
            title="最小化"
            onClick={onMinimise}
            className={cn(
              CAPTION_BUTTON_BASE,
              buttonWidth,
              "hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/[0.1]",
            )}
          >
            <IconMinus size={14} />
          </button>

          <button
            type="button"
            aria-label={maximised ? "还原窗口" : "最大化窗口"}
            title={maximised ? "还原" : "最大化"}
            onClick={onToggleMaximise}
            className={cn(
              CAPTION_BUTTON_BASE,
              buttonWidth,
              "hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/[0.1]",
            )}
          >
            {maximised ? <IconCopy size={12} /> : <IconSquare size={12} />}
          </button>
        </>
      ) : null}

      <button
        type="button"
        aria-label={mode === "board" ? "隐藏看板到系统托盘" : "隐藏窗口到系统托盘"}
        title="隐藏到托盘"
        onClick={onClose}
        className={cn(
          CAPTION_BUTTON_BASE,
          buttonWidth,
          "hover:bg-danger hover:text-white active:bg-danger/90",
        )}
      >
        <IconX size={14} />
      </button>
    </div>
  );
}
