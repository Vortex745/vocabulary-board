import { always, eventually, extract, registerCustomAction } from "@antithesishq/bombadil";
import { actions } from "@antithesishq/bombadil/browser";

export * from "@antithesishq/bombadil/browser/defaults";

const snapshot = extract((state) => {
  const doc = state.document;
  const win = state.window;

  const accessibleName = (el: Element): string => {
    const ariaLabel = el.getAttribute("aria-label");
    if (ariaLabel && ariaLabel.trim()) {
      return ariaLabel.trim();
    }
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => doc.getElementById(id)?.textContent?.trim() ?? "")
        .join(" ")
        .trim();
      if (text) {
        return text;
      }
    }
    const labels = (el as HTMLInputElement).labels;
    if (labels && labels.length > 0) {
      const text = Array.from(labels)
        .map((label) => label.textContent?.trim() ?? "")
        .join(" ")
        .trim();
      if (text) {
        return text;
      }
    }
    if (el.id) {
      const label = doc.querySelector(`label[for="${el.id}"]`);
      if (label && label.textContent?.trim()) {
        return label.textContent.trim();
      }
    }
    return "";
  };

  const isVisible = (el: Element): boolean => {
    if (el.closest('[aria-hidden="true"]')) {
      return false;
    }
    const style = win.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  };

  const controlSelector =
    'button, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="combobox"], [role="menuitem"], [role="option"], input:not([type="hidden"]), textarea, select, a[href]';

  const unnamedControls: Array<Record<string, string>> = [];
  for (const el of Array.from(doc.querySelectorAll(controlSelector))) {
    if (!isVisible(el)) {
      continue;
    }
    let name = accessibleName(el);
    if (!name) {
      const role = el.getAttribute("role");
      const tag = el.tagName;
      const textNamed =
        tag === "BUTTON" ||
        tag === "A" ||
        role === "button" ||
        role === "tab" ||
        role === "menuitem" ||
        role === "option";
      if (textNamed) {
        name = (el.textContent ?? "").trim();
      }
    }
    if (!name) {
      unnamedControls.push({
        tag: el.tagName,
        role: el.getAttribute("role") ?? "",
        placeholder: el.getAttribute("placeholder") ?? "",
        text: (el.textContent ?? "").trim().slice(0, 24),
      });
    }
  }

  const dialogs = Array.from(
    doc.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
  ).map((dialog) => {
    const labelledBy = dialog.getAttribute("aria-labelledby");
    const title =
      accessibleName(dialog) ||
      (labelledBy
        ? doc.getElementById(labelledBy)?.textContent?.trim() ?? ""
        : "") ||
      dialog.querySelector("h1, h2, h3")?.textContent?.trim() ||
      "";
    const buttonNames = Array.from(dialog.querySelectorAll("button")).map(
      (button) =>
        accessibleName(button) || (button.textContent ?? "").trim(),
    );
    const closable = buttonNames.some((name) =>
      /关闭|取消|继续|放弃|Close/.test(name),
    );
    return { title, closable };
  });

  const main = doc.querySelector("main");
  const gridRegion = doc.querySelector(
    '[role="region"][aria-label="提示词卡片网格"]',
  );
  const cards = main ? main.querySelectorAll(".app-prompt-card").length : 0;
  let displayedCount: number | null = null;
  if (main) {
    const heading = main.querySelector("h2");
    const countEl = heading?.nextElementSibling;
    const parsed = Number.parseInt(
      (countEl?.textContent ?? "").replace(/[^\d]/g, ""),
      10,
    );
    if (Number.isFinite(parsed)) {
      displayedCount = parsed;
    }
  }

  const glassViolations: Array<Record<string, string>> = [];
  if (doc.body) {
    for (const el of Array.from(doc.body.querySelectorAll("*"))) {
      const style = win.getComputedStyle(el);
      const filter =
        style.getPropertyValue("backdrop-filter") ||
        style.getPropertyValue("-webkit-backdrop-filter");
      if (!filter || filter === "none") {
        continue;
      }
      const allowed = el.closest(
        '[data-surface="glass"], .app-glass-modal, .app-modal, .app-drawer-panel, .app-toaster',
      );
      if (!allowed) {
        glassViolations.push({
          tag: el.tagName,
          className: (el.getAttribute("class") ?? "").slice(0, 60),
        });
      }
    }
  }

  const nonBluePrimaryButtons: Array<Record<string, string>> = [];
  for (const el of Array.from(
    doc.querySelectorAll('button[class*="button--primary"]'),
  )) {
    if (!isVisible(el)) {
      continue;
    }
    const bg = win.getComputedStyle(el).backgroundColor;
    const match = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    if (!match) {
      continue;
    }
    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    if (!(b > r + 40 && b > g + 40)) {
      nonBluePrimaryButtons.push({
        text: (el.textContent ?? "").trim().slice(0, 24),
        bg,
      });
    }
  }

  const toastGlassViolations: Array<Record<string, string>> = [];
  for (const el of Array.from(
    doc.querySelectorAll('.app-toaster > li, section[aria-label^="通知消息"] ol > li'),
  )) {
    if (!isVisible(el)) {
      continue;
    }
    const style = win.getComputedStyle(el);
    const filter =
      style.getPropertyValue("backdrop-filter") ||
      style.getPropertyValue("-webkit-backdrop-filter");
    if (!filter || !filter.includes("blur")) {
      toastGlassViolations.push({
        text: (el.textContent ?? "").trim().slice(0, 24),
        type: el.getAttribute("data-type") ?? "",
        bg: style.backgroundColor,
      });
    }
  }

  const resourceOrigins = Array.from(
    win.performance?.getEntriesByType("resource") ?? [],
  )
    .map((entry) => {
      try {
        return new URL(entry.name).origin;
      } catch {
        return "";
      }
    })
    .filter((origin) => origin && origin !== win.location.origin);

  return {
    bodyText: (doc.body?.innerText ?? "").trim().slice(0, 400),
    hasAppRoot: Boolean(
      doc.querySelector("main") ||
        doc.querySelector('[role="menu"]') ||
        doc.querySelector("#root"),
    ),
    overflow:
      Math.max(
        doc.documentElement?.scrollWidth ?? 0,
        doc.body?.scrollWidth ?? 0,
      ) >
      win.innerWidth + 1,
    dialogs,
    unnamedControls,
    cardsInGrid: gridRegion ? cards : 0,
    displayedCount,
    hasPromptGrid: Boolean(gridRegion),
    glassViolations,
    nonBluePrimaryButtons,
    toastGlassViolations,
    externalResourceOrigins: resourceOrigins,
    themeControlPresent: Boolean(
      doc.querySelector('button[aria-label^="切换主题"]'),
    ),
    boardModePresent: Boolean(
      doc.querySelector('button[aria-label="退出看板模式"]'),
    ),
    trayMenuPresent: Boolean(doc.querySelector('[role="menu"]')),
    hasTodoHeading: Boolean(
      main && /待办/.test(main.querySelector("h2")?.textContent ?? ""),
    ),
    hasSettingsDialog: dialogs.some((dialog) =>
      /设置|开启私密空间|解锁私密空间|修改主密码|重置私密空间/.test(
        dialog.title,
      ),
    ),
  };
});

