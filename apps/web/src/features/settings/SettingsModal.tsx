import { useEffect, useRef, useState } from "react";
import type {
  AppSettings,
  AppSettingsPatch,
  ThemeMode,
} from "@vocabulary-board/core";
import {
  AppIcon,
  ArcSwitch,
  Button,
  cn,
  Dialog,
  DialogContent,
  Input,
  SegmentedControl,
  StatefulButton,
  type ButtonState,
} from "@vocabulary-board/ui";
import { FolderOpen, Terminal } from "kubai-icons-react/line";
import { PRESET_HOTKEYS, validateHotkeyInput } from "../shared/board-helpers";

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  onUpdateSettings: (patch: AppSettingsPatch) => Promise<void>;
  onOpenDataDir: () => Promise<void>;
}

function SettingsModalBody({
  settings,
  onUpdateSettings,
  onOpenDataDir,
}: {
  settings: AppSettings;
  onUpdateSettings: (patch: AppSettingsPatch) => Promise<void>;
  onOpenDataDir: () => Promise<void>;
}) {
  const [hotkeyDraft, setHotkeyDraft] = useState(settings.globalHotkey);
  const [hotkeyError, setHotkeyError] = useState<string | null>(null);
  const [hotkeySaveState, setHotkeySaveState] = useState<ButtonState>("idle");
  const [dirBusy, setDirBusy] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleThemeChange = (nextTheme: ThemeMode) => {
    void onUpdateSettings({ theme: nextTheme }).catch(() => {});
  };

  const handleApplyHotkey = async (candidate: string) => {
    const validationError = validateHotkeyInput(candidate);
    if (validationError) {
      setHotkeyError(validationError);
      setHotkeySaveState("error");
      return;
    }

    setHotkeySaveState("loading");
    setHotkeyError(null);
    try {
      await onUpdateSettings({ globalHotkey: candidate.trim() });
      setHotkeyDraft(candidate.trim());
      setHotkeySaveState("success");
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setHotkeySaveState("idle");
      }, 1200);
    } catch (err) {
      setHotkeySaveState("error");
      setHotkeyError(
        err instanceof Error ? err.message : "快捷键注册失败",
      );
    }
  };

  const handleOpenDirClick = async () => {
    if (dirBusy) return;
    setDirBusy(true);
    try {
      await onOpenDataDir();
    } finally {
      setDirBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="space-y-2.5">
        <h3 className="text-xs font-medium text-muted-foreground">主题</h3>
        <SegmentedControl
          label="主题"
          value={settings.theme}
          onValueChange={(nextValue) => handleThemeChange(nextValue as ThemeMode)}
          options={[
            { value: "light", label: "浅色" },
            { value: "dark", label: "深色" },
            { value: "system", label: "系统" },
          ]}
        />
      </section>

      <section className="space-y-3 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <AppIcon
              icon={Terminal}
              size={14}
              className="size-3.5 text-muted-foreground"
            />
            <h3 className="text-xs font-medium text-muted-foreground">
              快捷键
            </h3>
          </div>
          <span className="rounded-full bg-muted px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
            {settings.globalHotkey}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {PRESET_HOTKEYS.map((preset) => {
            const active =
              hotkeyDraft.trim().toLowerCase() === preset.toLowerCase();
            return (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setHotkeyDraft(preset);
                  void handleApplyHotkey(preset);
                }}
                className={cn(
                  "inline-flex h-8 items-center rounded-full px-3 font-mono text-xs font-medium outline-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "border border-border bg-background text-foreground hover:bg-card",
                )}
              >
                {preset}
              </button>
            );
          })}
        </div>

        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Input
              aria-label="自定义快捷键"
              value={hotkeyDraft}
              onChange={(nextValue) => {
                setHotkeyDraft(nextValue);
                if (hotkeyError) setHotkeyError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleApplyHotkey(hotkeyDraft);
                }
              }}
              error={hotkeyError ?? undefined}
              placeholder="Ctrl+Shift+Space"
              classNames={{
                input: "font-mono",
              }}
            />
          </div>
          <StatefulButton
            type="button"
            variant="secondary"
            size="md"
            state={hotkeySaveState}
            loadingText="保存中"
            successText="已应用"
            errorText="失败"
            onClick={() => void handleApplyHotkey(hotkeyDraft)}
          >
            应用
          </StatefulButton>
        </div>

        {settings.hotkeyError ? (
          <p
            role="alert"
            className="rounded-2xl border border-warning/30 bg-warning/10 px-3.5 py-2 text-xs text-(--color-warning)"
          >
            快捷键冲突：{settings.hotkeyError}
          </p>
        ) : null}
      </section>

      <section className="flex items-center justify-between gap-4 border-t border-border pt-4">
        <span className="text-sm font-medium text-foreground">
          复制后隐藏窗口
        </span>
        <ArcSwitch
          checked={settings.hideOnCopy}
          onCheckedChange={(checked) =>
            void onUpdateSettings({ hideOnCopy: checked }).catch(() => {})
          }
          aria-label="复制后隐藏窗口"
        />
      </section>

      <section className="space-y-2.5 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-medium text-muted-foreground">
            数据目录
          </h3>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={dirBusy}
            onClick={() => void handleOpenDirClick()}
          >
            <AppIcon icon={FolderOpen} size={14} className="size-3.5" />
            打开
          </Button>
        </div>
        <div className="rounded-2xl border border-border bg-card px-3.5 py-2.5 font-mono text-xs break-all text-foreground">
          {settings.dataDir || "未配置"}
        </div>
      </section>
    </div>
  );
}

export function SettingsModal({
  open,
  onOpenChange,
  settings,
  onUpdateSettings,
  onOpenDataDir,
}: SettingsModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="设置">
        <SettingsModalBody
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenDataDir={onOpenDataDir}
        />
      </DialogContent>
    </Dialog>
  );
}
