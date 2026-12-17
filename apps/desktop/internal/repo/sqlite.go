package repo

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"time"

	_ "modernc.org/sqlite"
)

const schemaSQL = `
CREATE TABLE IF NOT EXISTS categories (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	name TEXT NOT NULL,
	name_nonce BLOB,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tags (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	name TEXT NOT NULL,
	name_nonce BLOB,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tags_space
	ON tags(space);

CREATE TABLE IF NOT EXISTS prompts (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	tags_json TEXT NOT NULL DEFAULT '[]',
	payload_ciphertext BLOB,
	payload_nonce BLOB,
	in_board INTEGER NOT NULL DEFAULT 0,
	copy_count INTEGER NOT NULL DEFAULT 0,
	last_copied_at TEXT,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_prompts_space_deleted
	ON prompts(space, deleted_at);

CREATE INDEX IF NOT EXISTS idx_prompts_category
	ON prompts(category_id);

CREATE TABLE IF NOT EXISTS vault_meta (
	id INTEGER PRIMARY KEY CHECK (id = 1),
	kdf_salt BLOB NOT NULL,
	kdf_time INTEGER NOT NULL,
	kdf_memory INTEGER NOT NULL,
	kdf_threads INTEGER NOT NULL,
	wrapped_dek BLOB NOT NULL,
	wrapped_dek_nonce BLOB NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
	key TEXT PRIMARY KEY,
	value TEXT NOT NULL,
	updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS todos (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	scope TEXT NOT NULL DEFAULT 'short' CHECK (scope IN ('short', 'long')),
	due_date TEXT,
	completed INTEGER NOT NULL DEFAULT 0,
	sort_order INTEGER NOT NULL DEFAULT 0,
	created_at TEXT NOT NULL,
	updated_at TEXT NOT NULL,
	completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_todos_completed_sort
	ON todos(completed, sort_order);
`

const boardIndexSQL = `
CREATE INDEX IF NOT EXISTS idx_prompts_space_board
	ON prompts(space, deleted_at, in_board);
`

const todoScopeIndexSQL = `
CREATE INDEX IF NOT EXISTS idx_todos_scope_completed_sort
	ON todos(scope, completed, sort_order);
`

func hasColumn(db *sql.DB, table string, target string) (bool, error) {
	rows, err := db.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return false, fmt.Errorf("inspect %s columns: %w", table, err)
	}
	defer func() { _ = rows.Close() }()

	for rows.Next() {
		var (
			cid       int
			name      string
			colType   string
			notNull   int
			dfltValue sql.NullString
			pk        int
		)
		if scanErr := rows.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); scanErr != nil {
			return false, fmt.Errorf("scan %s column: %w", table, scanErr)
		}
		if name == target {
			return true, nil
		}
	}
	if iterErr := rows.Err(); iterErr != nil {
		return false, fmt.Errorf("iterate %s columns: %w", table, iterErr)
	}
	return false, nil
}

func ensurePromptInBoardColumn(db *sql.DB) error {
	exists, err := hasColumn(db, "prompts", "in_board")
	if err != nil {
		return err
	}
	if !exists {
		if _, err := db.Exec("ALTER TABLE prompts ADD COLUMN in_board INTEGER NOT NULL DEFAULT 0;"); err != nil {
			return fmt.Errorf("add prompts.in_board column: %w", err)
		}
	}
	if _, err := db.Exec(boardIndexSQL); err != nil {
		return fmt.Errorf("create prompts board index: %w", err)
	}
	return nil
}

func ensureTodoColumns(db *sql.DB) error {
	hasScope, err := hasColumn(db, "todos", "scope")
	if err != nil {
		return err
	}
	if !hasScope {
		if _, err := db.Exec("ALTER TABLE todos ADD COLUMN scope TEXT NOT NULL DEFAULT 'short';"); err != nil {
			return fmt.Errorf("add todos.scope column: %w", err)
		}
	}
	hasDueDate, err := hasColumn(db, "todos", "due_date")
	if err != nil {
		return err
	}
	if !hasDueDate {
		if _, err := db.Exec("ALTER TABLE todos ADD COLUMN due_date TEXT;"); err != nil {
			return fmt.Errorf("add todos.due_date column: %w", err)
		}
	}
	if _, err := db.Exec(todoScopeIndexSQL); err != nil {
		return fmt.Errorf("create todos scope index: %w", err)
	}
	return nil
}

type Store struct {
	db *sql.DB
}

func Open(dbPath string) (*Store, error) {
	db, err := sql.Open("sqlite", dbPath)
	if err != nil {
		return nil, fmt.Errorf("open sqlite %s: %w", dbPath, err)
	}

	// Single writer pool avoids SQLITE_BUSY contention for local desktop workloads.
	db.SetMaxOpenConns(1)

	pragmas := []string{
		"PRAGMA foreign_keys = ON;",
		"PRAGMA journal_mode = WAL;",
		"PRAGMA busy_timeout = 5000;",
	}
	for _, pragma := range pragmas {
		if _, err := db.Exec(pragma); err != nil {
			_ = db.Close()
			return nil, fmt.Errorf("apply sqlite pragma %q: %w", pragma, err)
		}
	}

	if _, err := db.Exec(schemaSQL); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite schema: %w", err)
	}

	if err := ensurePromptInBoardColumn(db); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite schema: %w", err)
	}

	if err := ensureTodoColumns(db); err != nil {
		_ = db.Close()
		return nil, fmt.Errorf("migrate sqlite schema: %w", err)
	}

	return &Store{db: db}, nil
}

func (s *Store) DB() *sql.DB {
	return s.db
}

// InTx executes fn inside a single transaction. Callers must only query via tx
// because Store opens SQLite with MaxOpenConns(1).
func (s *Store) InTx(ctx context.Context, fn func(*sql.Tx) error) (err error) {
	if s == nil || s.db == nil {
		return errors.New("sqlite store is not open")
	}

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer func() {
		if p := recover(); p != nil {
			_ = tx.Rollback()
			panic(p)
		}
		if err != nil {
			_ = tx.Rollback()
		}
	}()

	if err = fn(tx); err != nil {
		return err
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit tx: %w", err)
	}
	return nil
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}

func NewID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("generate uuid: %w", err)
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80

	var buf [36]byte
	hex.Encode(buf[0:8], b[0:4])
	buf[8] = '-'
	hex.Encode(buf[9:13], b[4:6])
	buf[13] = '-'
	hex.Encode(buf[14:18], b[6:8])
	buf[18] = '-'
	hex.Encode(buf[19:23], b[8:10])
	buf[23] = '-'
	hex.Encode(buf[24:36], b[10:16])
	return string(buf[:]), nil
}

func NowRFC3339() string {
	return time.Now().UTC().Format(time.RFC3339Nano)
}
