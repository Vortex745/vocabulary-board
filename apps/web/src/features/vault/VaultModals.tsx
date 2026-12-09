import { useRef, useState, type FormEvent, type RefObject } from "react";
import {
  Alert,
  AlertContent,
  AlertIcon,
  AlertTitle,
  AppIcon,
  Button,
  Dialog,
  DialogContent,
  Input,
  StatefulButton,
  type ButtonState,
} from "@vocabulary-board/ui";
import { Eye, EyeOff } from "kubai-icons-react/line";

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
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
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

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
    >
      <Alert variant="warning">
        <AlertIcon />
        <AlertContent>
          <AlertTitle>主密码不可找回</AlertTitle>
        </AlertContent>
      </Alert>

      <Input
        ref={firstInputRef}
        label="主密码"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={password}
        onChange={(nextValue) => {
          setPassword(nextValue);
          if (error) setError(null);
        }}
        placeholder="至少 4 位"
        rightIcon={
          <button
            type="button"
            aria-label={showPassword ? "隐藏密码" : "显示密码"}
            onClick={() => setShowPassword((prev) => !prev)}
            className="rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <AppIcon
              icon={showPassword ? EyeOff : Eye}
              size={16}
              className="size-4"
            />
          </button>
        }
      />

      <Input
        label="确认密码"
        type={showPassword ? "text" : "password"}
        autoComplete="new-password"
        value={confirmPassword}
        onChange={(nextValue) => {
          setConfirmPassword(nextValue);
          if (error) setError(null);
        }}
        placeholder="再次输入"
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
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={buttonState === "loading"}
        >
          取消
        </Button>
        <StatefulButton
          type="submit"
          variant="primary"
          size="sm"
          state={buttonState}
          loadingText="开启中"
          successText="已开启"
          errorText="重试"
        >
          开启
        </StatefulButton>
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="开启私密空间"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          firstInputRef.current?.focus({ preventScroll: true });
        }}
      >
        <SetupVaultBody
          firstInputRef={firstInputRef}
          onClose={() => onOpenChange(false)}
          onSetup={onSetup}
        />
      </DialogContent>
    </Dialog>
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
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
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

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
    >
      <Input
        ref={inputRef}
        label="主密码"
        type={showPassword ? "text" : "password"}
        autoComplete="current-password"
        value={password}
        onChange={(nextValue) => {
          setPassword(nextValue);
          if (error) setError(null);
        }}
        error={error ?? undefined}
        placeholder="输入主密码"
        rightIcon={
          <button
            type="button"
            aria-label={showPassword ? "隐藏密码" : "显示密码"}
            onClick={() => setShowPassword((prev) => !prev)}
            className="rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <AppIcon
              icon={showPassword ? EyeOff : Eye}
              size={16}
              className="size-4"
            />
          </button>
        }
      />

      <div className="flex items-center justify-between gap-2 pt-1">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onClose();
            onForgotPassword();
          }}
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          忘记密码
        </Button>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={buttonState === "loading"}
          >
            取消
          </Button>
          <StatefulButton
            type="submit"
            variant="primary"
            size="sm"
            state={buttonState}
            loadingText="解锁中"
            successText="已解锁"
            errorText="重试"
          >
            解锁
          </StatefulButton>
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="解锁私密空间"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <UnlockVaultBody
          inputRef={inputRef}
          onClose={() => onOpenChange(false)}
          onUnlock={onUnlock}
          onForgotPassword={onForgotPassword}
        />
      </DialogContent>
    </Dialog>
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
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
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

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
    >
      <Input
        ref={oldInputRef}
        label="原密码"
        type="password"
        autoComplete="current-password"
        value={oldPassword}
        onChange={(nextValue) => {
          setOldPassword(nextValue);
          if (error) setError(null);
        }}
        placeholder="输入原密码"
      />

      <Input
        label="新密码"
        type="password"
        autoComplete="new-password"
        value={newPassword}
        onChange={(nextValue) => {
          setNewPassword(nextValue);
          if (error) setError(null);
        }}
        placeholder="至少 4 位"
      />

      <Input
        label="确认新密码"
        type="password"
        autoComplete="new-password"
        value={confirmNewPassword}
        onChange={(nextValue) => {
          setConfirmNewPassword(nextValue);
          if (error) setError(null);
        }}
        placeholder="再次输入"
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
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={buttonState === "loading"}
        >
          取消
        </Button>
        <StatefulButton
          type="submit"
          variant="primary"
          size="sm"
          state={buttonState}
          loadingText="保存中"
          successText="已保存"
          errorText="重试"
        >
          保存
        </StatefulButton>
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="修改主密码"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          oldInputRef.current?.focus({ preventScroll: true });
        }}
      >
        <ChangePasswordBody
          oldInputRef={oldInputRef}
          onClose={() => onOpenChange(false)}
          onChangePassword={onChangePassword}
        />
      </DialogContent>
    </Dialog>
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
  const [buttonState, setButtonState] = useState<ButtonState>("idle");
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

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="space-y-4"
    >
      <Alert variant="destructive">
        <AlertIcon />
        <AlertContent>
          <AlertTitle>将永久清空全部私密数据</AlertTitle>
        </AlertContent>
      </Alert>

      <Input
        ref={inputRef}
        label="输入 RESET 确认"
        value={confirmPhrase}
        onChange={(nextValue) => {
          setConfirmPhrase(nextValue);
          if (error) setError(null);
        }}
        placeholder="RESET"
        classNames={{
          input: "font-mono",
        }}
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
          type="button"
          variant="secondary"
          size="sm"
          onClick={onClose}
          disabled={buttonState === "loading"}
        >
          取消
        </Button>
        <StatefulButton
          type="submit"
          variant="primary"
          size="sm"
          state={buttonState}
          disabled={!phraseMatches}
          loadingText="重置中"
          successText="已重置"
          errorText="重试"
          className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
        >
          清空重置
        </StatefulButton>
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
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="重置私密空间"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <ResetVaultBody
          inputRef={inputRef}
          onClose={() => onOpenChange(false)}
          onResetAndWipe={onResetAndWipe}
        />
      </DialogContent>
    </Dialog>
  );
}
