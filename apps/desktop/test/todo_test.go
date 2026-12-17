package test

import (
	"bufio"
	"database/sql"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/repo"
	"vocabulary-board/desktop/internal/service"
	"vocabulary-board/desktop/internal/telemetry"
)

const legacySchemaSQL = `
CREATE TABLE categories (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	name TEXT NOT NULL,
	name_nonce BLOB,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE tags (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	name TEXT NOT NULL,
	name_nonce BLOB,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE prompts (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	tags_json TEXT NOT NULL DEFAULT '[]',
	payload_ciphertext BLOB,
	payload_nonce BLOB,
	copy_count INTEGER NOT NULL DEFAULT 0,
	last_copied_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	deleted_at TEXT
);

CREATE TABLE vault_meta (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	kdf_salt BLOB NOT NULL,
	kdf_time INTEGER NOT NULL,
	kdf_memory INTEGER NOT NULL,
	kdf_threads INTEGER NOT NULL,
	wrapped_dek BLOB NOT NULL,
	wrapped_dek_nonce BLOB NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

INSERT INTO categories (id, space, name, sort_order, created_at, updated_at)
VALUES ('legacy-cat', 'public', '旧分类', 0, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');

INSERT INTO prompts (
	id, space, category_id, title, content, tags_json, copy_count,
	last_copied_at, created_at, updated_at, deleted_at
) VALUES (
	'legacy-prompt', 'public', 'legacy-cat', '旧提示词标题', '旧提示词正文', '["旧标签"]', 7,
	'2026-12-02T00:00:00Z', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', NULL
);

INSERT INTO app_settings (key, value, updated_at)
VALUES ('theme', 'dark', '2026-12-01T00:00:00Z');
`

