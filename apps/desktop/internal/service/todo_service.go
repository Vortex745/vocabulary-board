package service

import (
	"cmp"
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

const (
	MaxTodoTitleRunes = 200
	MaxTodoNoteRunes  = 2000
	todoDateLayout    = "2006-01-02"
)

type TodoService struct {
	todos *repo.TodoRepo
	now   func() string
}

func NewTodoService(todos *repo.TodoRepo) *TodoService {
	return &TodoService{
		todos: todos,
		now:   repo.NowRFC3339,
	}
}

func (s *TodoService) List(ctx context.Context) (result []model.Todo, err error) {
	ctx, end := startServiceSpan(ctx, "TodoService.List")
	defer func() {
		pending, completed := countTodoStatuses(result)
		end(
			err,
			attribute.Int("result.count", len(result)),
			attribute.Int("result.pending_count", pending),
			attribute.Int("result.completed_count", completed),
		)
	}()

	rows, err := s.todos.List(ctx)
	if err != nil {
		return nil, err
	}
	sortTodosForDisplay(rows)
	if rows == nil {
		return []model.Todo{}, nil
	}
	return rows, nil
}

func (s *TodoService) Create(ctx context.Context, title string, note string, scope string, dueDate string) (created model.Todo, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"TodoService.Create",
		attribute.Bool("todo.has_note", strings.TrimSpace(note) != ""),
	)
	defer func() { end(err) }()

	cleanTitle, err := validateTodoTitle(title)
	if err != nil {
		return model.Todo{}, err
	}
	cleanNote, err := validateTodoNote(note)
	if err != nil {
		return model.Todo{}, err
	}
	cleanScope, err := validateTodoScope(scope)
	if err != nil {
		return model.Todo{}, err
	}
	cleanDueDate, err := validateTodoDueDate(cleanScope, dueDate)
	if err != nil {
		return model.Todo{}, err
	}
	id, err := repo.NewID()
	if err != nil {
		return model.Todo{}, err
	}
	now := s.now()
	todo := model.Todo{
		ID:        id,
		Title:     cleanTitle,
		Note:      cleanNote,
		Scope:     cleanScope,
		DueDate:   cleanDueDate,
		Completed: false,
		CreatedAt: now,
		UpdatedAt: now,
	}
	sortOrder, err := s.todos.CreateAtTop(ctx, todo)
	if err != nil {
		return model.Todo{}, err
	}
	todo.SortOrder = sortOrder
	return todo, nil
}

func (s *TodoService) Update(ctx context.Context, id string, title string, note string, scope string, dueDate string) (updated model.Todo, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"TodoService.Update",
		attribute.Bool("todo.has_note", strings.TrimSpace(note) != ""),
	)
	defer func() { end(err) }()

	if strings.TrimSpace(id) == "" {
		return model.Todo{}, fmt.Errorf("%w: todo id is required", model.ErrValidation)
	}
	cleanTitle, err := validateTodoTitle(title)
	if err != nil {
		return model.Todo{}, err
	}
	cleanNote, err := validateTodoNote(note)
	if err != nil {
		return model.Todo{}, err
	}
	cleanScope, err := validateTodoScope(scope)
	if err != nil {
		return model.Todo{}, err
	}
	cleanDueDate, err := validateTodoDueDate(cleanScope, dueDate)
	if err != nil {
		return model.Todo{}, err
	}

	existing, err := s.todos.GetByID(ctx, id)
	if err != nil {
		return model.Todo{}, err
	}
	moveToTop := existing.Scope != cleanScope && !existing.Completed
	now := s.now()
	assignedOrder, err := s.todos.Update(ctx, id, cleanTitle, cleanNote, cleanScope, cleanDueDate, moveToTop, now)
	if err != nil {
		return model.Todo{}, err
	}
	existing.Title = cleanTitle
	existing.Note = cleanNote
	existing.Scope = cleanScope
	existing.DueDate = cleanDueDate
	if assignedOrder != nil {
		existing.SortOrder = *assignedOrder
	}
	existing.UpdatedAt = now
	return existing, nil
}

func (s *TodoService) SetCompleted(ctx context.Context, id string, completed bool) (updated model.Todo, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"TodoService.SetCompleted",
		attribute.Bool("todo.completed", completed),
	)
	var changed bool
	defer func() {
		if updated.ID != "" {
			end(err, attribute.Bool("todo.changed", changed))
		} else {
			end(err)
		}
	}()

	if strings.TrimSpace(id) == "" {
		return model.Todo{}, fmt.Errorf("%w: todo id is required", model.ErrValidation)
	}

	existing, err := s.todos.GetByID(ctx, id)
	if err != nil {
		return model.Todo{}, err
	}
	if existing.Completed == completed {
		return existing, nil
	}
	changed = true

	now := s.now()
	if completed {
		if err := s.todos.Complete(ctx, id, now, now); err != nil {
			return model.Todo{}, err
		}
		completedAt := now
		existing.Completed = true
		existing.CompletedAt = &completedAt
		existing.UpdatedAt = now
		return existing, nil
	}

	sortOrder, err := s.todos.ReopenAtTop(ctx, id, existing.Scope, now)
	if err != nil {
		return model.Todo{}, err
	}
	existing.Completed = false
	existing.CompletedAt = nil
	existing.SortOrder = sortOrder
	existing.UpdatedAt = now
	return existing, nil
}

