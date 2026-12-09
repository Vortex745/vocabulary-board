import { useState } from "react";
import type { CategoryItem, PromptItem, SpaceKind } from "@vocabulary-board/core";
import {
  Alert,
  AlertContent,
  AlertIcon,
  AlertTitle,
  ArcSelect,
  Button,
  Dialog,
  DialogContent,
  StatefulButton,
  type ButtonState,
} from "@vocabulary-board/ui";

const UNCATEGORIZED_VALUE = "__uncategorized__";

export interface ConfirmDeleteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

function ConfirmDeleteBody({
  confirmLabel,
  onClose,
  onConfirm,
}: {
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setButtonState("loading");
    setError(null);
    try {
      await onConfirm();
      setButtonState("idle");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    }
  };

  return (
    <div className="space-y-4">
      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={buttonState === "loading"}
        >
          取消
        </Button>
        <StatefulButton
          variant="primary"
          size="sm"
          state={buttonState}
          loadingText="执行中"
          errorText="重试"
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          onClick={() => void handleConfirm()}
        >
          {confirmLabel}
        </StatefulButton>
      </div>
    </div>
  );
}

export function ConfirmDeleteModal({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const [snapshot, setSnapshot] = useState({ title, description, confirmLabel });
  if (
    open &&
    (snapshot.title !== title ||
      snapshot.description !== description ||
      snapshot.confirmLabel !== confirmLabel)
  ) {
    setSnapshot({ title, description, confirmLabel });
  }
  const active = open ? { title, description, confirmLabel } : snapshot;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={active.title}
        description={active.description || undefined}
      >
        <ConfirmDeleteBody
          key={active.title}
          confirmLabel={active.confirmLabel}
          onClose={() => onOpenChange(false)}
          onConfirm={onConfirm}
        />
      </DialogContent>
    </Dialog>
  );
}

export interface MoveSpaceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prompt: PromptItem | null;
  targetSpace: SpaceKind;
  targetCategories: readonly CategoryItem[];
  onConfirmMove: (
    targetSpace: SpaceKind,
    targetCategoryId: string | null,
  ) => Promise<void>;
}

function MoveSpaceBody({
  prompt,
  targetSpace,
  targetCategories,
  onClose,
  onConfirmMove,
}: {
  prompt: PromptItem;
  targetSpace: SpaceKind;
  targetCategories: readonly CategoryItem[];
  onClose: () => void;
  onConfirmMove: (
    targetSpace: SpaceKind,
    targetCategoryId: string | null,
  ) => Promise<void>;
}) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>("");
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const isMovingToPublic = targetSpace === "public";

  const handleConfirm = async () => {
    setButtonState("loading");
    setError(null);
    try {
      await onConfirmMove(targetSpace, selectedCategoryId || null);
      setButtonState("idle");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "移动失败");
    }
  };

  return (
    <div className="space-y-4">
      <p className="truncate text-xs text-muted-foreground">{prompt.title}</p>

      {isMovingToPublic ? (
        <Alert variant="warning">
          <AlertIcon />
          <AlertContent>
            <AlertTitle>移出后将以明文保存</AlertTitle>
          </AlertContent>
        </Alert>
      ) : null}

      <ArcSelect
        id="move-target-category"
        label="目标分类"
        value={selectedCategoryId || UNCATEGORIZED_VALUE}
        onValueChange={(nextValue) =>
          setSelectedCategoryId(
            nextValue === UNCATEGORIZED_VALUE ? "" : nextValue,
          )
        }
        options={[
          { value: UNCATEGORIZED_VALUE, label: "未分类" },
          ...targetCategories.map((category) => ({
            value: category.id,
            label: category.name,
          })),
        ]}
      />

      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={buttonState === "loading"}
        >
          取消
        </Button>
        <StatefulButton
          variant="primary"
          size="sm"
          state={buttonState}
          loadingText="移动中"
          errorText="重试"
          onClick={() => void handleConfirm()}
        >
          确认
        </StatefulButton>
      </div>
    </div>
  );
}

export function MoveSpaceModal({
  open,
  onOpenChange,
  prompt,
  targetSpace,
  targetCategories,
  onConfirmMove,
}: MoveSpaceModalProps) {
  const [snapshot, setSnapshot] = useState<{
    prompt: PromptItem | null;
    targetSpace: SpaceKind;
    targetCategories: readonly CategoryItem[];
  }>({ prompt, targetSpace, targetCategories });

  if (
    open &&
    prompt &&
    (snapshot.prompt !== prompt ||
      snapshot.targetSpace !== targetSpace ||
      snapshot.targetCategories !== targetCategories)
  ) {
    setSnapshot({ prompt, targetSpace, targetCategories });
  }

  const activePrompt = open && prompt ? prompt : snapshot.prompt;
  const activeSpace = open && prompt ? targetSpace : snapshot.targetSpace;
  const activeCategories =
    open && prompt ? targetCategories : snapshot.targetCategories;

  if (!activePrompt) {
    return null;
  }

  const modalTitle =
    activeSpace === "public" ? "移出到普通区" : "移入私密空间";

  return (
    <Dialog open={open && Boolean(prompt)} onOpenChange={onOpenChange}>
      <DialogContent title={modalTitle}>
        <MoveSpaceBody
          key={`${activePrompt.id}-${activeSpace}`}
          prompt={activePrompt}
          targetSpace={activeSpace}
          targetCategories={activeCategories}
          onClose={() => onOpenChange(false)}
          onConfirmMove={onConfirmMove}
        />
      </DialogContent>
    </Dialog>
  );
}

export interface UnsavedChangesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDiscard: () => void;
}

export function UnsavedChangesModal({
  open,
  onOpenChange,
  onDiscard,
}: UnsavedChangesModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="放弃修改？" description="未保存的内容将丢失。">
        <div className="flex items-center justify-end gap-2 pt-1">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            继续
          </Button>
          <Button
            variant="primary"
            size="sm"
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            onClick={onDiscard}
          >
            放弃
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