export const app_renders_content = always(() => {
  const snap = snapshot.current;
  if (!snap.hasAppRoot) {
    return true;
  }
  return snap.bodyText.length > 0;
});

export const app_mounts = eventually(
  () => snapshot.current.hasAppRoot && snapshot.current.bodyText.length > 0,
).within(5, "seconds");

export const no_horizontal_overflow = always(
  () => !snapshot.current.overflow,
);

export const dialogs_are_closable = always(() =>
  snapshot.current.dialogs.every((dialog) => dialog.closable),
);

export const dialogs_have_accessible_name = always(() =>
  snapshot.current.dialogs.every(
    (dialog) => dialog.title.trim().length > 0,
  ),
);

export const interactive_controls_have_accessible_names = always(
  () => snapshot.current.unnamedControls.length === 0,
);

export const prompt_list_matches_displayed_count = always(() => {
  const snap = snapshot.current;
  if (!snap.hasPromptGrid || snap.cardsInGrid === 0) {
    return true;
  }
  return snap.displayedCount === null || snap.cardsInGrid === snap.displayedCount;
});

export const glass_is_scoped_to_dialog_sidebar_tray = always(
  () => snapshot.current.glassViolations.length === 0,
);

export const all_toasts_use_glass = always(
  () => snapshot.current.toastGlassViolations.length === 0,
);

export const primary_buttons_use_blue_accent = always(
  () => snapshot.current.nonBluePrimaryButtons.length === 0,
);

export const no_external_network_resources = always(
  () => snapshot.current.externalResourceOrigins.length === 0,
);