func (s *TodoService) Reorder(ctx context.Context, scope string, orderedIDs []string) (err error) {
	ctx, end := startServiceSpan(
		ctx,
		"TodoService.Reorder",
		attribute.Int("item.count", len(orderedIDs)),
	)
	defer func() { end(err) }()

	cleanScope, err := validateTodoScope(scope)
	if err != nil {
		return err
	}
	all, err := s.todos.List(ctx)
	if err != nil {
		return err
	}
	pending := make(map[string]struct{}, len(all))
	for _, todo := range all {
		if !todo.Completed && todo.Scope == cleanScope {
			pending[todo.ID] = struct{}{}
		}
	}

	normalized := make([]string, 0, len(orderedIDs))
	seen := make(map[string]struct{}, len(orderedIDs))
	for _, raw := range orderedIDs {
		id := strings.TrimSpace(raw)
		if id == "" {
			return fmt.Errorf("%w: todo id cannot be empty", model.ErrValidation)
		}
		if _, dup := seen[id]; dup {
			return fmt.Errorf("%w: duplicate todo id %q", model.ErrValidation, id)
		}
		if _, ok := pending[id]; !ok {
			return fmt.Errorf("%w: todo %q is not a pending todo in scope %q", model.ErrValidation, id, cleanScope)
		}
		seen[id] = struct{}{}
		normalized = append(normalized, id)
	}
	if len(seen) != len(pending) {
		return fmt.Errorf("%w: reorder must include every pending todo in scope %q", model.ErrValidation, cleanScope)
	}
	if len(normalized) == 0 {
		return nil
	}
	return s.todos.Reorder(ctx, cleanScope, normalized, s.now())
}

func (s *TodoService) Delete(ctx context.Context, id string) (err error) {
	ctx, end := startServiceSpan(ctx, "TodoService.Delete")
	defer func() { end(err) }()

	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: todo id is required", model.ErrValidation)
	}
	return s.todos.Delete(ctx, id)
}

func (s *TodoService) ClearCompleted(ctx context.Context, scope string) (removed int, err error) {
	ctx, end := startServiceSpan(ctx, "TodoService.ClearCompleted")
	defer func() {
		end(err, attribute.Int("result.removed_count", removed))
	}()

	cleanScope, err := validateTodoScope(scope)
	if err != nil {
		return 0, err
	}
	return s.todos.ClearCompleted(ctx, cleanScope)
}

func validateTodoTitle(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", fmt.Errorf("%w: todo title is required", model.ErrValidation)
	}
	if utf8.RuneCountInString(trimmed) > MaxTodoTitleRunes {
		return "", fmt.Errorf("%w: todo title must be at most %d characters", model.ErrValidation, MaxTodoTitleRunes)
	}
	return trimmed, nil
}

func validateTodoNote(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if utf8.RuneCountInString(trimmed) > MaxTodoNoteRunes {
		return "", fmt.Errorf("%w: todo note must be at most %d characters", model.ErrValidation, MaxTodoNoteRunes)
	}
	return trimmed, nil
}

func validateTodoScope(raw string) (model.TodoScope, error) {
	switch scope := model.TodoScope(strings.TrimSpace(raw)); scope {
	case model.TodoScopeShort, model.TodoScopeLong:
		return scope, nil
	default:
		return "", fmt.Errorf("%w: todo scope must be short or long", model.ErrValidation)
	}
}

func validateTodoDueDate(scope model.TodoScope, raw string) (*string, error) {
	trimmed := strings.TrimSpace(raw)
	if scope == model.TodoScopeLong {
		if trimmed != "" {
			return nil, fmt.Errorf("%w: long-term todo does not accept a due date", model.ErrValidation)
		}
		return nil, nil
	}
	if trimmed == "" {
		return nil, nil
	}
	parsed, err := time.Parse(todoDateLayout, trimmed)
	if err != nil || parsed.Format(todoDateLayout) != trimmed {
		return nil, fmt.Errorf("%w: due date must be a valid YYYY-MM-DD date", model.ErrValidation)
	}
	return &trimmed, nil
}

func todoScopeRank(scope model.TodoScope) int {
	if scope == model.TodoScopeLong {
		return 1
	}
	return 0
}

func sortTodosForDisplay(todos []model.Todo) {
	slices.SortStableFunc(todos, func(a, b model.Todo) int {
		if a.Completed != b.Completed {
			if !a.Completed {
				return -1
			}
			return 1
		}
		if c := cmp.Compare(todoScopeRank(a.Scope), todoScopeRank(b.Scope)); c != 0 {
			return c
		}
		if !a.Completed {
			if c := cmp.Compare(a.SortOrder, b.SortOrder); c != 0 {
				return c
			}
			if c := compareTimestampDesc(a.CreatedAt, b.CreatedAt); c != 0 {
				return c
			}
			return cmp.Compare(a.ID, b.ID)
		}
		if c := compareOptionalTimestampDesc(a.CompletedAt, b.CompletedAt); c != 0 {
			return c
		}
		if c := compareTimestampDesc(a.UpdatedAt, b.UpdatedAt); c != 0 {
			return c
		}
		return cmp.Compare(a.ID, b.ID)
	})
}

func compareOptionalTimestampDesc(a, b *string) int {
	switch {
	case a == nil && b == nil:
		return 0
	case a == nil:
		return 1
	case b == nil:
		return -1
	default:
		return compareTimestampDesc(*a, *b)
	}
}

func countTodoStatuses(todos []model.Todo) (pending int, completed int) {
	for _, todo := range todos {
		if todo.Completed {
			completed++
		} else {
			pending++
		}
	}
	return pending, completed
}
