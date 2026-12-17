import { useEffect, useState } from "react";
import type { CategoryItem, PromptItem, SpaceKind } from "@vocabulary-board/core";
import { Alert, Modal, Select } from "@sakaniui/react";

const UNCATEGORIZED_VALUE = "__uncategorized__";

/** SakaniUI's Modal hardcodes the close button label as "Close". */
function useLocalizedModalCloseLabel() {
  useEffect(() => {
    const labelCloseButtons = () => {
      document
        .querySelectorAll<HTMLButtonElement>(
          '[role="alertdialog"] button[aria-label="Close"]',
        )
        .forEach((button) => button.setAttribute("aria-label", "关闭弹窗"));
    };
    labelCloseButtons();
    const observer = new MutationObserver(labelCloseButtons);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
}

export interface ConfirmDeleteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

function ConfirmDeleteDialog({
  title,
  description,
  confirmLabel,
  onClose,
  onConfirm,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}) {
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLocalizedModalCloseLabel();

  const handleConfirm = async () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setFailed(true);
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      description={description || undefined}
      variant="destructive"
      cancelLabel="取消"
      confirmLabel={loading ? "执行中" : failed ? "重试" : confirmLabel}
      confirmLoading={loading}
      onConfirm={() => void handleConfirm()}
      className="app-glass-modal"
    >
      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}
    </Modal>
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

  if (!open) {
    return null;
  }

  return (
    <ConfirmDeleteDialog
      key={active.title}
      title={active.title}
      description={active.description}
      confirmLabel={active.confirmLabel}
      onClose={() => onOpenChange(false)}
      onConfirm={onConfirm}
    />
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

function MoveSpaceDialog({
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
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useLocalizedModalCloseLabel();

  const isMovingToPublic = targetSpace === "public";
  const modalTitle = isMovingToPublic ? "移出到普通区" : "移入私密空间";

  const handleConfirm = async () => {
    if (loading) return;
    setLoading(true);
    setFailed(false);
    setError(null);
    try {
      await onConfirmMove(targetSpace, selectedCategoryId || null);
      onClose();
    } catch (err) {
      setFailed(true);
      setError(err instanceof Error ? err.message : "移动失败");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={modalTitle}
      cancelLabel="取消"
      confirmLabel={loading ? "移动中" : failed ? "重试" : "确认"}
      confirmLoading={loading}
      onConfirm={() => void handleConfirm()}
      className="app-glass-modal"
    >
      <div className="space-y-stack-lg">
        <p className="truncate text-xs text-muted-foreground">{prompt.title}</p>

        {isMovingToPublic ? (
          <Alert color="warning" title="移出后将以明文保存" />
        ) : null}

        <Select
          id="move-target-category"
          label="目标分类"
          value={selectedCategoryId || UNCATEGORIZED_VALUE}
          onChange={(nextValue) =>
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
            className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
          >
            {error}
          </p>
        ) : null}
      </div>
    </Modal>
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

  if (!open || !prompt || !activePrompt) {
    return null;
  }

  return (
    <MoveSpaceDialog
      key={`${activePrompt.id}-${activeSpace}`}
      prompt={activePrompt}
      targetSpace={activeSpace}
      targetCategories={activeCategories}
      onClose={() => onOpenChange(false)}
      onConfirmMove={onConfirmMove}
    />
  );
}

export interface UnsavedChangesModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDiscard: () => void;
}

function UnsavedChangesDialog({
  onClose,
  onDiscard,
}: {
  onClose: () => void;
  onDiscard: () => void;
}) {
  useLocalizedModalCloseLabel();
  return (
    <Modal
      open
      onClose={onClose}
      title="放弃修改？"
      description="未保存的内容将丢失。"
      variant="destructive"
      cancelLabel="继续"
      confirmLabel="放弃"
      onConfirm={onDiscard}
      className="app-glass-modal"
    />
  );
}

export function UnsavedChangesModal({
  open,
  onOpenChange,
  onDiscard,
}: UnsavedChangesModalProps) {
  if (!open) {
    return null;
  }
  return (
    <UnsavedChangesDialog
      onClose={() => onOpenChange(false)}
      onDiscard={onDiscard}
    />
  );
}
