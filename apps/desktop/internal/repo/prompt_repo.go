package repo

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"vocabulary-board/desktop/internal/model"
)

type PromptRow struct {
	model.Prompt
	PayloadCiphertext []byte
	PayloadNonce      []byte
}

type PromptRepo struct {
	store *Store
}

func NewPromptRepo(store *Store) *PromptRepo {
	return &PromptRepo{store: store}
}

const promptSelectColumns = `
	id, space, category_id, title, content, tags_json,
	payload_ciphertext, payload_nonce, in_board, copy_count,
	last_copied_at, created_at, updated_at, deleted_at
`

func (r *PromptRepo) ListPublic(ctx context.Context, filter model.PromptFilter) ([]PromptRow, error) {
	var clauses []string
	var args []any

	clauses = append(clauses, "space = 'public'")

	if filter.OnlyTrash {
		clauses = append(clauses, "deleted_at IS NOT NULL")
	} else {
		clauses = append(clauses, "deleted_at IS NULL")
	}

	cat := strings.TrimSpace(filter.CategoryID)
	switch cat {
	case "", "all":
	case "uncategorized":
		clauses = append(clauses, "category_id IS NULL")
	default:
		clauses = append(clauses, "category_id = ?")
		args = append(args, cat)
	}

	if filter.OnlyInBoard {
		clauses = append(clauses, "in_board = 1")
	}

	if tag := strings.TrimSpace(filter.Tag); tag != "" {
		clauses = append(clauses, "EXISTS (SELECT 1 FROM json_each(tags_json) WHERE LOWER(value) = LOWER(?))")
		args = append(args, tag)
	}

	if q := strings.TrimSpace(filter.Query); q != "" {
		clauses = append(clauses, `(
			INSTR(LOWER(title), LOWER(?)) > 0
			OR INSTR(LOWER(content), LOWER(?)) > 0
			OR EXISTS (SELECT 1 FROM json_each(tags_json) WHERE INSTR(LOWER(value), LOWER(?)) > 0)
		)`)
		args = append(args, q, q, q)
	}

	var orderBy string
	switch filter.SortBy {
	case model.SortByCopyCount:
		orderBy = "copy_count DESC, updated_at DESC"
	case model.SortByCreatedAt:
		orderBy = "created_at DESC"
	default:
		orderBy = "updated_at DESC, created_at DESC"
	}

	query := "SELECT " + promptSelectColumns + " FROM prompts WHERE " +
		strings.Join(clauses, " AND ") + " ORDER BY " + orderBy

	return r.queryPrompts(ctx, query, args...)
}

func (r *PromptRepo) ListBySpaceRaw(ctx context.Context, space model.SpaceKind) ([]PromptRow, error) {
	query := "SELECT " + promptSelectColumns + " FROM prompts WHERE space = ? ORDER BY updated_at DESC, created_at DESC"
	return r.queryPrompts(ctx, query, string(space))
}

func (r *PromptRepo) GetByID(ctx context.Context, id string) (PromptRow, error) {
	query := "SELECT " + promptSelectColumns + " FROM prompts WHERE id = ?"
	row, err := scanPromptRow(r.store.db.QueryRowContext(ctx, query, id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return PromptRow{}, model.ErrNotFound
		}
		return PromptRow{}, fmt.Errorf("get prompt %q: %w", id, err)
	}
	return row, nil
}

func (r *PromptRepo) Create(ctx context.Context, row PromptRow) error {
	tagsJSON, err := encodeTagsJSON(row.Tags)
	if err != nil {
		return err
	}
	_, err = r.store.db.ExecContext(ctx, `
		INSERT INTO prompts (
			id, space, category_id, title, content, tags_json,
			payload_ciphertext, payload_nonce, in_board, copy_count,
			last_copied_at, created_at, updated_at, deleted_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`,
		row.ID,
		string(row.Space),
		nullStringPtr(row.CategoryID),
		row.Title,
		row.Content,
		tagsJSON,
		row.PayloadCiphertext,
		row.PayloadNonce,
		boolToInt(row.InBoard),
		row.CopyCount,
		nullStringPtr(row.LastCopiedAt),
		row.CreatedAt,
		row.UpdatedAt,
		nullStringPtr(row.DeletedAt),
	)
	if err != nil {
		return fmt.Errorf("insert prompt %q: %w", row.ID, err)
	}
	return nil
}

func (r *PromptRepo) Update(ctx context.Context, row PromptRow) error {
	tagsJSON, err := encodeTagsJSON(row.Tags)
	if err != nil {
		return err
	}
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET category_id = ?, title = ?, content = ?, tags_json = ?,
		    payload_ciphertext = ?, payload_nonce = ?, in_board = ?, updated_at = ?
		WHERE id = ?
	`,
		nullStringPtr(row.CategoryID),
		row.Title,
		row.Content,
		tagsJSON,
		row.PayloadCiphertext,
		row.PayloadNonce,
		boolToInt(row.InBoard),
		row.UpdatedAt,
		row.ID,
	)
	if err != nil {
		return fmt.Errorf("update prompt %q: %w", row.ID, err)
	}
	return requireAffected(res, "update prompt")
}

func (r *PromptRepo) ToggleBoard(ctx context.Context, id string, updatedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET in_board = CASE WHEN in_board = 0 THEN 1 ELSE 0 END,
		    updated_at = ?
		WHERE id = ?
	`, updatedAt, id)
	if err != nil {
		return fmt.Errorf("toggle board %q: %w", id, err)
	}
	return requireAffected(res, "toggle board")
}

