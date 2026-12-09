package repo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"vocabulary-board/desktop/internal/model"
)

type TagRow struct {
	model.Tag
	NameNonce []byte
}

type VaultPromptPayloadUpdate struct {
	ID         string
	Ciphertext []byte
	Nonce      []byte
}

type TagRepo struct {
	store *Store
}

func NewTagRepo(store *Store) *TagRepo {
	return &TagRepo{store: store}
}

func (r *TagRepo) ListBySpace(ctx context.Context, space model.SpaceKind) ([]TagRow, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT id, space, name, name_nonce, created_at, updated_at
		FROM tags
		WHERE space = ?
		ORDER BY created_at ASC, id ASC
	`, string(space))
	if err != nil {
		return nil, fmt.Errorf("list tags by space: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := []TagRow{}
	for rows.Next() {
		row, scanErr := scanTagRow(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan tag row: %w", scanErr)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate tag rows: %w", err)
	}
	return result, nil
}

func (r *TagRepo) GetByID(ctx context.Context, id string) (TagRow, error) {
	row, err := scanTagRow(r.store.db.QueryRowContext(ctx, `
		SELECT id, space, name, name_nonce, created_at, updated_at
		FROM tags
		WHERE id = ?
	`, id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return TagRow{}, model.ErrNotFound
		}
		return TagRow{}, fmt.Errorf("get tag %q: %w", id, err)
	}
	return row, nil
}

func (r *TagRepo) Create(ctx context.Context, row TagRow) error {
	_, err := r.store.db.ExecContext(ctx, `
		INSERT INTO tags (id, space, name, name_nonce, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`, row.ID, string(row.Space), row.Name, row.NameNonce, row.CreatedAt, row.UpdatedAt)
	if err != nil {
		return fmt.Errorf("insert tag %q: %w", row.ID, err)
	}
	return nil
}

func (r *TagRepo) RenamePublicWithPrompts(
	ctx context.Context,
	id string,
	oldName string,
	newName string,
	updatedAt string,
) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE tags
			SET name = ?, name_nonce = NULL, updated_at = ?
			WHERE id = ? AND space = ?
		`, newName, updatedAt, id, string(model.SpacePublic))
		if err != nil {
			return fmt.Errorf("rename public tag %q: %w", id, err)
		}
		if err := requireAffected(res, "rename public tag"); err != nil {
			return err
		}

		prompts, err := listPublicPromptTagsTx(ctx, tx)
		if err != nil {
			return err
		}

		for _, item := range prompts {
			nextTags, changed := replaceTagInSlice(item.tags, oldName, newName)
			if !changed {
				continue
			}
			tagsJSON, encErr := encodeTagsJSON(nextTags)
			if encErr != nil {
				return encErr
			}
			if _, execErr := tx.ExecContext(ctx, `
				UPDATE prompts
				SET tags_json = ?, updated_at = ?
				WHERE id = ?
			`, tagsJSON, updatedAt, item.id); execErr != nil {
				return fmt.Errorf("cascade rename tag on prompt %q: %w", item.id, execErr)
			}
		}
		return nil
	})
}

func (r *TagRepo) DeletePublicWithPrompts(
	ctx context.Context,
	id string,
	oldName string,
	updatedAt string,
) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			DELETE FROM tags
			WHERE id = ? AND space = ?
		`, id, string(model.SpacePublic))
		if err != nil {
			return fmt.Errorf("delete public tag %q: %w", id, err)
		}
		if err := requireAffected(res, "delete public tag"); err != nil {
			return err
		}

		prompts, err := listPublicPromptTagsTx(ctx, tx)
		if err != nil {
			return err
		}

		for _, item := range prompts {
			nextTags, changed := removeTagFromSlice(item.tags, oldName)
			if !changed {
				continue
			}
			tagsJSON, encErr := encodeTagsJSON(nextTags)
			if encErr != nil {
				return encErr
			}
			if _, execErr := tx.ExecContext(ctx, `
				UPDATE prompts
				SET tags_json = ?, updated_at = ?
				WHERE id = ?
			`, tagsJSON, updatedAt, item.id); execErr != nil {
				return fmt.Errorf("cascade delete tag on prompt %q: %w", item.id, execErr)
			}
		}
		return nil
	})
}

func (r *TagRepo) RenameVaultWithPrompts(
	ctx context.Context,
	id string,
	cipherName string,
	nameNonce []byte,
	updatedAt string,
	promptUpdates []VaultPromptPayloadUpdate,
) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			UPDATE tags
			SET name = ?, name_nonce = ?, updated_at = ?
			WHERE id = ? AND space = ?
		`, cipherName, nameNonce, updatedAt, id, string(model.SpaceVault))
		if err != nil {
			return fmt.Errorf("rename vault tag %q: %w", id, err)
		}
		if err := requireAffected(res, "rename vault tag"); err != nil {
			return err
		}

		return applyVaultPromptPayloadUpdatesTx(ctx, tx, updatedAt, promptUpdates)
	})
}