export const theme_control_is_available = always(() => {
  const snap = snapshot.current;
  if (!snap.hasAppRoot || snap.trayMenuPresent || snap.boardModePresent) {
    return true;
  }
  return snap.themeControlPresent;
});

/* ------------------------------- actions -------------------------------- */

const closeDialogs = registerCustomAction(
  "closeDialogs",
  async (document, window) => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const dialog = document.querySelector(
        '[role="dialog"], [role="alertdialog"]',
      );
      if (!dialog) {
        return;
      }
      const button = Array.from(dialog.querySelectorAll("button")).find(
        (candidate) =>
          /关闭|取消|继续|放弃|Close/.test(
            candidate.getAttribute("aria-label") ??
              candidate.textContent ??
              "",
          ),
      ) as HTMLButtonElement | undefined;
      if (!button) {
        return;
      }
      button.click();
      await new Promise((resolve) => window.setTimeout(resolve, 80));
    }
  },
);

const toggleThemeAndVerify = registerCustomAction(
  "toggleThemeAndVerify",
  async (document, window) => {
    const button = document.querySelector(
      'button[aria-label^="切换主题"]',
    ) as HTMLButtonElement | null;
    if (!button) {
      return;
    }
    const beforeDark = document.documentElement.classList.contains("dark");
    const beforeBg = window.getComputedStyle(document.body).backgroundColor;
    button.click();
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    const afterDark = document.documentElement.classList.contains("dark");
    const afterBg = window.getComputedStyle(document.body).backgroundColor;
    if (afterDark === beforeDark) {
      throw new Error("Theme toggle did not change effective appearance");
    }
    if (afterBg === beforeBg) {
      throw new Error("Theme toggle did not change page background");
    }
  },
);

const openSettingsAndClose = registerCustomAction(
  "openSettingsAndClose",
  async (document, window) => {
    const button = document.querySelector(
      'button[aria-label="打开设置"]',
    ) as HTMLButtonElement | null;
    if (!button || document.querySelector('[role="dialog"]')) {
      return;
    }
    button.click();
    await new Promise((resolve) => window.setTimeout(resolve, 140));
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) {
      throw new Error("Settings dialog did not open");
    }
    const close = Array.from(dialog.querySelectorAll("button")).find(
      (candidate) =>
        /关闭|取消|Close/.test(
          candidate.getAttribute("aria-label") ??
            candidate.textContent ??
            "",
        ),
    ) as HTMLButtonElement | undefined;
    if (!close) {
      throw new Error("Settings dialog has no close control");
    }
    close.click();
    await new Promise((resolve) => window.setTimeout(resolve, 140));
    if (document.querySelector('[role="dialog"]')) {
      throw new Error("Settings dialog did not close");
    }
  },
);

const createEditAndDeletePrompt = registerCustomAction(
  "createEditAndDeletePrompt",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const newButton = Array.from(
      document.querySelectorAll("main button"),
    ).find((button) => (button.textContent ?? "").trim() === "新建") as
      | HTMLButtonElement
      | undefined;
    if (!newButton) {
      return;
    }
    const setValue = (
      element: HTMLInputElement | HTMLTextAreaElement,
      value: string,
    ) => {
      const proto =
        element instanceof window.HTMLTextAreaElement
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter?.call(element, value);
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    };

    newButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 160));
    const createDialog = document.querySelector('[role="dialog"]');
    if (!createDialog) {
      return;
    }
    const titleInput = createDialog.querySelector(
      'input[placeholder="标题"]',
    ) as HTMLInputElement | null;
    const contentInput = createDialog.querySelector(
      "textarea",
    ) as HTMLTextAreaElement | null;
    if (!titleInput || !contentInput) {
      return;
    }
    const title = "Bombadil 自动化提示词";
    setValue(titleInput, title);
    setValue(contentInput, "用于属性测试的内容 {{topic}}");
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    const submit = Array.from(
      createDialog.querySelectorAll("button"),
    ).find((button) => (button.textContent ?? "").trim() === "创建") as
      | HTMLButtonElement
      | undefined;
    if (!submit) {
      return;
    }
    submit.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    if (document.querySelector('[role="dialog"]')) {
      throw new Error("Prompt editor did not close after create");
    }

    const cardTitle = Array.from(
      document.querySelectorAll("main button"),
    ).find(
      (button) => (button.textContent ?? "").trim() === title,
    ) as HTMLButtonElement | undefined;
    if (!cardTitle) {
      throw new Error("Created prompt card was not found");
    }
    cardTitle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    const editDialog = document.querySelector('[role="dialog"]');
    if (!editDialog) {
      throw new Error("Prompt editor did not open for edit");
    }
    const editTitle = editDialog.querySelector(
      'input[placeholder="标题"]',
    ) as HTMLInputElement | null;
    if (editTitle) {
      setValue(editTitle, `${title} 已编辑`);
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }
    const save = Array.from(editDialog.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "保存",
    ) as HTMLButtonElement | undefined;
    save?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    if (document.querySelector('[role="dialog"]')) {
      throw new Error("Prompt editor did not close after save");
    }

    const editedTitle = Array.from(
      document.querySelectorAll("main button"),
    ).find(
      (button) => (button.textContent ?? "").trim() === `${title} 已编辑`,
    ) as HTMLButtonElement | undefined;
    if (!editedTitle) {
      throw new Error("Edited prompt title was not rendered");
    }
    editedTitle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    const deleteDialog = document.querySelector('[role="dialog"]');
    const deleteButton = Array.from(
      deleteDialog?.querySelectorAll("button") ?? [],
    ).find((button) => (button.textContent ?? "").trim() === "删除") as
      | HTMLButtonElement
      | undefined;
    deleteButton?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
  },
);

