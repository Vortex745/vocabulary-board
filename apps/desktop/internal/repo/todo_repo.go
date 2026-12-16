package repo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"vocabulary-board/desktop/internal/model"
)

type TodoRepo struct {
	store *Store
}

func NewTodoRepo(store *Store) *TodoRepo {
	return &TodoRepo{store: store}
}

const todoSelectColumns = `
	id, title, note, completed, sort_order, created_at, updated_at, completed_at
`

func (r *TodoRepo) List(ctx context.Context) ([]model.Todo, error) {
	rows, err := r.store.db.QueryContext(ctx, `
		SELECT `+todoSelectColumns+`
		FROM todos
		ORDER BY completed ASC, sort_order ASC, id ASC
	`)
	if err != nil {
		return nil, fmt.Errorf("list todos: %w", err)
	}
	defer func() { _ = rows.Close() }()

	result := []model.Todo{}
	for rows.Next() {
		todo, scanErr := scanTodoRow(rows)
		if scanErr != nil {
			return nil, fmt.Errorf("scan todo row: %w", scanErr)
		}
		result = append(result, todo)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate todo rows: %w", err)
	}
	return result, nil
}

func (r *TodoRepo) GetByID(ctx context.Context, id string) (model.Todo, error) {
	todo, err := scanTodoRow(r.store.db.QueryRowContext(ctx, `
		SELECT `+todoSelectColumns+`
		FROM todos
		WHERE id = ?
	`, id))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return model.Todo{}, model.ErrNotFound
		}
		return model.Todo{}, fmt.Errorf("get todo: %w", err)
	}
	return todo, nil
}

// CreateAtTop inserts the todo at the top of the pending section atomically and
// returns the assigned sort_order.
func (r *TodoRepo) CreateAtTop(ctx context.Context, todo model.Todo) (int, error) {
	var assigned int
	err := r.store.InTx(ctx, func(tx *sql.Tx) error {
		top, err := nextPendingTopSortOrderTx(ctx, tx)
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `
			INSERT INTO todos (id, title, note, completed, sort_order, created_at, updated_at, completed_at)
			VALUES (?, ?, ?, 0, ?, ?, ?, NULL)
		`, todo.ID, todo.Title, todo.Note, top, todo.CreatedAt, todo.UpdatedAt)
		if err != nil {
			return fmt.Errorf("insert todo: %w", err)
		}
		assigned = top
		return nil
	})
	if err != nil {
		return 0, err
	}
	return assigned, nil
}

func (r *TodoRepo) Update(ctx context.Context, id string, title string, note string, updatedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE todos
		SET title = ?, note = ?, updated_at = ?
		WHERE id = ?
	`, title, note, updatedAt, id)
	if err != nil {
		return fmt.Errorf("update todo: %w", err)
	}
	return requireAffected(res, "update todo")
}

func (r *TodoRepo) Complete(ctx context.Context, id string, completedAt string, updatedAt string) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE todos
		SET completed = 1, completed_at = ?, updated_at = ?
		WHERE id = ?
	`, completedAt, updatedAt, id)
	if err != nil {
		return fmt.Errorf("complete todo: %w", err)
	}
	return requireAffected(res, "complete todo")
}

// ReopenAtTop marks a completed todo as pending again and moves it to the top of
// the pending section atomically. It returns the assigned sort_order.
func (r *TodoRepo) ReopenAtTop(ctx context.Context, id string, updatedAt string) (int, error) {
	var assigned int
	err := r.store.InTx(ctx, func(tx *sql.Tx) error {
		top, err := nextPendingTopSortOrderTx(ctx, tx)
		if err != nil {
			return err
		}
		res, err := tx.ExecContext(ctx, `
			UPDATE todos
			SET completed = 0, completed_at = NULL, sort_order = ?, updated_at = ?
			WHERE id = ?
		`, top, updatedAt, id)
		if err != nil {
			return fmt.Errorf("reopen todo: %w", err)
		}
		if err := requireAffected(res, "reopen todo"); err != nil {
			return err
		}
		assigned = top
		return nil
	})
	if err != nil {
		return 0, err
	}
	return assigned, nil
}

func (r *TodoRepo) Reorder(ctx context.Context, orderedIDs []string, updatedAt string) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		for idx, id := range orderedIDs {
			res, err := tx.ExecContext(ctx, `
				UPDATE todos
				SET sort_order = ?, updated_at = ?
				WHERE id = ? AND completed = 0
			`, idx, updatedAt, id)
			if err != nil {
				return fmt.Errorf("reorder todo: %w", err)
			}
			if err := requireAffected(res, "reorder todo"); err != nil {
				return err
			}
		}
		return nil
	})
}

func (r *TodoRepo) Delete(ctx context.Context, id string) error {
	res, err := r.store.db.ExecContext(ctx, `
		DELETE FROM todos
		WHERE id = ?
	`, id)
	if err != nil {
		return fmt.Errorf("delete todo: %w", err)
	}
	return requireAffected(res, "delete todo")
}

func (r *TodoRepo) ClearCompleted(ctx context.Context) (int, error) {
	res, err := r.store.db.ExecContext(ctx, `
		DELETE FROM todos
		WHERE completed = 1
	`)
	if err != nil {
		return 0, fmt.Errorf("clear completed todos: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return 0, fmt.Errorf("clear completed todos rows affected: %w", err)
	}
	return int(affected), nil
}

func nextPendingTopSortOrderTx(ctx context.Context, tx *sql.Tx) (int, error) {
	var minOrder sql.NullInt64
	if err := tx.QueryRowContext(ctx, `
		SELECT MIN(sort_order)
		FROM todos
		WHERE completed = 0
	`).Scan(&minOrder); err != nil {
		return 0, fmt.Errorf("next todo sort order: %w", err)
	}
	if !minOrder.Valid {
		return 0, nil
	}
	return int(minOrder.Int64) - 1, nil
}

func scanTodoRow(scanner rowScanner) (model.Todo, error) {
	var (
		todo        model.Todo
		completed   int
		completedAt sql.NullString
	)
	if err := scanner.Scan(
		&todo.ID,
		&todo.Title,
		&todo.Note,
		&completed,
		&todo.SortOrder,
		&todo.CreatedAt,
		&todo.UpdatedAt,
		&completedAt,
	); err != nil {
		return model.Todo{}, err
	}
	todo.Completed = completed != 0
	if completedAt.Valid {
		value := completedAt.String
		todo.CompletedAt = &value
	}
	return todo, nil
}
