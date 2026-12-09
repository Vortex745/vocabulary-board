package repo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"vocabulary-board/desktop/internal/model"
)

type CategoryRow struct {
	model.Category
	NameNonce []byte
}

type CategoryRepo struct {
	store *Store
}

func NewCategoryRepo(store *Store) *CategoryRepo {
	return &CategoryRepo{store: store}
}

func (r *CategoryRepo) ListBySpace(ctx context.Context, space model.SpaceKind) ([]CategoryRow, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT id, space, name, name_nonce, sort_order, created_at, updated_at
		FROM categories
		WHERE space = ?
		ORDER BY sort_order ASC, created_at ASC
	`, string(space))
	if err != nil {
		return nil, fmt.Errorf("list categories by space: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := []CategoryRow{}
	for rows.Next() {
		row, scanErr := scanCategoryRow(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan category row: %w", scanErr)
		}
		result = append(result, row)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate category rows: %w", err)
	}
	return result, nil
}

func (r *CategoryRepo) GetByID(ctx context.Context, id string) (CategoryRow, error) {
	row, err := scanCategoryRow(r.store.db.QueryRowContext(ctx, `
		SELECT id, space, name, name_nonce, sort_order, created_at, updated_at
		FROM categories
		WHERE id = ?
	`, id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return CategoryRow{}, model.ErrNotFound
		}
		return CategoryRow{}, fmt.Errorf("get category %q: %w", id, err)
	}
	return row, nil
}

func (r *CategoryRepo) NextSortOrder(ctx context.Context, space model.SpaceKind) (int, error) {
	var next int
	err := r.store.db.QueryRowContext(ctx, `
		SELECT COALESCE(MAX(sort_order) + 1, 0)
		FROM categories
		WHERE space = ?
	`, string(space)).Scan(&next)
	if err != nil {
		return 0, fmt.Errorf("next category sort order: %w", err)
	}
	return next, nil
}

func (r *CategoryRepo) Create(ctx context.Context, row CategoryRow) error {
	_, err := r.store.db.ExecContext(ctx, `
		INSERT INTO categories (id, space, name, name_nonce, sort_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`, row.ID, string(row.Space), row.Name, row.NameNonce, row.SortOrder, row.CreatedAt, row.UpdatedAt)
	if err != nil {
		return fmt.Errorf("insert category %q: %w", row.ID, err)
	}
	return nil
}

func (r *CategoryRepo) Rename(ctx context.Context, id string, name string, nameNonce []byte, updatedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE categories
		SET name = ?, name_nonce = ?, updated_at = ?
		WHERE id = ?
	`, name, nameNonce, updatedAt, id)
	if err != nil {
		return fmt.Errorf("rename category %q: %w", id, err)
	}
	return requireAffected(res, "rename category")
}

func (r *CategoryRepo) Reorder(ctx context.Context, space model.SpaceKind, orderedIDs []string, updatedAt string) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		for idx, id := range orderedIDs {
			res, err := tx.ExecContext(ctx, `
				UPDATE categories
				SET sort_order = ?, updated_at = ?
				WHERE id = ? AND space = ?
			`, idx, updatedAt, id, string(space))
			if err != nil {
				return fmt.Errorf("reorder category %q: %w", id, err)
			}
			if err := requireAffected(res, "reorder category"); err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *CategoryRepo) Delete(ctx context.Context, id string) error {
	res, err := r.store.db.ExecContext(ctx, `
		DELETE FROM categories
		WHERE id = ?
	`, id)
	if err != nil {
		return fmt.Errorf("delete category %q: %w", id, err)
	}
	return requireAffected(res, "delete category")
}

type rowScanner interface {
	Scan(dest ...any) error
}

func scanCategoryRow(scanner rowScanner) (CategoryRow, error) {
	var row CategoryRow
	var space string
	err := scanner.Scan(
		&row.ID,
		&space,
		&row.Name,
		&row.NameNonce,
		&row.SortOrder,
		&row.CreatedAt,
		&row.UpdatedAt,
	)
	if err != nil {
		return CategoryRow{}, err
	}
	row.Space = model.SpaceKind(space)
	return row, nil
}

func requireAffected(res sql.Result, op string) error {
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("%s rows affected: %w", op, err)
	}
	if affected == 0 {
		return model.ErrNotFound
	}
	return nil
}
