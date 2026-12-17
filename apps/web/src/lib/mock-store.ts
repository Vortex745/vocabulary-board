import type {
  AppSettings,
  CategoryItem,
  PromptItem,
  SpaceKind,
  TagItem,
  TodoItem,
  WindowState,
} from "@vocabulary-board/core";
import type { BoardBridge } from "./bridge";
import {
  nextPendingTopSortOrder,
  normalizeTodoDueDate,
  normalizeTodoNote,
  normalizeTodoScope,
  normalizeTodoTitle,
  sortTodos,
} from "./todo-helpers";

function normalizeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of tags) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function replaceTagInList(
  list: readonly string[],
  oldName: string,
  newName: string,
): { next: string[]; changed: boolean } {
  const next: string[] = [];
  const seen = new Set<string>();
  let changed = false;
  const oldLower = oldName.toLowerCase();
  for (const item of list) {
    let candidate = item;
    if (item.toLowerCase() === oldLower) {
      candidate = newName;
      if (item !== newName) {
        changed = true;
      }
    }
    const key = candidate.toLowerCase();
    if (seen.has(key)) {
      changed = true;
      continue;
    }
    seen.add(key);
    next.push(candidate);
  }
  return { next, changed };
}

function removeTagFromList(
  list: readonly string[],
  target: string,
): { next: string[]; changed: boolean } {
  const targetLower = target.toLowerCase();
  const next: string[] = [];
  let changed = false;
  for (const item of list) {
    if (item.toLowerCase() === targetLower) {
      changed = true;
      continue;
    }
    next.push(item);
  }
  return { next, changed };
}

const INITIAL_CATEGORIES: CategoryItem[] = [
  {
    id: "cat-dev",
    space: "public",
    name: "编程开发",
    sortOrder: 0,
    createdAt: "2026-12-01T09:00:00Z",
    updatedAt: "2026-12-01T09:00:00Z",
  },
  {
    id: "cat-write",
    space: "public",
    name: "写作润色",
    sortOrder: 1,
    createdAt: "2026-12-01T09:05:00Z",
    updatedAt: "2026-12-01T09:05:00Z",
  },
  {
    id: "cat-product",
    space: "public",
    name: "产品与分析",
    sortOrder: 2,
    createdAt: "2026-12-01T09:10:00Z",
    updatedAt: "2026-12-01T09:10:00Z",
  },
];