const switchCategory = registerCustomAction(
  "switchCategory",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const section = document.querySelector('aside section[aria-label="分类"]');
    const buttons = Array.from(section?.querySelectorAll("button") ?? []).filter(
      (button) => !button.hasAttribute("aria-label"),
    ) as HTMLButtonElement[];
    if (buttons.length === 0) {
      return;
    }
    const target = buttons[buttons.length % 2 === 0 ? 0 : 1] ?? buttons[0]!;
    const label = (target.textContent ?? "").trim();
    target.click();
    await new Promise((resolve) => window.setTimeout(resolve, 160));
    const heading = document.querySelector("main h2")?.textContent?.trim() ?? "";
    if (label && heading && heading !== label) {
      throw new Error(
        `Category view title mismatch: clicked ${label}, heading ${heading}`,
      );
    }
  },
);

const toggleBoardFlag = registerCustomAction(
  "toggleBoardFlag",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const toggle = document.querySelector(
      'main .app-prompt-card input[role="switch"]',
    ) as HTMLInputElement | null;
    if (!toggle) {
      return;
    }
    const before = toggle.checked;
    toggle.click();
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    if (toggle.checked === before) {
      throw new Error("Board switch did not toggle");
    }
  },
);

const todoAddEditDelete = registerCustomAction(
  "todoAddEditDelete",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const todoNav = Array.from(document.querySelectorAll("aside button")).find(
      (button) => (button.textContent ?? "").includes("待办"),
    ) as HTMLButtonElement | undefined;
    todoNav?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 160));
    const input = document.querySelector(
      'input[aria-label="添加待办标题"]',
    ) as HTMLInputElement | null;
    if (!input) {
      return;
    }
    const setValue = (element: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(element, value);
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    };
    const title = "Bombadil 待办项";
    setValue(input, title);
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    input.form?.requestSubmit();
    await new Promise((resolve) => window.setTimeout(resolve, 220));
    const row = Array.from(
      document.querySelectorAll('main [role="listitem"]'),
    ).find((item) => (item.textContent ?? "").includes(title));
    if (!row) {
      throw new Error("Todo row was not created");
    }
    const edit = row.querySelector(
      '[data-todo-action="edit"]',
    ) as HTMLButtonElement | null;
    edit?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) {
      throw new Error("Todo edit dialog did not open");
    }
    const titleInput = dialog.querySelector(
      'input[placeholder="标题"]',
    ) as HTMLInputElement | null;
    const edited = `${title} 已改`;
    if (titleInput) {
      setValue(titleInput, edited);
      await new Promise((resolve) => window.setTimeout(resolve, 60));
    }
    const save = Array.from(dialog.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "保存",
    ) as HTMLButtonElement | undefined;
    save?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    if (document.querySelector('[role="dialog"]')) {
      throw new Error("Todo edit dialog did not close after save");
    }
    const editedRow = Array.from(
      document.querySelectorAll('main [role="listitem"]'),
    ).find((item) => (item.textContent ?? "").includes(edited));
    if (!editedRow) {
      throw new Error("Todo row edit was not rendered");
    }
    const remove = editedRow.querySelector(
      '[data-todo-action="delete"]',
    ) as HTMLButtonElement | null;
    remove?.click();
    await new Promise((resolve) => window.setTimeout(resolve, 240));
    const stillThere = Array.from(
      document.querySelectorAll('main [role="listitem"]'),
    ).some((item) => (item.textContent ?? "").includes(edited));
    if (stillThere) {
      throw new Error("Todo row was not deleted");
    }
  },
);

