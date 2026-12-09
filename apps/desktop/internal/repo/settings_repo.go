package repo

import (
	"context"
	"database/sql"
	"fmt"
	"sort"
)

type SettingsRepo struct {
	store *Store
}

func NewSettingsRepo(store *Store) *SettingsRepo {
	return &SettingsRepo{store: store}
}

func (r *SettingsRepo) GetAll(ctx context.Context) (map[string]string, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT key, value
		FROM app_settings
	`)
	if err != nil {
		return nil, fmt.Errorf("list app settings: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := map[string]string{}
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			return nil, fmt.Errorf("scan app setting: %w", err)
		}
		result[key] = value
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate app settings: %w", err)
	}
	return result, nil
}

func (r *SettingsRepo) UpsertMany(ctx context.Context, values map[string]string, updatedAt string) error {
	if len(values) == 0 {
		return nil
	}

	keys := make([]string, 0, len(values))
	for k := range values {
		keys = append(keys, k)
	}
	sort.Strings(keys)

	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		for _, k := range keys {
			_, err := tx.ExecContext(ctx, `
				INSERT INTO app_settings (key, value, updated_at)
				VALUES (?, ?, ?)
				ON CONFLICT(key) DO UPDATE SET
					value = excluded.value,
					updated_at = excluded.updated_at
			`, k, values[k], updatedAt)
			if err != nil {
				return fmt.Errorf("upsert setting %q: %w", k, err)
			}
		}
		return nil
	})
}
