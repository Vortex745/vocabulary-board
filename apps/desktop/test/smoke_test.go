package test

import (
	"path/filepath"
	"testing"

	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/repo"
)

func TestSQLiteSchemaBootstrap(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "prompts.db")
	store, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("open store failed: %v", err)
	}
	defer func() {
		if err := store.Close(); err != nil {
			t.Errorf("close store failed: %v", err)
		}
	}()

	expectedTables := []string{"categories", "tags", "prompts", "vault_meta", "app_settings", "todos"}
	for _, table := range expectedTables {
		var name string
		err := store.DB().QueryRow(
			`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`,
			table,
		).Scan(&name)
		if err != nil {
			t.Fatalf("expected table %q to exist: %v", table, err)
		}
	}
}

func TestVaultSessionLifecycle(t *testing.T) {
	session, err := crypto.NewVaultSession()
	if err != nil {
		t.Fatalf("new vault session failed: %v", err)
	}

	if session.IsUnlocked() {
		t.Fatal("expected new session to start locked")
	}

	dek := make([]byte, crypto.DEKSize)
	token, err := session.IssueSessionToken(dek)
	if err != nil {
		t.Fatalf("issue session token failed: %v", err)
	}

	if !session.IsUnlocked() {
		t.Fatal("expected session to be unlocked")
	}
	if err := session.VerifyToken(token); err != nil {
		t.Fatalf("expected valid session token, got: %v", err)
	}

	session.Lock()
	if session.IsUnlocked() {
		t.Fatal("expected session to be locked after Lock()")
	}
	if err := session.VerifyToken(token); err == nil {
		t.Fatal("expected token verification to fail after Lock()")
	}
}
