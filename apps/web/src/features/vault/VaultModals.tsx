import { useRef, useState, type FormEvent, type RefObject } from "react";
import {
  Alert,
  Button,
  IconButton,
  Input,
} from "@sakaniui/react";
import { IconEye, IconEyeOff } from "@sakaniui/react/icons";
import { AppModal } from "../../components/AppModal";

type VaultButtonState = "idle" | "loading" | "success" | "error";

function PasswordField({
  id,
  label,
  value,
  onChange,
  showPassword,
  onToggleVisibility,
  autoComplete,
  placeholder,
  inputRef,
  hideToggle = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  showPassword: boolean;
  onToggleVisibility: () => void;
  autoComplete: string;
  placeholder: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  hideToggle?: boolean;
}) {
  return (
    <div className="space-y-stack-sm">
      <label htmlFor={id} className="app-field-label">
        {label}
      </label>
      <div className="app-field-row">
        <div className="app-field-pill min-w-0 flex-1">
          <Input
            ref={inputRef}
            id={id}
            unstyled
            type={showPassword ? "text" : "password"}
            autoComplete={autoComplete}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
          />
        </div>
        {hideToggle ? null : (
          <IconButton
            icon={showPassword ? IconEyeOff : IconEye}
            variant="ghost"
            size="sm"
            aria-label={showPassword ? "隐藏密码" : "显示密码"}
            onClick={onToggleVisibility}
          />
        )}
      </div>
    </div>
  );
}

export interface SetupVaultModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSetup: (password: string) => Promise<void>;
}

function SetupVaultBody({
  firstInputRef,
  onClose,
  onSetup,
}: {
  firstInputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onSetup: (password: string) => Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [buttonState, setButtonState] = useState<VaultButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (password.trim().length < 4) {
      setError("主密码至少 4 位");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }

    setButtonState("loading");
    setError(null);
    try {
      await onSetup(password);
      setButtonState("success");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "开启失败，请重试");
    }
  };

  const loading = buttonState === "loading";

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-stack-lg">
      <Alert color="warning" title="主密码不可找回" />

      <PasswordField
        id="vault-setup-password"
        label="主密码"
        value={password}
        onChange={(nextValue) => {
          setPassword(nextValue);
          if (error) setError(null);
        }}
        showPassword={showPassword}
        onToggleVisibility={() => setShowPassword((prev) => !prev)}
        autoComplete="new-password"
        placeholder="至少 4 位"
        inputRef={firstInputRef}
      />

      <PasswordField
        id="vault-setup-confirm-password"
        label="确认密码"
        value={confirmPassword}
        onChange={(nextValue) => {
          setConfirmPassword(nextValue);
          if (error) setError(null);
        }}
        showPassword={showPassword}
        onToggleVisibility={() => setShowPassword((prev) => !prev)}
        autoComplete="new-password"
        placeholder="再次输入"
        hideToggle
      />

      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-inline-sm pt-inset-xs">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={loading}
        >
          取消
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={loading}
          disabled={loading}
        >
          {loading
            ? "开启中"
            : buttonState === "success"
              ? "已开启"
              : buttonState === "error"
                ? "重试"
                : "开启"}
        </Button>
      </div>
    </form>
  );
}

export function SetupVaultModal({
  open,
  onOpenChange,
  onSetup,
}: SetupVaultModalProps) {
  const firstInputRef = useRef<HTMLInputElement>(null);

  return (
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title="开启私密空间"
      initialFocusRef={firstInputRef}
    >
      <SetupVaultBody
        firstInputRef={firstInputRef}
        onClose={() => onOpenChange(false)}
        onSetup={onSetup}
      />
    </AppModal>
  );
}

export interface UnlockVaultModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlock: (password: string) => Promise<void>;
  onForgotPassword: () => void;
}

function UnlockVaultBody({
  inputRef,
  onClose,
  onUnlock,
  onForgotPassword,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onUnlock: (password: string) => Promise<void>;
  onForgotPassword: () => void;
}) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [buttonState, setButtonState] = useState<VaultButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password) {
      setError("请输入主密码");
      return;
    }

    setButtonState("loading");
    setError(null);
    try {
      await onUnlock(password);
      setButtonState("success");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "密码错误");
    }
  };

  const loading = buttonState === "loading";

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-stack-lg">
      <PasswordField
        id="vault-unlock-password"
        label="主密码"
        value={password}
        onChange={(nextValue) => {
          setPassword(nextValue);
          if (error) setError(null);
        }}
        showPassword={showPassword}
        onToggleVisibility={() => setShowPassword((prev) => !prev)}
        autoComplete="current-password"
        placeholder="输入主密码"
        inputRef={inputRef}
      />

      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-inline-sm pt-inset-xs">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onClose();
            onForgotPassword();
          }}
          className="app-btn-danger-text"
        >
          忘记密码
        </Button>

        <div className="flex items-center gap-inline-sm">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={loading}
          >
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            loading={loading}
            disabled={loading}
          >
            {loading
              ? "解锁中"
              : buttonState === "success"
                ? "已解锁"
                : buttonState === "error"
                  ? "重试"
                  : "解锁"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function UnlockVaultModal({
  open,
  onOpenChange,
  onUnlock,
  onForgotPassword,
}: UnlockVaultModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title="解锁私密空间"
      initialFocusRef={inputRef}
    >
      <UnlockVaultBody
        inputRef={inputRef}
        onClose={() => onOpenChange(false)}
        onUnlock={onUnlock}
        onForgotPassword={onForgotPassword}
      />
    </AppModal>
  );
}