const vaultSetupLockUnlock = registerCustomAction(
  "vaultSetupLockUnlock",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const setValue = (element: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(element, value);
      element.dispatchEvent(new window.Event("input", { bubbles: true }));
    };
    const clickButtonByText = (root: ParentNode, text: string) => {
      const button = Array.from(root.querySelectorAll("button")).find(
        (candidate) => (candidate.textContent ?? "").trim() === text,
      ) as HTMLButtonElement | undefined;
      button?.click();
      return Boolean(button);
    };

    const setupButton = Array.from(
      document.querySelectorAll("aside button"),
    ).find((button) => (button.textContent ?? "").trim() === "开启") as
      | HTMLButtonElement
      | undefined;
    if (setupButton) {
      setupButton.click();
      await new Promise((resolve) => window.setTimeout(resolve, 160));
      const dialog = document.querySelector('[role="dialog"]');
      if (!dialog) {
        throw new Error("Vault setup dialog did not open");
      }
      const inputs = Array.from(
        dialog.querySelectorAll('input[type="password"], input[type="text"]'),
      ) as HTMLInputElement[];
      if (inputs.length < 2) {
        return;
      }
      setValue(inputs[0]!, "bombadil-pass");
      setValue(inputs[1]!, "bombadil-pass");
      await new Promise((resolve) => window.setTimeout(resolve, 80));
      clickButtonByText(dialog, "开启");
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      if (document.querySelector('[role="dialog"]')) {
        throw new Error("Vault setup dialog did not close");
      }
    }

    const lockButton = document.querySelector(
      'button[aria-label="锁定私密空间"]',
    ) as HTMLButtonElement | null;
    if (lockButton) {
      lockButton.click();
      await new Promise((resolve) => window.setTimeout(resolve, 240));
    }

    const unlockButton = document.querySelector(
      'button[aria-label="解锁私密空间"]',
    ) as HTMLButtonElement | null;
    if (!unlockButton) {
      return;
    }
    unlockButton.click();
    await new Promise((resolve) => window.setTimeout(resolve, 160));
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) {
      throw new Error("Vault unlock dialog did not open");
    }
    const input = dialog.querySelector(
      'input[type="password"], input[type="text"]',
    ) as HTMLInputElement | null;
    if (!input) {
      return;
    }
    setValue(input, "bombadil-pass");
    await new Promise((resolve) => window.setTimeout(resolve, 80));
    clickButtonByText(dialog, "解锁");
    await new Promise((resolve) => window.setTimeout(resolve, 300));
    if (document.querySelector('[role="dialog"]')) {
      throw new Error("Vault unlock dialog did not close");
    }
    if (
      document.querySelector('main h2') &&
      /待办|回收站|全部/.test(document.querySelector("main h2")?.textContent ?? "")
    ) {
      // Unlocked successfully and returned to the workspace.
    } else {
      throw new Error("Vault unlock did not restore workspace content");
    }
  },
);

const boardModeRoundTrip = registerCustomAction(
  "boardModeRoundTrip",
  async (document, window) => {
    if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
      return;
    }
    const enter = document.querySelector(
      'button[aria-label="进入看板模式"]',
    ) as HTMLButtonElement | null;
    if (!enter) {
      return;
    }
    enter.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    const exit = document.querySelector(
      'button[aria-label="退出看板模式"]',
    ) as HTMLButtonElement | null;
    if (!exit) {
      throw new Error("Board mode did not expose an exit control");
    }
    exit.click();
    await new Promise((resolve) => window.setTimeout(resolve, 260));
    if (!document.querySelector('main')) {
      throw new Error("Exiting board mode did not restore the workspace");
    }
  },
);

export const appActions = actions(() => [
  closeDialogs(),
  toggleThemeAndVerify(),
  openSettingsAndClose(),
  createEditAndDeletePrompt(),
  switchCategory(),
  toggleBoardFlag(),
  todoAddEditDelete(),
  vaultSetupLockUnlock(),
  boardModeRoundTrip(),
]);