func (r *TagRepo) DeleteVaultWithPrompts(
	ctx context.Context,
	id string,
	updatedAt string,
	promptUpdates []VaultPromptPayloadUpdate,
) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx, `
			DELETE FROM tags
			WHERE id = ? AND space = ?
		`, id, string(model.SpaceVault))
		if err != nil {
			return fmt.Errorf("delete vault tag %q: %w", id, err)
		}
		if err := requireAffected(res, "delete vault tag"); err != nil {
			return err
		}

		return applyVaultPromptPayloadUpdatesTx(ctx, tx, updatedAt, promptUpdates)
	})
}

type promptTagsRecord struct {
	id   string
	tags []string
}

func listPublicPromptTagsTx(ctx context.Context, tx *sql.Tx) ([]promptTagsRecord, error) {
	rows, err := tx.QueryContext(ctx, `
		SELECT id, tags_json
		FROM prompts
		WHERE space = ?
	`, string(model.SpacePublic))
	if err != nil {
		return nil, fmt.Errorf("list public prompt tags: %w", err)
	}

	records := []promptTagsRecord{}
	for rows.Next() {
		var id, tagsJSON string
		if scanErr := rows.Scan(&id, &tagsJSON); scanErr != nil {
			_ = rows.Close()
			return nil, fmt.Errorf("scan public prompt tags: %w", scanErr)
		}
		tags, decErr := decodeTagsJSON(tagsJSON)
		if decErr != nil {
			_ = rows.Close()
			return nil, fmt.Errorf("decode tags_json for prompt %q: %w", id, decErr)
		}
		records = append(records, promptTagsRecord{id: id, tags: tags})
	}
	if iterErr := rows.Err(); iterErr != nil {
		_ = rows.Close()
		return nil, fmt.Errorf("iterate public prompt tags: %w", iterErr)
	}
	if closeErr := rows.Close(); closeErr != nil {
		return nil, fmt.Errorf("close public prompt tags: %w", closeErr)
	}
	return records, nil
}

func applyVaultPromptPayloadUpdatesTx(
	ctx context.Context,
	tx *sql.Tx,
	updatedAt string,
	updates []VaultPromptPayloadUpdate,
) error {
	for _, upd := range updates {
		res, err := tx.ExecContext(ctx, `
			UPDATE prompts
			SET payload_ciphertext = ?, payload_nonce = ?, updated_at = ?
			WHERE id = ?
		`, upd.Ciphertext, upd.Nonce, updatedAt, upd.ID)
		if err != nil {
			return fmt.Errorf("update vault prompt payload %q: %w", upd.ID, err)
		}
		if err := requireAffected(res, "update vault prompt payload"); err != nil {
			return err
		}
	}
	return nil
}

func scanTagRow(scanner rowScanner) (TagRow, error) {
	var row TagRow
	var space string
	err := scanner.Scan(
		&row.ID,
		&space,
		&row.Name,
		&row.NameNonce,
		&row.CreatedAt,
		&row.UpdatedAt,
	)
	if err != nil {
		return TagRow{}, err
	}
	row.Space = model.SpaceKind(space)
	return row, nil
}

func replaceTagInSlice(tags []string, oldName string, newName string) ([]string, bool) {
	out := make([]string, 0, len(tags))
	seen := make(map[string]struct{}, len(tags))
	changed := false
	for _, tag := range tags {
		candidate := tag
		if strings.EqualFold(tag, oldName) {
			candidate = newName
			if tag != newName {
				changed = true
			}
		}
		key := strings.ToLower(candidate)
		if _, dup := seen[key]; dup {
			changed = true
			continue
		}
		seen[key] = struct{}{}
		out = append(out, candidate)
	}
	return out, changed
}

func removeTagFromSlice(tags []string, target string) ([]string, bool) {
	out := make([]string, 0, len(tags))
	changed := false
	for _, tag := range tags {
		if strings.EqualFold(tag, target) {
			changed = true
			continue
		}
		out = append(out, tag)
	}
	return out, changed
}