func TestTodoLegacyDatabaseUpgradeAndReopenPersistence(t *testing.T) {
	ctx := t.Context()
	dataDir := t.TempDir()
	dbPath := filepath.Join(dataDir, "prompts.db")

	// 1. Build a legacy database with existing user data and no todos table/in_board column.
	legacyDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}
	if _, err := legacyDB.Exec(legacySchemaSQL); err != nil {
		_ = legacyDB.Close()
		t.Fatalf("create legacy schema: %v", err)
	}
	if err := legacyDB.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	// 2. Open with the current store: new todos table must be created without touching old data.
	store, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("open upgraded store: %v", err)
	}
	var todoTable string
	if err := store.DB().QueryRow(
		`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'todos'`,
	).Scan(&todoTable); err != nil {
		_ = store.Close()
		t.Fatalf("expected todos table to be created on legacy db: %v", err)
	}

	var promptTitle, promptContent string
	var copyCount int
	var inBoard int
	if err := store.DB().QueryRow(`
		SELECT title, content, copy_count, in_board
		FROM prompts WHERE id = 'legacy-prompt'
	`).Scan(&promptTitle, &promptContent, &copyCount, &inBoard); err != nil {
		_ = store.Close()
		t.Fatalf("read legacy prompt after upgrade: %v", err)
	}
	if promptTitle != "旧提示词标题" || promptContent != "旧提示词正文" || copyCount != 7 || inBoard != 0 {
		_ = store.Close()
		t.Fatalf("legacy prompt data unexpected after upgrade: %q / %q / %d / %d", promptTitle, promptContent, copyCount, inBoard)
	}
	var legacyCategory string
	if err := store.DB().QueryRow(`SELECT name FROM categories WHERE id = 'legacy-cat'`).Scan(&legacyCategory); err != nil || legacyCategory != "旧分类" {
		_ = store.Close()
		t.Fatalf("legacy category data lost: %q (%v)", legacyCategory, err)
	}
	var legacyTheme string
	if err := store.DB().QueryRow(`SELECT value FROM app_settings WHERE key = 'theme'`).Scan(&legacyTheme); err != nil || legacyTheme != "dark" {
		_ = store.Close()
		t.Fatalf("legacy settings data lost: %q (%v)", legacyTheme, err)
	}

	todoSvc := service.NewTodoService(repo.NewTodoRepo(store))
	if list, listErr := todoSvc.List(ctx); listErr != nil || len(list) != 0 {
		_ = store.Close()
		t.Fatalf("expected fresh todo list on upgraded db, got %+v (%v)", list, listErr)
	}

	first, err := todoSvc.Create(ctx, "  第一条  ", "备注一\n第二行", "short", "2026-12-18")
	if err != nil {
		_ = store.Close()
		t.Fatalf("create first todo on upgraded db: %v", err)
	}
	second, err := todoSvc.Create(ctx, "第二条", "", "short", "")
	if err != nil {
		_ = store.Close()
		t.Fatalf("create second todo: %v", err)
	}
	third, err := todoSvc.Create(ctx, "第三条", "", "short", "")
	if err != nil {
		_ = store.Close()
		t.Fatalf("create third todo: %v", err)
	}
	if err := todoSvc.Reorder(ctx, "short", []string{first.ID, third.ID, second.ID}); err != nil {
		_ = store.Close()
		t.Fatalf("reorder todos: %v", err)
	}
	completedFirst, err := todoSvc.SetCompleted(ctx, first.ID, true)
	if err != nil {
		_ = store.Close()
		t.Fatalf("complete first todo: %v", err)
	}
	beforeClose, err := todoSvc.List(ctx)
	if err != nil {
		_ = store.Close()
		t.Fatalf("list before close: %v", err)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("close upgraded store: %v", err)
	}

	// 3. Reopen the same database: todos, manual order and completed state must persist.
	reopened, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("reopen store: %v", err)
	}
	defer func() {
		if closeErr := reopened.Close(); closeErr != nil {
			t.Errorf("close reopened store: %v", closeErr)
		}
	}()
	reopenedSvc := service.NewTodoService(repo.NewTodoRepo(reopened))
	afterReopen, err := reopenedSvc.List(ctx)
	if err != nil {
		t.Fatalf("list after reopen: %v", err)
	}
	if len(afterReopen) != len(beforeClose) {
		t.Fatalf("expected %d todos after reopen, got %d", len(beforeClose), len(afterReopen))
	}
	for i := range beforeClose {
		got, want := afterReopen[i], beforeClose[i]
		if got.ID != want.ID || got.Title != want.Title || got.Note != want.Note ||
			got.Scope != want.Scope || got.Completed != want.Completed || got.SortOrder != want.SortOrder ||
			got.CreatedAt != want.CreatedAt || got.UpdatedAt != want.UpdatedAt {
			t.Fatalf("todo mismatch at %d after reopen: got %+v want %+v", i, got, want)
		}
		if (got.DueDate == nil) != (want.DueDate == nil) ||
			(got.DueDate != nil && *got.DueDate != *want.DueDate) {
			t.Fatalf("dueDate mismatch at %d after reopen: got %v want %v", i, got.DueDate, want.DueDate)
		}
		if (got.CompletedAt == nil) != (want.CompletedAt == nil) ||
			(got.CompletedAt != nil && *got.CompletedAt != *want.CompletedAt) {
			t.Fatalf("completedAt mismatch at %d after reopen: got %v want %v", i, got.CompletedAt, want.CompletedAt)
		}
	}
	if afterReopen[0].ID != third.ID || afterReopen[1].ID != second.ID || afterReopen[2].ID != first.ID {
		t.Fatalf("expected persisted order [third second first], got %+v", afterReopen)
	}
	if afterReopen[0].Completed || afterReopen[1].Completed || !afterReopen[2].Completed {
		t.Fatalf("expected persisted statuses pending,pending,completed, got %+v", afterReopen)
	}
	if completedFirst.CompletedAt == nil || afterReopen[2].CompletedAt == nil ||
		*completedFirst.CompletedAt != *afterReopen[2].CompletedAt {
		t.Fatalf("expected completedAt persisted, got %v vs %v", completedFirst.CompletedAt, afterReopen[2].CompletedAt)
	}

	// 4. A brand-new database also opens cleanly with the todos table.
	freshPath := filepath.Join(t.TempDir(), "fresh.db")
	freshStore, err := repo.Open(freshPath)
	if err != nil {
		t.Fatalf("open fresh store: %v", err)
	}
	defer func() { _ = freshStore.Close() }()
	freshList, err := service.NewTodoService(repo.NewTodoRepo(freshStore)).List(ctx)
	if err != nil || freshList == nil || len(freshList) != 0 {
		t.Fatalf("expected non-nil empty list on fresh db, got %#v (%v)", freshList, err)
	}
	if _, err := freshStore.DB().Exec(`SELECT id, completed FROM todos LIMIT 1`); err != nil {
		t.Fatalf("expected todos table on fresh db: %v", err)
	}
}

