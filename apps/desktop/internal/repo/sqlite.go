package repo

import (
	"database/sql"
	"fmt"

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

CREATE TABLE IF NOT EXISTS prompts (
	id TEXT PRIMARY KEY,
	space TEXT NOT NULL CHECK (space IN ('public', 'vault')),
	category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
	title TEXT NOT NULL,
	content TEXT NOT NULL,
	note TEXT NOT NULL DEFAULT '',
	tags_json TEXT NOT NULL DEFAULT '[]',
	payload_ciphertext BLOB,
	payload_nonce BLOB,
	is_favorite INTEGER NOT NULL DEFAULT 0,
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
`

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

	return &Store{db: db}, nil
}

func (s *Store) DB() *sql.DB {
	return s.db
}

func (s *Store) Close() error {
	if s == nil || s.db == nil {
		return nil
	}
	return s.db.Close()
}