export interface ChangePasswordModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChangePassword: (oldPassword: string, newPassword: string) => Promise<void>;
}

function ChangePasswordBody({
  oldInputRef,
  onClose,
  onChangePassword,
}: {
  oldInputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onChangePassword: (oldPassword: string, newPassword: string) => Promise<void>;
}) {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [buttonState, setButtonState] = useState<VaultButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!oldPassword) {
      setError("请输入原密码");
      return;
    }
    if (newPassword.trim().length < 4) {
      setError("新密码至少 4 位");
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError("两次输入的新密码不一致");
      return;
    }

    setButtonState("loading");
    setError(null);
    try {
      await onChangePassword(oldPassword, newPassword);
      setButtonState("success");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "修改失败");
    }
  };

  const loading = buttonState === "loading";

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-stack-lg">
      <Input
        ref={oldInputRef}
        label="原密码"
        type="password"
        autoComplete="current-password"
        value={oldPassword}
        onChange={(event) => {
          setOldPassword(event.target.value);
          if (error) setError(null);
        }}
        placeholder="输入原密码"
      />

      <Input
        label="新密码"
        type="password"
        autoComplete="new-password"
        value={newPassword}
        onChange={(event) => {
          setNewPassword(event.target.value);
          if (error) setError(null);
        }}
        placeholder="至少 4 位"
      />

      <Input
        label="确认新密码"
        type="password"
        autoComplete="new-password"
        value={confirmNewPassword}
        onChange={(event) => {
          setConfirmNewPassword(event.target.value);
          if (error) setError(null);
        }}
        placeholder="再次输入"
      />

      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-inline-sm pt-inset-xs">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={loading}
        >
          取消
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          loading={loading}
          disabled={loading}
        >
          {loading
            ? "保存中"
            : buttonState === "success"
              ? "已保存"
              : buttonState === "error"
                ? "重试"
                : "保存"}
        </Button>
      </div>
    </form>
  );
}

export function ChangePasswordModal({
  open,
  onOpenChange,
  onChangePassword,
}: ChangePasswordModalProps) {
  const oldInputRef = useRef<HTMLInputElement>(null);

  return (
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title="修改主密码"
      initialFocusRef={oldInputRef}
    >
      <ChangePasswordBody
        oldInputRef={oldInputRef}
        onClose={() => onOpenChange(false)}
        onChangePassword={onChangePassword}
      />
    </AppModal>
  );
}

export interface ResetVaultModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResetAndWipe: (confirmPhrase: string) => Promise<void>;
}

function ResetVaultBody({
  inputRef,
  onClose,
  onResetAndWipe,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onResetAndWipe: (confirmPhrase: string) => Promise<void>;
}) {
  const [confirmPhrase, setConfirmPhrase] = useState("");
  const [buttonState, setButtonState] = useState<VaultButtonState>("idle");
  const [error, setError] = useState<string | null>(null);

  const phraseMatches = confirmPhrase === "RESET";

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!phraseMatches) {
      setError("请输入 RESET");
      return;
    }

    setButtonState("loading");
    setError(null);
    try {
      await onResetAndWipe(confirmPhrase);
      setButtonState("success");
      onClose();
    } catch (err) {
      setButtonState("error");
      setError(err instanceof Error ? err.message : "重置失败，请重试");
    }
  };

  const loading = buttonState === "loading";

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="space-y-stack-lg">
      <Alert color="danger" title="将永久清空全部私密数据" />

      <Input
        ref={inputRef}
        label="输入 RESET 确认"
        value={confirmPhrase}
        onChange={(event) => {
          setConfirmPhrase(event.target.value);
          if (error) setError(null);
        }}
        placeholder="RESET"
        className="app-mono-field"
      />

      {error ? (
        <p
          role="alert"
          className="rounded-2xl border border-destructive/30 bg-destructive/10 px-inset-lg py-inset-sm text-xs text-destructive"
        >
          {error}
        </p>
      ) : null}

      <div className="flex items-center justify-end gap-inline-sm pt-inset-xs">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={loading}
        >
          取消
        </Button>
        <Button
          type="submit"
          variant="destructive"
          size="sm"
          loading={loading}
          disabled={!phraseMatches || loading}
        >
          {loading
            ? "重置中"
            : buttonState === "success"
              ? "已重置"
              : buttonState === "error"
                ? "重试"
                : "清空重置"}
        </Button>
      </div>
    </form>
  );
}

export function ResetVaultModal({
  open,
  onOpenChange,
  onResetAndWipe,
}: ResetVaultModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <AppModal
      open={open}
      onClose={() => onOpenChange(false)}
      title="重置私密空间"
      initialFocusRef={inputRef}
    >
      <ResetVaultBody
        inputRef={inputRef}
        onClose={() => onOpenChange(false)}
        onResetAndWipe={onResetAndWipe}
      />
    </AppModal>
  );
}