const INITIAL_PROMPTS: PromptItem[] = [
  {
    id: "prompt-review",
    space: "public",
    categoryId: "cat-dev",
    title: "PR 变更深度审查",
    content:
      "请作为资深工程师审查这段改动。\n重点检查边界条件、并发安全与性能回退，并按高/中/低优先级给出可直接落地的修复建议。",
    tags: [],
    inBoard: true,
    copyCount: 18,
    lastCopiedAt: "2026-12-08T14:20:00Z",
    createdAt: "2026-12-01T10:00:00Z",
    updatedAt: "2026-12-08T14:20:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-sql-opt",
    space: "public",
    categoryId: "cat-dev",
    title: "SQL 查询索引与执行计划诊断",
    content:
      "分析以下 SQLite/PostgreSQL 查询在千万级数据量下的瓶颈，给出复合索引顺序、改写方案及验证指标。",
    tags: [],
    inBoard: true,
    copyCount: 9,
    lastCopiedAt: "2026-12-07T18:10:00Z",
    createdAt: "2026-12-02T11:30:00Z",
    updatedAt: "2026-12-07T18:10:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-polish",
    space: "public",
    categoryId: "cat-write",
    title: "中文技术文档去 AI 腔润色",
    content:
      "请将下文改写为面向一线开发者的简洁技术说明，保持技术名词与命令原样，去掉空洞修辞与连接词，每句只表达一个意思。",
    tags: [],
    inBoard: true,
    copyCount: 14,
    lastCopiedAt: "2026-12-08T10:05:00Z",
    createdAt: "2026-12-03T08:15:00Z",
    updatedAt: "2026-12-08T10:05:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-weekly",
    space: "public",
    categoryId: "cat-write",
    title: "极简周报提炼",
    content: "把下面零散工作记录压缩成 3 条结果导向的周报要点，突出交付物与阻塞项，不用废话。",
    tags: [],
    inBoard: false,
    copyCount: 6,
    lastCopiedAt: "2026-12-06T17:45:00Z",
    createdAt: "2026-12-04T09:00:00Z",
    updatedAt: "2026-12-06T17:45:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-prd",
    space: "public",
    categoryId: "cat-product",
    title: "功能范围收敛与反例推演",
    content:
      "针对这个需求，列出核心用户路径、首版必须砍掉的 3 个伪需求，以及上线后最容易出现的 2 个边界故障。",
    tags: [],
    inBoard: false,
    copyCount: 11,
    lastCopiedAt: "2026-12-05T15:00:00Z",
    createdAt: "2026-12-04T15:00:00Z",
    updatedAt: "2026-12-05T15:00:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-standup",
    space: "public",
    categoryId: null,
    title: "快速翻译为自然英语",
    content: "请将这段中文翻译成地道、克制的书面英语，用于 GitHub Issue 回复。",
    tags: [],
    inBoard: false,
    copyCount: 4,
    lastCopiedAt: "2026-12-04T12:00:00Z",
    createdAt: "2026-12-03T12:00:00Z",
    updatedAt: "2026-12-04T12:00:00Z",
    deletedAt: null,
  },
  {
    id: "prompt-trashed",
    space: "public",
    categoryId: "cat-write",
    title: "旧版邮件模板（已停用）",
    content: "您好，附上本周项目更新。",
    tags: [],
    inBoard: false,
    copyCount: 2,
    lastCopiedAt: null,
    createdAt: "2026-11-28T09:00:00Z",
    updatedAt: "2026-12-02T09:00:00Z",
    deletedAt: "2026-12-07T09:00:00Z",
  },
];