const legacyTodoTableSQL = `
CREATE TABLE todos (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	completed INTEGER NOT NULL DEFAULT 0,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	completed_at TEXT
);

INSERT INTO todos (id, title, note, completed, sort_order, created_at, updated_at, completed_at)
VALUES ('legacy-todo', '旧待办', '旧备注', 0, 0, '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z', NULL);
`

func TestTodoScopeMigrationPreservesLegacyTodos(t *testing.T) {
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "prompts.db")

	legacyDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy db: %v", err)
	}
	if _, err := legacyDB.Exec(legacySchemaSQL + legacyTodoTableSQL); err != nil {
		_ = legacyDB.Close()
		t.Fatalf("create legacy todos schema: %v", err)
	}
	if err := legacyDB.Close(); err != nil {
		t.Fatalf("close legacy db: %v", err)
	}

	store, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("open upgraded store: %v", err)
	}

	var scope string
	var dueDate sql.NullString
	if err := store.DB().QueryRow(`SELECT scope, due_date FROM todos WHERE id = 'legacy-todo'`).Scan(&scope, &dueDate); err != nil {
		_ = store.Close()
		t.Fatalf("read legacy todo after migration: %v", err)
	}
	if scope != "short" || dueDate.Valid {
		_ = store.Close()
		t.Fatalf("expected legacy todo defaulted to short with null due_date, got scope=%q dueDate=%v", scope, dueDate)
	}

	svc := service.NewTodoService(repo.NewTodoRepo(store))
	list, err := svc.List(ctx)
	if err != nil || len(list) != 1 {
		_ = store.Close()
		t.Fatalf("expected 1 legacy todo after migration, got %+v (%v)", list, err)
	}
	if list[0].ID != "legacy-todo" || list[0].Title != "旧待办" || list[0].Note != "旧备注" ||
		list[0].Scope != "short" || list[0].DueDate != nil {
		_ = store.Close()
		t.Fatalf("legacy todo data unexpected after migration: %+v", list[0])
	}

	longTodo, err := svc.Create(ctx, "长期目标", "", "long", "")
	if err != nil {
		_ = store.Close()
		t.Fatalf("create long todo on upgraded db: %v", err)
	}
	// Converting the legacy todo to long must clear any due date and persist.
	withDate, err := svc.Update(ctx, "legacy-todo", "旧待办", "旧备注", "short", "2026-12-25")
	if err != nil || withDate.DueDate == nil || *withDate.DueDate != "2026-12-25" {
		_ = store.Close()
		t.Fatalf("set due date on legacy todo: %+v (%v)", withDate, err)
	}
	updated, err := svc.Update(ctx, "legacy-todo", "旧待办", "旧备注", "long", "")
	if err != nil {
		_ = store.Close()
		t.Fatalf("update legacy todo scope: %v", err)
	}
	if updated.Scope != "long" || updated.DueDate != nil {
		_ = store.Close()
		t.Fatalf("expected converted legacy todo in long scope without due date, got %+v", updated)
	}
	if err := store.Close(); err != nil {
		t.Fatalf("close upgraded store: %v", err)
	}

	reopened, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("reopen upgraded store: %v", err)
	}
	defer func() { _ = reopened.Close() }()
	reopenedList, err := service.NewTodoService(repo.NewTodoRepo(reopened)).List(ctx)
	if err != nil {
		t.Fatalf("list reopened todos: %v", err)
	}
	if len(reopenedList) != 2 {
		t.Fatalf("expected 2 todos after reopen, got %+v", reopenedList)
	}
	for _, item := range reopenedList {
		if item.Scope != "long" || item.DueDate != nil {
			t.Fatalf("expected persisted long scope without due date, got %+v", item)
		}
	}
	if reopenedList[0].ID != longTodo.ID && reopenedList[1].ID != longTodo.ID {
		t.Fatalf("expected created long todo persisted, got %+v", reopenedList)
	}
}

