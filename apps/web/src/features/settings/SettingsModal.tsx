import { useEffect, useRef, useState } from "react";
import type {
  AppSettings,
  AppSettingsPatch,
  ThemeMode,
} from "@vocabulary-board/core";
import {
  Button,
  Input,
  SegmentedControl,
  Switch,
} from "@sakaniui/react";
import {
  IconFolderOpen,
  IconTerminal2,
} from "@sakaniui/react/icons";
import { AppModal } from "../../components/AppModal";
import { PRESET_HOTKEYS, validateHotkeyInput } from "../shared/board-helpers";

export interface SettingsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  onUpdateSettings: (patch: AppSettingsPatch) => Promise<void>;
  onOpenDataDir: () => Promise<void>;
}

type HotkeySaveState = "idle" | "loading" | "success" | "error";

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
  const [hotkeySaveState, setHotkeySaveState] =
    useState<HotkeySaveState>("idle");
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
    <div className="space-y-section">
      <section className="space-y-stack-sm">
        <h3 className="text-xs font-medium text-muted-foreground">主题</h3>
        <div role="group" aria-label="主题">
          <SegmentedControl
            value={settings.theme}
            onChange={(nextValue) =>
              handleThemeChange(nextValue as ThemeMode)
            }
            options={[
              { value: "light", label: "浅色" },
              { value: "dark", label: "深色" },
              { value: "system", label: "系统" },
            ]}
          />
        </div>
      </section>

      <section className="space-y-stack-md border-t border-border pt-inset-lg">
        <div className="flex items-center justify-between gap-inline-sm">
          <div className="flex items-center gap-inline-sm">
            <IconTerminal2 size={14} className="text-muted-foreground" />
            <h3 className="text-xs font-medium text-muted-foreground">
              快捷键
            </h3>
          </div>
          <span className="rounded-full bg-muted px-inset-md py-inset-xs font-mono text-[11px] font-medium text-foreground">
            {settings.globalHotkey}
          </span>
        </div>

        <div className="flex flex-wrap gap-inline-sm">
          {PRESET_HOTKEYS.map((preset) => {
            const active =
              hotkeyDraft.trim().toLowerCase() === preset.toLowerCase();
            return (
              <Button
                key={preset}
                type="button"
                variant={active ? "primary" : "outline"}
                size="sm"
                onClick={() => {
                  setHotkeyDraft(preset);
                  void handleApplyHotkey(preset);
                }}
                className="app-mono-label"
              >
                {preset}
              </Button>
            );
          })}
        </div>

        <div className="flex items-start gap-inline-sm">
          <div className="min-w-0 flex-1">
            <Input
              aria-label="自定义快捷键"
              value={hotkeyDraft}
              onChange={(event) => {
                const nextValue = event.target.value;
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
              className="app-mono-field"
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="md"
            loading={hotkeySaveState === "loading"}
            disabled={hotkeySaveState === "loading"}
            onClick={() => void handleApplyHotkey(hotkeyDraft)}
          >
            {hotkeySaveState === "loading"
              ? "保存中"
              : hotkeySaveState === "success"
                ? "已应用"
                : hotkeySaveState === "error"
                  ? "失败"
                  : "应用"}
          </Button>
        </div>

        {settings.hotkeyError ? (
          <p
            role="alert"
            className="rounded-2xl border border-warning/30 bg-warning/10 px-inset-lg py-inset-sm text-xs text-warning"
          >
            快捷键冲突：{settings.hotkeyError}
          </p>
        ) : null}
      </section>

      <section className="flex items-center justify-between gap-inline-lg border-t border-border pt-inset-lg">
        <span className="text-sm font-medium text-foreground">
          复制后隐藏窗口
        </span>
        <Switch
          checked={settings.hideOnCopy}
          onChange={(event) =>
            void onUpdateSettings({ hideOnCopy: event.target.checked }).catch(
              () => {},
            )
          }
          aria-label="复制后隐藏窗口"
        />
      </section>

      <section className="space-y-stack-sm border-t border-border pt-inset-lg">
        <div className="flex items-center justify-between gap-inline-sm">
          <h3 className="text-xs font-medium text-muted-foreground">
            数据目录
          </h3>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={dirBusy}
            leftIcon={<IconFolderOpen size={14} />}
            onClick={() => void handleOpenDirClick()}
          >
            打开
          </Button>
        </div>
        <div className="rounded-2xl border border-border bg-card px-inset-lg py-inset-md font-mono text-xs break-all text-foreground">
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
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title="设置"
    >
      <SettingsModalBody
        settings={settings}
        onUpdateSettings={onUpdateSettings}
        onOpenDataDir={onOpenDataDir}
      />
    </AppModal>
  );
}