export function createMockBridge(): BoardBridge {
  let idSeq = 100;
  let categories: CategoryItem[] = INITIAL_CATEGORIES.map((item) => ({ ...item }));
  let tags: TagItem[] = [];
  let prompts: PromptItem[] = INITIAL_PROMPTS.map((item) => ({
    ...item,
    tags: [...item.tags],
  }));
  let todos: TodoItem[] = [];
  let settings: AppSettings = {
    theme: "system",
    globalHotkey: "Alt+Space",
    hideOnCopy: false,
    dataDir: "C:\\Users\\Preview\\AppData\\Roaming\\vocabulary-board",
  };

  let vaultPassword: string | null = null;
  let activeVaultToken: string | null = null;
  let windowState: WindowState = {
    boardMode: false,
    pinned: false,
  };
  let windowMaximised = false;
  let savedMaximisedBeforeBoard = false;
  const listeners = new Set<() => void>();
  const maximisedListeners = new Set<(maximised: boolean) => void>();

  const emitMaximised = (next: boolean) => {
    if (windowMaximised === next) {
      return;
    }
    windowMaximised = next;
    for (const listener of maximisedListeners) {
      listener(next);
    }
  };

  const nextId = (prefix: string) => {
    idSeq += 1;
    return `${prefix}-${idSeq}`;
  };

  const nowIso = () => new Date().toISOString();
  let todoClockMs = 0;
  const nextTodoNow = () => {
    const now = Date.now();
    todoClockMs = now > todoClockMs ? now : todoClockMs + 1;
    return new Date(todoClockMs).toISOString();
  };

  const cloneTodo = (item: TodoItem): TodoItem => ({ ...item });

  const findTodo = (id: string): TodoItem => {
    const todo = todos.find((item) => item.id === id);
    if (!todo) {
      throw new Error("待办不存在");
    }
    return todo;
  };

  const assertVaultAccess = (vaultToken: string) => {
    if (!vaultPassword) {
      throw new Error("私密空间尚未设置主密码");
    }
    if (!activeVaultToken || vaultToken !== activeVaultToken) {
      throw new Error("私密空间已锁定或会话已失效");
    }
  };

  const guardSpace = (space: SpaceKind, vaultToken: string) => {
    if (space === "vault") {
      assertVaultAccess(vaultToken);
    }
  };

  const findPrompt = (id: string, vaultToken: string): PromptItem => {
    const prompt = prompts.find((item) => item.id === id);
    if (!prompt) {
      throw new Error("提示词不存在");
    }
    guardSpace(prompt.space, vaultToken);
    return prompt;
  };

  const findCategory = (id: string, vaultToken: string): CategoryItem => {
    const cat = categories.find((item) => item.id === id);
    if (!cat) {
      throw new Error("分类不存在");
    }
    guardSpace(cat.space, vaultToken);
    return cat;
  };

  const findTag = (id: string, vaultToken: string): TagItem => {
    const tag = tags.find((item) => item.id === id);
    if (!tag) {
      throw new Error("标签不存在");
    }
    guardSpace(tag.space, vaultToken);
    return tag;
  };

  const ensureSpaceTags = (space: SpaceKind, tagNames: readonly string[]) => {
    const normalized = normalizeTags(tagNames);
    for (const name of normalized) {
      const lower = name.toLowerCase();
      if (tags.some((item) => item.space === space && item.name.toLowerCase() === lower)) {
        continue;
      }
      const now = nowIso();
      tags.push({
        id: nextId("tag"),
        space,
        name,
        createdAt: now,
        updatedAt: now,
      });
    }
  };

  const copyClipboardInBrowser = async (text: string) => {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // Non-HTTPS or headless test environments may deny Clipboard API; copy count still records cleanly.
      }
    }
  };

  return {
    mode: "preview",
    categories: {
      list: async (space, vaultToken) => {
        guardSpace(space, vaultToken);
        return categories
          .filter((item) => item.space === space)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt))
          .map((item) => ({ ...item }));
      },
      create: async (space, name, vaultToken) => {
        guardSpace(space, vaultToken);
        const trimmed = name.trim();
        if (!trimmed) {
          throw new Error("分类名称不能为空");
        }
        const siblingOrders = categories
          .filter((item) => item.space === space)
          .map((item) => item.sortOrder);
        const nextOrder = siblingOrders.length > 0 ? Math.max(...siblingOrders) + 1 : 0;
        const now = nowIso();
        const created: CategoryItem = {
          id: nextId("cat"),
          space,
          name: trimmed,
          sortOrder: nextOrder,
          createdAt: now,
          updatedAt: now,
        };
        categories.push(created);
        return { ...created };
      },
      rename: async (id, newName, vaultToken) => {
        const cat = findCategory(id, vaultToken);
        const trimmed = newName.trim();
        if (!trimmed) {
          throw new Error("分类名称不能为空");
        }
        cat.name = trimmed;
        cat.updatedAt = nowIso();
        return { ...cat };
      },
      reorder: async (space, orderedIds, vaultToken) => {
        guardSpace(space, vaultToken);
        const now = nowIso();
        const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]));
        for (const cat of categories) {
          if (cat.space === space && orderMap.has(cat.id)) {
            cat.sortOrder = orderMap.get(cat.id) ?? cat.sortOrder;
            cat.updatedAt = now;
          }
        }
      },
      delete: async (id, vaultToken) => {
        const cat = findCategory(id, vaultToken);
        const now = nowIso();
        categories = categories.filter((item) => item.id !== cat.id);
        for (const prompt of prompts) {
          if (prompt.categoryId === cat.id) {
            prompt.categoryId = null;
            prompt.updatedAt = now;
          }
        }
      },
    },
    tags: {
      list: async (space, vaultToken) => {
        guardSpace(space, vaultToken);
        return tags
          .filter((item) => item.space === space)
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
          .map((item) => ({ ...item }));
      },
      create: async (space, name, vaultToken) => {
        guardSpace(space, vaultToken);
        const trimmed = name.trim();
        if (!trimmed) {
          throw new Error("标签名称不能为空");
        }
        const lower = trimmed.toLowerCase();
        const existing = tags.find(
          (item) => item.space === space && item.name.toLowerCase() === lower,
        );
        if (existing) {
          return { ...existing };
        }
        const now = nowIso();
        const created: TagItem = {
          id: nextId("tag"),
          space,
          name: trimmed,
          createdAt: now,
          updatedAt: now,
        };
        tags.push(created);
        return { ...created };
      },
      rename: async (id, newName, vaultToken) => {
        const tag = findTag(id, vaultToken);
        const trimmed = newName.trim();
        if (!trimmed) {
          throw new Error("标签名称不能为空");
        }
        const lower = trimmed.toLowerCase();
        const collision = tags.find(
          (item) =>
            item.id !== tag.id &&
            item.space === tag.space &&
            item.name.toLowerCase() === lower,
        );
        if (collision) {
          throw new Error("标签已存在");
        }
        if (tag.name === trimmed) {
          return { ...tag };
        }
        const oldName = tag.name;
        const now = nowIso();
        tag.name = trimmed;
        tag.updatedAt = now;
        for (const prompt of prompts) {
          if (prompt.space !== tag.space) continue;
          const { next, changed } = replaceTagInList(prompt.tags, oldName, trimmed);
          if (changed) {
            prompt.tags = next;
            prompt.updatedAt = now;
          }
        }
        return { ...tag };
      },
      delete: async (id, vaultToken) => {
        const tag = findTag(id, vaultToken);
        const oldName = tag.name;
        const space = tag.space;
        const now = nowIso();
        tags = tags.filter((item) => item.id !== tag.id);
        for (const prompt of prompts) {
          if (prompt.space !== space) continue;
          const { next, changed } = removeTagFromList(prompt.tags, oldName);
          if (changed) {
            prompt.tags = next;
            prompt.updatedAt = now;
          }
        }
      },
    },
    prompts: {
      list: async (filter, vaultToken) => {
        guardSpace(filter.space, vaultToken);
        const q = filter.query.trim().toLowerCase();
        const filtered = prompts.filter((item) => {
          if (item.space !== filter.space) return false;
          if (filter.onlyTrash ? item.deletedAt === null : item.deletedAt !== null) return false;
          if (filter.onlyInBoard && !item.inBoard) return false;
          if (filter.categoryId === "uncategorized") {
            if (item.categoryId !== null) return false;
          } else if (filter.categoryId && filter.categoryId !== "all") {
            if (item.categoryId !== filter.categoryId) return false;
          }
          if (
            filter.tag &&
            !item.tags.some((t) => t.toLowerCase() === filter.tag.trim().toLowerCase())
          ) {
            return false;
          }
          if (q) {
            const haystack = [item.title, item.content, ...item.tags]
              .join("\n")
              .toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        });

        filtered.sort((a, b) => {
          if (filter.sortBy === "copyCount") {
            return b.copyCount - a.copyCount || b.updatedAt.localeCompare(a.updatedAt);
          }
          if (filter.sortBy === "createdAt") {
            return b.createdAt.localeCompare(a.createdAt);
          }
          return (
            b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt)
          );
        });

        return filtered.map((item) => ({ ...item, tags: [...item.tags] }));
      },
      create: async (input, vaultToken) => {
        guardSpace(input.space, vaultToken);
        const title = input.title.trim();
        const content = input.content.trim();
        if (!title || !content) {
          throw new Error("标题和提示词正文不能为空");
        }
        if (input.categoryId) {
          const cat = findCategory(input.categoryId, vaultToken);
          if (cat.space !== input.space) {
            throw new Error("分类与目标空间不匹配");
          }
        }
        const now = nowIso();
        const created: PromptItem = {
          id: nextId("prompt"),
          space: input.space,
          categoryId: input.categoryId,
          title,
          content: input.content,
          tags: normalizeTags(input.tags),
          inBoard: input.inBoard,
          copyCount: 0,
          lastCopiedAt: null,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };
        prompts.unshift(created);
        ensureSpaceTags(created.space, created.tags);
        return { ...created, tags: [...created.tags] };
      },
      update: async (id, input, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        const title = input.title.trim();
        const content = input.content.trim();
        if (!title || !content) {
          throw new Error("标题和提示词正文不能为空");
        }
        if (input.categoryId) {
          const cat = findCategory(input.categoryId, vaultToken);
          if (cat.space !== prompt.space) {
            throw new Error("分类与提示词空间不匹配");
          }
        }
        prompt.categoryId = input.categoryId;
        prompt.title = title;
        prompt.content = input.content;
        prompt.tags = normalizeTags(input.tags);
        prompt.inBoard = input.inBoard;
        prompt.updatedAt = nowIso();
        ensureSpaceTags(prompt.space, prompt.tags);
        return { ...prompt, tags: [...prompt.tags] };
      },
      toggleBoard: async (id, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        prompt.inBoard = !prompt.inBoard;
        prompt.updatedAt = nowIso();
        return { ...prompt, tags: [...prompt.tags] };
      },
      recordCopy: async (id, renderedText, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        if (prompt.deletedAt !== null) {
          throw new Error("回收站中的提示词不可直接复制，请先还原");
        }
        const textToCopy = renderedText || prompt.content;
        await copyClipboardInBrowser(textToCopy);
        const now = nowIso();
        prompt.copyCount += 1;
        prompt.lastCopiedAt = now;
        return { ...prompt, tags: [...prompt.tags] };
      },
      softDelete: async (id, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        if (prompt.deletedAt === null) {
          const now = nowIso();
          prompt.deletedAt = now;
          prompt.updatedAt = now;
        }
      },
      restore: async (id, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        prompt.deletedAt = null;
        prompt.updatedAt = nowIso();
      },
      permanentDelete: async (id, vaultToken) => {
        const prompt = findPrompt(id, vaultToken);
        if (prompt.deletedAt === null) {
          throw new Error("仅支持彻底删除回收站中的提示词");
        }
        prompts = prompts.filter((item) => item.id !== prompt.id);
      },
      emptyTrash: async (space, vaultToken) => {
        guardSpace(space, vaultToken);
        prompts = prompts.filter((item) => !(item.space === space && item.deletedAt !== null));
      },
      moveSpace: async (id, targetSpace, targetCategoryId, vaultToken) => {
        assertVaultAccess(vaultToken);
        const prompt = findPrompt(id, vaultToken);
        if (prompt.space === targetSpace) {
          throw new Error("提示词已在目标空间中");
        }
        if (prompt.deletedAt !== null) {
          throw new Error("回收站中的提示词不支持跨区转移，请先还原");
        }
        if (targetCategoryId) {
          const cat = findCategory(targetCategoryId, vaultToken);
          if (cat.space !== targetSpace) {
            throw new Error("目标分类与目标空间不匹配");
          }
        }
        prompt.space = targetSpace;
        prompt.categoryId = targetCategoryId;
        prompt.updatedAt = nowIso();
        ensureSpaceTags(targetSpace, prompt.tags);
        return { ...prompt, tags: [...prompt.tags] };
      },
    },
    todos: {
      list: async () => sortTodos(todos).map(cloneTodo),
      create: async (title, note, scope, dueDate) => {
        const cleanTitle = normalizeTodoTitle(title);
        const cleanNote = normalizeTodoNote(note);
        const cleanScope = normalizeTodoScope(scope);
        const cleanDueDate = normalizeTodoDueDate(cleanScope, dueDate);
        const now = nextTodoNow();
        const created: TodoItem = {
          id: nextId("todo"),
          title: cleanTitle,
          note: cleanNote,
          scope: cleanScope,
          dueDate: cleanDueDate,
          completed: false,
          sortOrder: nextPendingTopSortOrder(todos, cleanScope),
          createdAt: now,
          updatedAt: now,
          completedAt: null,
        };
        todos.push(created);
        return cloneTodo(created);
      },
      update: async (id, title, note, scope, dueDate) => {
        const todo = findTodo(id);
        const cleanTitle = normalizeTodoTitle(title);
        const cleanNote = normalizeTodoNote(note);
        const cleanScope = normalizeTodoScope(scope);
        const cleanDueDate = normalizeTodoDueDate(cleanScope, dueDate);
        if (todo.scope !== cleanScope && !todo.completed) {
          todo.sortOrder = nextPendingTopSortOrder(todos, cleanScope);
        }
        todo.title = cleanTitle;
        todo.note = cleanNote;
        todo.scope = cleanScope;
        todo.dueDate = cleanDueDate;
        todo.updatedAt = nextTodoNow();
        return cloneTodo(todo);
      },
      setCompleted: async (id, completed) => {
        const todo = findTodo(id);
        if (todo.completed === completed) {
          return cloneTodo(todo);
        }
        const now = nextTodoNow();
        if (completed) {
          todo.completed = true;
          todo.completedAt = now;
          todo.updatedAt = now;
        } else {
          todo.completed = false;
          todo.completedAt = null;
          todo.sortOrder = nextPendingTopSortOrder(todos, todo.scope);
          todo.updatedAt = now;
        }
        return cloneTodo(todo);
      },
      reorder: async (scope, orderedIds) => {
        const cleanScope = normalizeTodoScope(scope);
        const pendingIds = todos
          .filter((item) => !item.completed && item.scope === cleanScope)
          .map((item) => item.id);
        const pendingSet = new Set(pendingIds);
        const seen = new Set<string>();
        const normalized: string[] = [];
        for (const raw of orderedIds) {
          const id = raw.trim();
          if (!id) {
            throw new Error("待办 id 不能为空");
          }
          if (seen.has(id)) {
            throw new Error("排序列表包含重复待办");
          }
          if (!pendingSet.has(id)) {
            throw new Error("排序列表包含无效待办");
          }
          seen.add(id);
          normalized.push(id);
        }
        if (seen.size !== pendingSet.size) {
          throw new Error("排序列表缺少未完成待办");
        }
        if (normalized.length === 0) {
          return;
        }
        const now = nextTodoNow();
        for (let index = 0; index < normalized.length; index += 1) {
          const id = normalized[index];
          if (id === undefined) continue;
          const todo = todos.find((item) => item.id === id);
          if (todo) {
            todo.sortOrder = index;
            todo.updatedAt = now;
          }
        }
      },
      delete: async (id) => {
        const todo = findTodo(id);
        todos = todos.filter((item) => item.id !== todo.id);
      },
      clearCompleted: async (scope) => {
        const cleanScope = normalizeTodoScope(scope);
        const before = todos.length;
        todos = todos.filter(
          (item) => !(item.completed && item.scope === cleanScope),
        );
        return before - todos.length;
      },
    },
    vault: {
      status: async () => ({
        initialized: vaultPassword !== null,
        unlocked: activeVaultToken !== null,
      }),
      setup: async (password) => {
        if (vaultPassword !== null) {
          throw new Error("私密空间已设置主密码");
        }
        if (password.trim().length < 4) {
          throw new Error("主密码至少需要 4 个字符");
        }
        vaultPassword = password;
        activeVaultToken = nextId("mock-jwt");
        if (!categories.some((item) => item.space === "vault")) {
          const now = nowIso();
          categories.push({
            id: nextId("cat-vault"),
            space: "vault",
            name: "隐私凭证",
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          });
        }
        return { token: activeVaultToken };
      },
      unlock: async (password) => {
        if (vaultPassword === null) {
          throw new Error("私密空间尚未初始化");
        }
        if (password !== vaultPassword) {
          throw new Error("主密码错误");
        }
        activeVaultToken = nextId("mock-jwt");
        return { token: activeVaultToken };
      },
      lock: async () => {
        activeVaultToken = null;
        for (const listener of listeners) {
          listener();
        }
      },
      changePassword: async (oldPassword, newPassword, vaultToken) => {
        assertVaultAccess(vaultToken);
        if (oldPassword !== vaultPassword) {
          throw new Error("原密码不正确");
        }
        if (newPassword.trim().length < 4) {
          throw new Error("新密码至少需要 4 个字符");
        }
        vaultPassword = newPassword;
      },
      resetAndWipe: async (confirmPhrase) => {
        if (confirmPhrase !== "RESET") {
          throw new Error("请输入准确的确认词 RESET");
        }
        prompts = prompts.filter((item) => item.space !== "vault");
        categories = categories.filter((item) => item.space !== "vault");
        tags = tags.filter((item) => item.space !== "vault");
        vaultPassword = null;
        activeVaultToken = null;
        for (const listener of listeners) {
          listener();
        }
      },
    },
    settings: {
      get: async () => ({ ...settings }),
      update: async (patch) => {
        if (patch.globalHotkey !== undefined && !patch.globalHotkey.trim()) {
          throw new Error("全局快捷键不能为空");
        }
        settings = {
          ...settings,
          ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
          ...(patch.globalHotkey !== undefined
            ? { globalHotkey: patch.globalHotkey.trim() }
            : {}),
          ...(patch.hideOnCopy !== undefined ? { hideOnCopy: patch.hideOnCopy } : {}),
        };
        return { ...settings };
      },
      openDataDir: async () => {},
    },
    window: {
      getState: async () => ({ ...windowState }),
      enterBoardMode: async () => {
        if (!windowState.boardMode) {
          savedMaximisedBeforeBoard = windowMaximised;
          emitMaximised(false);
          windowState = { boardMode: true, pinned: false };
        }
        return { ...windowState };
      },
      exitBoardMode: async () => {
        if (windowState.boardMode) {
          windowState = { boardMode: false, pinned: false };
          const restoreMaximised = savedMaximisedBeforeBoard;
          savedMaximisedBeforeBoard = false;
          if (restoreMaximised) {
            emitMaximised(true);
          }
        }
        return { ...windowState };
      },
      setBoardPinned: async (pinned) => {
        if (!windowState.boardMode) {
          return { ...windowState };
        }
        windowState = { ...windowState, pinned };
        return { ...windowState };
      },
      minimise: async () => {},
      toggleMaximise: async () => {
        emitMaximised(!windowMaximised);
        return windowMaximised;
      },
      isMaximised: async () => windowMaximised,
      close: async () => {},
      syncTheme: async () => {},
      showMain: async () => {},
      toggleBoardModeFromTray: async () => {},
      hideTrayMenu: async () => {},
      quitApp: async () => {},
    },
    subscribeVaultLocked: (handler) => {
      listeners.add(handler);
      return () => {
        listeners.delete(handler);
      };
    },
    subscribeHotkeyConflict: () => () => {},
    subscribeToggleBoardMode: () => () => {},
    subscribeWindowMaximised: (handler) => {
      maximisedListeners.add(handler);
      return () => {
        maximisedListeners.delete(handler);
      };
    },
    subscribeTrayRefresh: () => () => {},
    subscribeThemeChanged: () => () => {},
  };
}