func TestTodoTelemetryTempDataDirLogsOperationsWithoutPayloads(t *testing.T) {
	ctx := t.Context()
	dataDir := t.TempDir()
	t.Setenv(config.DataDirEnv, dataDir)
	t.Setenv(config.OTelEnabledEnv, "true")

	cfg, err := config.Resolve()
	if err != nil {
		t.Fatalf("resolve config with temp data dir: %v", err)
	}
	if !strings.HasPrefix(cfg.DataDir, dataDir) || cfg.LogDir != filepath.Join(dataDir, "logs") {
		t.Fatalf("expected temp data dir paths, got %+v", cfg)
	}

	tel, err := telemetry.Init(ctx, telemetry.Options{
		Enabled:        cfg.OTelEnabled,
		LogDir:         cfg.LogDir,
		ServiceName:    "vocabulary-board-test",
		ServiceVersion: "0.1.0",
		SyncExport:     true,
	})
	if err != nil {
		t.Fatalf("init telemetry: %v", err)
	}
	t.Cleanup(func() { _ = tel.Shutdown(ctx) })

	store, err := repo.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open temp db: %v", err)
	}
	svc := service.NewTodoService(repo.NewTodoRepo(store))

	const (
		secretTitle      = "SENTINEL-TODO-TITLE-BODY"
		secretNote       = "SENTINEL-TODO-NOTE-BODY"
		secretUpdated    = "SENTINEL-TODO-UPDATED-TITLE"
		secretNewNote    = "SENTINEL-TODO-UPDATED-NOTE"
		secretTooLongTag = "SENTINEL-OVERLONG-TODO-TITLE-"
	)

	if list, err := svc.List(ctx); err != nil || len(list) != 0 {
		t.Fatalf("list empty todos: %v (%v)", list, err)
	}
	first, err := svc.Create(ctx, secretTitle, secretNote, "short", "2026-12-18")
	if err != nil {
		t.Fatalf("create first todo: %v", err)
	}
	second, err := svc.Create(ctx, "second", "", "short", "")
	if err != nil {
		t.Fatalf("create second todo: %v", err)
	}
	if _, err := svc.Update(ctx, second.ID, secretUpdated, secretNewNote, "short", ""); err != nil {
		t.Fatalf("update second todo: %v", err)
	}
	if err := svc.Reorder(ctx, "short", []string{second.ID, first.ID}); err != nil {
		t.Fatalf("reorder todos: %v", err)
	}
	if _, err := svc.SetCompleted(ctx, first.ID, true); err != nil {
		t.Fatalf("complete first todo: %v", err)
	}
	if _, err := svc.SetCompleted(ctx, first.ID, false); err != nil {
		t.Fatalf("uncomplete first todo: %v", err)
	}
	if _, err := svc.SetCompleted(ctx, second.ID, true); err != nil {
		t.Fatalf("complete second todo: %v", err)
	}
	if _, err := svc.List(ctx); err != nil {
		t.Fatalf("list todos: %v", err)
	}
	if err := svc.Delete(ctx, first.ID); err != nil {
		t.Fatalf("delete first todo: %v", err)
	}
	removed, err := svc.ClearCompleted(ctx, "short")
	if err != nil || removed != 1 {
		t.Fatalf("clear completed: removed=%d err=%v", removed, err)
	}
	// Validation failure path with sentinel payload must also stay redacted.
	if _, err := svc.Create(ctx, secretTooLongTag+strings.Repeat("x", service.MaxTodoTitleRunes), secretNote, "short", ""); err == nil {
		t.Fatal("expected overlong title validation error")
	}
	if err := store.Close(); err != nil {
		t.Fatalf("close store: %v", err)
	}
	if err := tel.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown telemetry: %v", err)
	}

	tracesPath := filepath.Join(cfg.LogDir, telemetry.TracesFileName)
	logsPath := filepath.Join(cfg.LogDir, telemetry.LogsFileName)
	tracesRaw, err := os.ReadFile(tracesPath)
	if err != nil {
		t.Fatalf("read generated traces.jsonl in temp data dir: %v", err)
	}
	logsRaw, err := os.ReadFile(logsPath)
	if err != nil {
		t.Fatalf("read generated logs.jsonl in temp data dir: %v", err)
	}
	combined := string(tracesRaw) + "\n" + string(logsRaw)
	for _, secret := range []string{secretTitle, secretNote, secretUpdated, secretNewNote, secretTooLongTag} {
		if strings.Contains(combined, secret) {
			t.Fatalf("todo telemetry leaked payload %q", secret)
		}
	}
	if _, err := os.Stat(cfg.DBPath); err != nil {
		t.Fatalf("expected temp database at %s: %v", cfg.DBPath, err)
	}

	wantSpans := []string{
		"TodoService.List",
		"TodoService.Create",
		"TodoService.Update",
		"TodoService.Reorder",
		"TodoService.SetCompleted",
		"TodoService.Delete",
		"TodoService.ClearCompleted",
	}
	spanCounts := map[string]int{}
	scanner := bufio.NewScanner(strings.NewReader(string(tracesRaw)))
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var rec struct {
			Name string `json:"Name"`
		}
		if unmarshalErr := json.Unmarshal([]byte(line), &rec); unmarshalErr != nil {
			t.Fatalf("invalid JSON in traces.jsonl: %v", unmarshalErr)
		}
		spanCounts[rec.Name]++
	}
	if scanErr := scanner.Err(); scanErr != nil {
		t.Fatalf("scan traces.jsonl: %v", scanErr)
	}
	for _, span := range wantSpans {
		if spanCounts[span] == 0 {
			t.Fatalf("expected span %q in traces.jsonl, got %v", span, spanCounts)
		}
	}

	logOps := map[string]int{}
	logScanner := bufio.NewScanner(strings.NewReader(string(logsRaw)))
	logScanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for logScanner.Scan() {
		line := strings.TrimSpace(logScanner.Text())
		if line == "" {
			continue
		}
		var rec struct {
			Attributes []map[string]json.RawMessage `json:"Attributes"`
			TraceID    string                       `json:"TraceID"`
			SpanID     string                       `json:"SpanID"`
		}
		if unmarshalErr := json.Unmarshal([]byte(line), &rec); unmarshalErr != nil {
			t.Fatalf("invalid JSON in logs.jsonl: %v", unmarshalErr)
		}
		if rec.TraceID == "" || rec.SpanID == "" {
			t.Fatalf("expected trace-correlated log record, got %s", line)
		}
		for _, attr := range rec.Attributes {
			if raw, ok := attr["op"]; ok {
				var op string
				if unmarshalErr := json.Unmarshal(raw, &op); unmarshalErr != nil {
					t.Fatalf("decode op attribute: %v", unmarshalErr)
				}
				if op != "" {
					logOps[op]++
				}
			}
		}
	}
	if scanErr := logScanner.Err(); scanErr != nil {
		t.Fatalf("scan logs.jsonl: %v", scanErr)
	}
	for _, span := range wantSpans {
		if logOps[span] == 0 {
			snippet := string(logsRaw)
			if len(snippet) > 600 {
				snippet = snippet[:600]
			}
			t.Fatalf("expected log op %q in logs.jsonl, got %v; sample=%s", span, logOps, snippet)
		}
	}
}