func (r *PromptRepo) RecordCopy(ctx context.Context, id string, copiedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET copy_count = copy_count + 1, last_copied_at = ?
		WHERE id = ?
	`, copiedAt, id)
	if err != nil {
		return fmt.Errorf("record copy %q: %w", id, err)
	}
	return requireAffected(res, "record copy")
}

func (r *PromptRepo) SoftDelete(ctx context.Context, id string, deletedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET deleted_at = COALESCE(deleted_at, ?),
		    updated_at = CASE WHEN deleted_at IS NULL THEN ? ELSE updated_at END
		WHERE id = ?
	`, deletedAt, deletedAt, id)
	if err != nil {
		return fmt.Errorf("soft delete prompt %q: %w", id, err)
	}
	return requireAffected(res, "soft delete prompt")
}

func (r *PromptRepo) Restore(ctx context.Context, id string, updatedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET deleted_at = NULL,
		    updated_at = CASE WHEN deleted_at IS NOT NULL THEN ? ELSE updated_at END
		WHERE id = ?
	`, updatedAt, id)
	if err != nil {
		return fmt.Errorf("restore prompt %q: %w", id, err)
	}
	return requireAffected(res, "restore prompt")
}

func (r *PromptRepo) PermanentDelete(ctx context.Context, id string) error {
	res, err := r.store.db.ExecContext(ctx, `
		DELETE FROM prompts
		WHERE id = ? AND deleted_at IS NOT NULL
	`, id)
	if err != nil {
		return fmt.Errorf("permanent delete prompt %q: %w", id, err)
	}
	return requireAffected(res, "permanent delete prompt")
}

func (r *PromptRepo) EmptyTrash(ctx context.Context, space model.SpaceKind) error {
	_, err := r.store.db.ExecContext(ctx, `
		DELETE FROM prompts
		WHERE space = ? AND deleted_at IS NOT NULL
	`, string(space))
	if err != nil {
		return fmt.Errorf("empty trash for space %q: %w", space, err)
	}
	return nil
}

func (r *PromptRepo) MoveSpace(ctx context.Context, row PromptRow) error {
	tagsJSON, err := encodeTagsJSON(row.Tags)
	if err != nil {
		return err
	}
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE prompts
		SET space = ?, category_id = ?, title = ?, content = ?, tags_json = ?,
		    payload_ciphertext = ?, payload_nonce = ?, updated_at = ?
		WHERE id = ?
	`,
		string(row.Space),
		nullStringPtr(row.CategoryID),
		row.Title,
		row.Content,
		tagsJSON,
		row.PayloadCiphertext,
		row.PayloadNonce,
		row.UpdatedAt,
		row.ID,
	)
	if err != nil {
		return fmt.Errorf("move prompt space %q: %w", row.ID, err)
	}
	return requireAffected(res, "move prompt space")
}

func (r *PromptRepo) queryPrompts(ctx context.Context, query string, args ...any) ([]PromptRow, error) {
	rows, err := r.store.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("query prompts: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := []PromptRow{}
	for rows.Next() {
		row, scanErr := scanPromptRow(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan prompt row: %w", scanErr)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate prompt rows: %w", err)
	}
	return result, nil
}

func scanPromptRow(scanner rowScanner) (PromptRow, error) {
	var row PromptRow
	var space string
	var categoryID sql.NullString
	var tagsJSON string
	var inBoard int
	var lastCopiedAt sql.NullString
	var deletedAt sql.NullString

	err := scanner.Scan(
		&row.ID,
		&space,
		&categoryID,
		&row.Title,
		&row.Content,
		&tagsJSON,
		&row.PayloadCiphertext,
		&row.PayloadNonce,
		&inBoard,
		&row.CopyCount,
		&lastCopiedAt,
		&row.CreatedAt,
		&row.UpdatedAt,
		&deletedAt,
	)
	if err != nil {
		return PromptRow{}, err
	}

	row.Space = model.SpaceKind(space)
	row.CategoryID = ptrFromNullString(categoryID)
	row.InBoard = inBoard != 0
	row.LastCopiedAt = ptrFromNullString(lastCopiedAt)
	row.DeletedAt = ptrFromNullString(deletedAt)

	tags, err := decodeTagsJSON(tagsJSON)
	if err != nil {
		return PromptRow{}, fmt.Errorf("decode tags_json for prompt %q: %w", row.ID, err)
	}
	row.Tags = tags
	return row, nil
}

func encodeTagsJSON(tags []string) (string, error) {
	if tags == nil {
		tags = []string{}
	}
	raw, err := json.Marshal(tags)
	if err != nil {
		return "", fmt.Errorf("encode tags_json: %w", err)
	}
	return string(raw), nil
}

func decodeTagsJSON(raw string) ([]string, error) {
	if strings.TrimSpace(raw) == "" || raw == "null" {
		return []string{}, nil
	}
	var tags []string
	if err := json.Unmarshal([]byte(raw), &tags); err != nil {
		return nil, err
	}
	if tags == nil {
		return []string{}, nil
	}
	return tags, nil
}

func nullStringPtr(v *string) sql.NullString {
	if v == nil {
		return sql.NullString{}
	}
	return sql.NullString{String: *v, Valid: true}
}

func ptrFromNullString(v sql.NullString) *string {
	if !v.Valid {
		return nil
	}
	s := v.String
	return &s
}

func boolToInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
