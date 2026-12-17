package service

import (
	"errors"
	"fmt"
	"math/rand"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

type todoTestClock struct {
	current time.Time
}

func (c *todoTestClock) next() string {
	c.current = c.current.Add(time.Second)
	return c.current.UTC().Format(time.RFC3339Nano)
}

func newTodoServiceForTest(t *testing.T) (*TodoService, *todoTestClock) {
	t.Helper()
	store, err := repo.Open(filepath.Join(t.TempDir(), "todos.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := store.Close(); closeErr != nil {
			t.Errorf("close store: %v", closeErr)
		}
	})
	clock := &todoTestClock{current: time.Date(2026, 12, 16, 8, 0, 0, 0, time.UTC)}
	svc := NewTodoService(repo.NewTodoRepo(store))
	svc.now = clock.next
	return svc, clock
}

func todoIDs(todos []model.Todo) []string {
	ids := make([]string, 0, len(todos))
	for _, todo := range todos {
		ids = append(ids, todo.ID)
	}
	return ids
}

func todoTitles(todos []model.Todo) []string {
	titles := make([]string, 0, len(todos))
	for _, todo := range todos {
		titles = append(titles, todo.Title)
	}
	return titles
}

func mustCreateTodo(t *testing.T, svc *TodoService, title string, note string) model.Todo {
	t.Helper()
	return mustCreateScopedTodo(t, svc, title, note, "short", "")
}

func mustCreateScopedTodo(t *testing.T, svc *TodoService, title string, note string, scope string, dueDate string) model.Todo {
	t.Helper()
	todo, err := svc.Create(t.Context(), title, note, scope, dueDate)
	if err != nil {
		t.Fatalf("create todo %q (%s): %v", title, scope, err)
	}
	return todo
}

func mustListTodos(t *testing.T, svc *TodoService) []model.Todo {
	t.Helper()
	todos, err := svc.List(t.Context())
	if err != nil {
		t.Fatalf("list todos: %v", err)
	}
	return todos
}

func TestTodoServiceOrderingLifecycle(t *testing.T) {
	ctx := t.Context()
	svc, _ := newTodoServiceForTest(t)

	empty := mustListTodos(t, svc)
	if empty == nil || len(empty) != 0 {
		t.Fatalf("expected non-nil empty todo slice, got %#v", empty)
	}

	a := mustCreateTodo(t, svc, "A", "")
	b := mustCreateTodo(t, svc, "B", "note b")
	c := mustCreateTodo(t, svc, "C", "")
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{c.ID, b.ID, a.ID}) {
		t.Fatalf("expected newest on top [C B A], got %v", todoTitles(mustListTodos(t, svc)))
	}

	// Reorder / move operations apply to the explicit pending order.
	if err := svc.Reorder(ctx, "short", []string{a.ID, c.ID, b.ID}); err != nil {
		t.Fatalf("reorder pending: %v", err)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{a.ID, c.ID, b.ID}) {
		t.Fatalf("expected reordered [A C B], got %v", todoTitles(mustListTodos(t, svc)))
	}
	// Simulate "move A down" then "move C up".
	if err := svc.Reorder(ctx, "short", []string{c.ID, a.ID, b.ID}); err != nil {
		t.Fatalf("move A down: %v", err)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{c.ID, a.ID, b.ID}) {
		t.Fatalf("expected [C A B], got %v", todoTitles(mustListTodos(t, svc)))
	}

	// Completing removes from pending and puts item at top of completed (latest completion first).
	completedA, err := svc.SetCompleted(ctx, a.ID, true)
	if err != nil {
		t.Fatalf("complete A: %v", err)
	}
	if !completedA.Completed || completedA.CompletedAt == nil {
		t.Fatalf("expected A completed with timestamp, got %+v", completedA)
	}
	completedC, err := svc.SetCompleted(ctx, c.ID, true)
	if err != nil {
		t.Fatalf("complete C: %v", err)
	}
	list := mustListTodos(t, svc)
	if got := todoIDs(list); !slices.Equal(got, []string{b.ID, c.ID, a.ID}) {
		t.Fatalf("expected pending [B] then completed [C A], got %v", todoTitles(list))
	}
	if list[0].Completed || !list[1].Completed || !list[2].Completed {
		t.Fatalf("expected statuses pending, completed, completed: %+v", list)
	}
	if completedC.CompletedAt == nil || completedA.CompletedAt == nil ||
		*completedC.CompletedAt <= *completedA.CompletedAt {
		t.Fatalf("expected C completed after A, got A=%v C=%v", completedA.CompletedAt, completedC.CompletedAt)
	}

	// Unchecking moves the item back to the top of pending, not its old slot.
	reopenedA, err := svc.SetCompleted(ctx, a.ID, false)
	if err != nil {
		t.Fatalf("uncomplete A: %v", err)
	}
	if reopenedA.Completed || reopenedA.CompletedAt != nil {
		t.Fatalf("expected A pending with nil completedAt, got %+v", reopenedA)
	}
	afterReopenList := mustListTodos(t, svc)
	if afterReopenList[0].ID != a.ID || afterReopenList[1].ID != b.ID ||
		afterReopenList[0].SortOrder >= afterReopenList[1].SortOrder {
		t.Fatalf("expected reopened A to sort above B, got %+v", afterReopenList)
	}
	if got := todoIDs(afterReopenList); !slices.Equal(got, []string{a.ID, b.ID, c.ID}) {
		t.Fatalf("expected pending [A B] then completed [C], got %v", todoTitles(afterReopenList))
	}

	// Completing B later places it above C in completed.
	if _, err := svc.SetCompleted(ctx, b.ID, true); err != nil {
		t.Fatalf("complete B: %v", err)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{a.ID, b.ID, c.ID}) {
		t.Fatalf("expected pending [A] then completed [B C], got %v", todoTitles(mustListTodos(t, svc)))
	}

	removed, err := svc.ClearCompleted(ctx, "short")
	if err != nil {
		t.Fatalf("clear completed: %v", err)
	}
	if removed != 2 {
		t.Fatalf("expected 2 completed removed, got %d", removed)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{a.ID}) {
		t.Fatalf("expected only A after clearing completed, got %v", todoTitles(mustListTodos(t, svc)))
	}
	removed, err = svc.ClearCompleted(ctx, "short")
	if err != nil || removed != 0 {
		t.Fatalf("expected 0 removed on second clear, got %d (%v)", removed, err)
	}

	// A new todo after pending was drained still lands at the top with order 0.
	_ = svc.Delete(ctx, a.ID)
	if got := mustListTodos(t, svc); len(got) != 0 {
		t.Fatalf("expected empty list after deleting A, got %+v", got)
	}
	d := mustCreateTodo(t, svc, "D", "")
	e := mustCreateTodo(t, svc, "E", "")
	if d.SortOrder != 0 || e.SortOrder >= d.SortOrder {
		t.Fatalf("expected fresh pending orders d=0, e<0, got d=%d e=%d", d.SortOrder, e.SortOrder)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{e.ID, d.ID}) {
		t.Fatalf("expected [E D], got %v", todoTitles(mustListTodos(t, svc)))
	}

	if err := svc.Delete(ctx, e.ID); err != nil {
		t.Fatalf("delete E: %v", err)
	}
	if err := svc.Delete(ctx, d.ID); err != nil {
		t.Fatalf("delete D: %v", err)
	}
	if got := mustListTodos(t, svc); len(got) != 0 {
		t.Fatalf("expected empty list after deletes, got %+v", got)
	}
}

func TestTodoServiceReorderValidation(t *testing.T) {
	ctx := t.Context()
	svc, _ := newTodoServiceForTest(t)

	a := mustCreateTodo(t, svc, "A", "")
	b := mustCreateTodo(t, svc, "B", "")
	c := mustCreateTodo(t, svc, "C", "")
	done := mustCreateTodo(t, svc, "Done", "")
	if _, err := svc.SetCompleted(ctx, done.ID, true); err != nil {
		t.Fatalf("complete done: %v", err)
	}

	cases := []struct {
		name string
		ids  []string
	}{
		{name: "empty id", ids: []string{a.ID, ""}},
		{name: "whitespace id", ids: []string{a.ID, "   "}},
		{name: "duplicate", ids: []string{a.ID, a.ID, b.ID}},
		{name: "unknown", ids: []string{a.ID, b.ID, "missing-id"}},
		{name: "missing pending", ids: []string{a.ID, b.ID}},
		{name: "completed not allowed", ids: []string{a.ID, b.ID, c.ID, done.ID}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := svc.Reorder(ctx, "short", tc.ids); !errors.Is(err, model.ErrValidation) {
				t.Fatalf("expected ErrValidation, got %v", err)
			}
		})
	}

	// Failed reorder attempts must not mutate stored order.
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{c.ID, b.ID, a.ID, done.ID}) {
		t.Fatalf("expected order unchanged after rejected reorders, got %v", todoTitles(mustListTodos(t, svc)))
	}

	if err := svc.Reorder(ctx, "short", []string{b.ID, c.ID, a.ID}); err != nil {
		t.Fatalf("valid reorder failed: %v", err)
	}
	if got := todoIDs(mustListTodos(t, svc)); !slices.Equal(got, []string{b.ID, c.ID, a.ID, done.ID}) {
		t.Fatalf("expected [B C A] then [Done], got %v", todoTitles(mustListTodos(t, svc)))
	}

	if err := svc.Reorder(ctx, "short", []string{}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation when pending todos are omitted, got %v", err)
	}

	// Once no pending todos remain, an empty reorder is a valid no-op.
	for _, id := range []string{b.ID, c.ID, a.ID} {
		if _, err := svc.SetCompleted(ctx, id, true); err != nil {
			t.Fatalf("complete %s: %v", id, err)
		}
	}
	if err := svc.Reorder(ctx, "short", nil); err != nil {
		t.Fatalf("expected empty reorder no-op with no pending todos, got %v", err)
	}
}

func TestTodoServiceScopesAndDueDates(t *testing.T) {
	ctx := t.Context()
	svc, _ := newTodoServiceForTest(t)

	shortA := mustCreateScopedTodo(t, svc, "短期A", "", "short", "2026-12-18")
	if shortA.Scope != model.TodoScopeShort || shortA.DueDate == nil || *shortA.DueDate != "2026-12-18" {
		t.Fatalf("expected short todo with due date, got %+v", shortA)
	}
	longA := mustCreateScopedTodo(t, svc, "长期A", "", "long", "")
	if longA.Scope != model.TodoScopeLong || longA.DueDate != nil {
		t.Fatalf("expected long todo without due date, got %+v", longA)
	}
	shortB := mustCreateScopedTodo(t, svc, "短期B", "", "short", "")
	longB := mustCreateScopedTodo(t, svc, "长期B", "", "long", "")

	// Pending lists are independent and newest lands on top of its own scope only.
	list := mustListTodos(t, svc)
	pendingByScope := map[model.TodoScope][]string{}
	for _, item := range list {
		if !item.Completed {
			pendingByScope[item.Scope] = append(pendingByScope[item.Scope], item.ID)
		}
	}
	if !slices.Equal(pendingByScope[model.TodoScopeShort], []string{shortB.ID, shortA.ID}) {
		t.Fatalf("unexpected short pending order: %v", pendingByScope[model.TodoScopeShort])
	}
	if !slices.Equal(pendingByScope[model.TodoScopeLong], []string{longB.ID, longA.ID}) {
		t.Fatalf("unexpected long pending order: %v", pendingByScope[model.TodoScopeLong])
	}

	// Reorder validates per scope: mixing groups or omitting a group member is rejected.
	if err := svc.Reorder(ctx, "short", []string{shortA.ID, shortB.ID, longA.ID}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected mixed-scope reorder rejected, got %v", err)
	}
	if err := svc.Reorder(ctx, "short", []string{shortA.ID}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected missing short pending rejected, got %v", err)
	}
	if err := svc.Reorder(ctx, "long", []string{longB.ID}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected missing long pending rejected, got %v", err)
	}
	if err := svc.Reorder(ctx, "short", []string{shortA.ID, shortB.ID}); err != nil {
		t.Fatalf("reorder short: %v", err)
	}
	// Long order is untouched by the short reorder.
	list = mustListTodos(t, svc)
	var longOrder []string
	for _, item := range list {
		if item.Scope == model.TodoScopeLong && !item.Completed {
			longOrder = append(longOrder, item.ID)
		}
	}
	if !slices.Equal(longOrder, []string{longB.ID, longA.ID}) {
		t.Fatalf("long order changed after short reorder: %v", longOrder)
	}
	if err := svc.Reorder(ctx, "long", []string{longA.ID, longB.ID}); err != nil {
		t.Fatalf("reorder long: %v", err)
	}
	// Switching scope moves the pending todo to the top of the target scope and clears due date.
	moved, err := svc.Update(ctx, shortA.ID, "短期A转长期", "", "long", "")
	if err != nil {
		t.Fatalf("move short to long: %v", err)
	}
	if moved.Scope != model.TodoScopeLong || moved.DueDate != nil {
		t.Fatalf("expected moved long todo without due date, got %+v", moved)
	}
	longPendingOrder := func() []string {
		var ids []string
		for _, item := range mustListTodos(t, svc) {
			if item.Scope == model.TodoScopeLong && !item.Completed {
				ids = append(ids, item.ID)
			}
		}
		return ids
	}
	if got := longPendingOrder(); !slices.Equal(got, []string{shortA.ID, longA.ID, longB.ID}) {
		t.Fatalf("expected moved todo at top of long scope, got %v", got)
	}

	// Completing and clearing completed stays isolated per scope.
	if _, err := svc.SetCompleted(ctx, shortB.ID, true); err != nil {
		t.Fatalf("complete short B: %v", err)
	}
	if _, err := svc.SetCompleted(ctx, longB.ID, true); err != nil {
		t.Fatalf("complete long B: %v", err)
	}
	removed, err := svc.ClearCompleted(ctx, "short")
	if err != nil || removed != 1 {
		t.Fatalf("clear short completed: removed=%d err=%v", removed, err)
	}
	if got := len(mustListTodos(t, svc)); got != 3 {
		t.Fatalf("expected long completed to survive short clear, got %d todos", got)
	}
	// Reopening a completed todo puts it at the top of its own scope.
	if _, err := svc.SetCompleted(ctx, longB.ID, false); err != nil {
		t.Fatalf("reopen long B: %v", err)
	}
	if got := longPendingOrder(); !slices.Equal(got, []string{longB.ID, shortA.ID, longA.ID}) {
		t.Fatalf("expected reopened long B at top of long scope, got %v", got)
	}
}

func TestTodoServiceValidationAndLimits(t *testing.T) {
	ctx := t.Context()
	svc, _ := newTodoServiceForTest(t)

	if _, err := svc.Create(ctx, "   \t\n ", "note", "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank title, got %v", err)
	}
	if _, err := svc.Create(ctx, strings.Repeat("长", MaxTodoTitleRunes+1), "", "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for overlong title, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", strings.Repeat("备", MaxTodoNoteRunes+1), "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for overlong note, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", "", "weekly", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for unknown scope, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", "", "short", "2026-02-30"); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for impossible due date, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", "", "short", "2026-1-5"); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for non-padded due date, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", "", "short", "2026-12-18T00:00:00Z"); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for non-date due date, got %v", err)
	}
	if _, err := svc.Create(ctx, "ok", "", "long", "2026-12-18"); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for long-term due date, got %v", err)
	}

	edited := mustCreateTodo(t, svc, "  "+strings.Repeat("好", MaxTodoTitleRunes)+"  ", "  "+strings.Repeat("注", MaxTodoNoteRunes)+"  ")
	if len([]rune(edited.Title)) != MaxTodoTitleRunes {
		t.Fatalf("expected trimmed title length %d, got %d", MaxTodoTitleRunes, len([]rune(edited.Title)))
	}
	if strings.HasPrefix(edited.Title, " ") || strings.HasPrefix(edited.Note, " ") {
		t.Fatalf("expected title and note to be trimmed, got %q / %q", edited.Title, edited.Note)
	}

	trimmed := mustCreateTodo(t, svc, "  买牛奶  ", "  两盒\n低脂  ")
	if trimmed.Title != "买牛奶" || trimmed.Note != "两盒\n低脂" {
		t.Fatalf("expected trimmed title/note, got %q / %q", trimmed.Title, trimmed.Note)
	}

	if err := svc.Reorder(ctx, "short", []string{}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation reordering with missing pending id, got %v", err)
	}
	if err := svc.Reorder(ctx, "weekly", nil); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for unknown reorder scope, got %v", err)
	}

	if _, err := svc.Update(ctx, "  ", "标题", "", "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank id, got %v", err)
	}
	if _, err := svc.Update(ctx, "missing", "标题", "", "short", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for unknown update id, got %v", err)
	}
	if _, err := svc.Update(ctx, trimmed.ID, " ", "", "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank update title, got %v", err)
	}
	if _, err := svc.Update(ctx, trimmed.ID, strings.Repeat("x", MaxTodoTitleRunes+1), "", "short", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for overlong update title, got %v", err)
	}
	updated, err := svc.Update(ctx, trimmed.ID, "  买酸奶  ", "  一盒  ", "short", "2026-12-20")
	if err != nil {
		t.Fatalf("update todo: %v", err)
	}
	if updated.Title != "买酸奶" || updated.Note != "一盒" || updated.ID != trimmed.ID || updated.DueDate == nil || *updated.DueDate != "2026-12-20" {
		t.Fatalf("unexpected updated todo: %+v", updated)
	}

	if _, err := svc.SetCompleted(ctx, "missing", true); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound completing unknown todo, got %v", err)
	}
	if _, err := svc.SetCompleted(ctx, " ", true); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation completing blank id, got %v", err)
	}
	if err := svc.Delete(ctx, "missing"); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound deleting unknown todo, got %v", err)
	}
	if err := svc.Delete(ctx, " "); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation deleting blank id, got %v", err)
	}

	// Repeating a completion state is idempotent and preserves completedAt.
	done1, err := svc.SetCompleted(ctx, trimmed.ID, true)
	if err != nil {
		t.Fatalf("complete todo: %v", err)
	}
	done2, err := svc.SetCompleted(ctx, trimmed.ID, true)
	if err != nil {
		t.Fatalf("complete todo again: %v", err)
	}
	if done1.CompletedAt == nil || done2.CompletedAt == nil || *done1.CompletedAt != *done2.CompletedAt {
		t.Fatalf("expected idempotent complete to keep completedAt, got %v vs %v", done1.CompletedAt, done2.CompletedAt)
	}
	pending1, err := svc.SetCompleted(ctx, trimmed.ID, false)
	if err != nil {
		t.Fatalf("uncomplete todo: %v", err)
	}
	pending2, err := svc.SetCompleted(ctx, trimmed.ID, false)
	if err != nil {
		t.Fatalf("uncomplete todo again: %v", err)
	}
	if pending1.SortOrder != pending2.SortOrder || pending1.Completed || pending2.Completed {
		t.Fatalf("expected idempotent uncomplete, got %+v vs %+v", pending1, pending2)
	}

	// Validation errors must never echo title/note payloads.
	const secretTitle = "SENTINEL-TITLE-SECRET"
	const secretNote = "SENTINEL-NOTE-SECRET"
	_, err = svc.Create(ctx, "  ", secretNote, "short", "")
	if err == nil || strings.Contains(err.Error(), secretNote) || strings.Contains(err.Error(), secretTitle) {
		t.Fatalf("expected blank-title error without payload leak, got %v", err)
	}
	_, err = svc.Update(ctx, "missing", secretTitle, secretNote, "short", "")
	if err == nil || strings.Contains(err.Error(), secretTitle) || strings.Contains(err.Error(), secretNote) {
		t.Fatalf("expected unknown-id error without payload leak, got %v", err)
	}
}

func TestTodoServiceRandomSequenceMatchesReferenceModel(t *testing.T) {
	ctx := t.Context()
	svc, _ := newTodoServiceForTest(t)
	rng := rand.New(rand.NewSource(20261216))

	type refTodo struct {
		id    string
		title string
		note  string
	}
	var pending []refTodo
	var completed []refTodo

	findTodo := func(id string) (refTodo, bool, bool) {
		for _, item := range pending {
			if item.id == id {
				return item, true, false
			}
		}
		for _, item := range completed {
			if item.id == id {
				return item, true, true
			}
		}
		return refTodo{}, false, false
	}
	removeFrom := func(list []refTodo, id string) []refTodo {
		out := make([]refTodo, 0, len(list))
		for _, item := range list {
			if item.id != id {
				out = append(out, item)
			}
		}
		return out
	}
	assertMatches := func(step int, op string) {
		t.Helper()
		list := mustListTodos(t, svc)
		if len(list) != len(pending)+len(completed) {
			t.Fatalf("step %d (%s): expected %d todos, got %d", step, op, len(pending)+len(completed), len(list))
		}
		index := 0
		lastPendingOrder := 0
		for _, want := range pending {
			if index >= len(list) {
				t.Fatalf("step %d (%s): missing pending todo %q", step, op, want.title)
			}
			got := list[index]
			if got.ID != want.id || got.Completed || got.CompletedAt != nil || got.Title != want.title || got.Note != want.note {
				t.Fatalf("step %d (%s): pending mismatch at %d: got %+v, want %+v", step, op, index, got, want)
			}
			if index > 0 && got.SortOrder <= lastPendingOrder {
				t.Fatalf("step %d (%s): pending sort orders must be strictly increasing, got %d after %d", step, op, got.SortOrder, lastPendingOrder)
			}
			lastPendingOrder = got.SortOrder
			index++
		}
		var prevCompletedAt string
		for _, want := range completed {
			if index >= len(list) {
				t.Fatalf("step %d (%s): missing completed todo %q", step, op, want.title)
			}
			got := list[index]
			if got.ID != want.id || !got.Completed || got.Title != want.title || got.Note != want.note || got.CompletedAt == nil {
				t.Fatalf("step %d (%s): completed mismatch at %d: got %+v, want %+v", step, op, index, got, want)
			}
			if prevCompletedAt != "" && *got.CompletedAt >= prevCompletedAt {
				t.Fatalf("step %d (%s): completed must be newest completion first, got %s after %s", step, op, *got.CompletedAt, prevCompletedAt)
			}
			prevCompletedAt = *got.CompletedAt
			index++
		}
	}

	const steps = 400
	for step := 0; step < steps; step++ {
		action := rng.Intn(100)
		switch {
		case action < 30 || (len(pending) == 0 && len(completed) == 0):
			title := fmt.Sprintf("任务-%d-%d", step, rng.Intn(1000))
			note := ""
			if rng.Intn(2) == 0 {
				note = fmt.Sprintf("备注-%d", step)
			}
			created := mustCreateTodo(t, svc, "  "+title+"  ", " "+note+" ")
			ref := refTodo{id: created.ID, title: title, note: note}
			pending = append([]refTodo{ref}, pending...)
			assertMatches(step, "create")
		case action < 50:
			// Toggle a random item between pending and completed.
			pool := make([]refTodo, 0, len(pending)+len(completed))
			pool = append(pool, pending...)
			pool = append(pool, completed...)
			target := pool[rng.Intn(len(pool))]
			_, _, isCompleted := findTodo(target.id)
			if isCompleted {
				if _, err := svc.SetCompleted(ctx, target.id, false); err != nil {
					t.Fatalf("step %d uncomplete: %v", step, err)
				}
				completed = removeFrom(completed, target.id)
				pending = append([]refTodo{target}, pending...)
				assertMatches(step, "uncomplete")
			} else {
				if _, err := svc.SetCompleted(ctx, target.id, true); err != nil {
					t.Fatalf("step %d complete: %v", step, err)
				}
				pending = removeFrom(pending, target.id)
				completed = append([]refTodo{target}, completed...)
				assertMatches(step, "complete")
			}
		case action < 70 && len(pending) > 1:
			ids := make([]string, 0, len(pending))
			for _, item := range pending {
				ids = append(ids, item.id)
			}
			// Swap two positions (mirrors move up/down behavior) and occasionally shuffle fully.
			i := rng.Intn(len(ids))
			j := rng.Intn(len(ids))
			ids[i], ids[j] = ids[j], ids[i]
			if rng.Intn(3) == 0 {
				rng.Shuffle(len(ids), func(a, b int) { ids[a], ids[b] = ids[b], ids[a] })
			}
			if err := svc.Reorder(ctx, "short", ids); err != nil {
				t.Fatalf("step %d reorder: %v", step, err)
			}
			byID := make(map[string]refTodo, len(pending))
			for _, item := range pending {
				byID[item.id] = item
			}
			next := make([]refTodo, 0, len(pending))
			for _, id := range ids {
				next = append(next, byID[id])
			}
			pending = next
			assertMatches(step, "reorder")
		case action < 85:
			// Update title/note of a random item.
			pool := make([]refTodo, 0, len(pending)+len(completed))
			pool = append(pool, pending...)
			pool = append(pool, completed...)
			target := pool[rng.Intn(len(pool))]
			newTitle := fmt.Sprintf("改名-%d", step)
			newNote := fmt.Sprintf("新备注-%d", step)
			if _, err := svc.Update(ctx, target.id, " "+newTitle+" ", " "+newNote+" ", "short", ""); err != nil {
				t.Fatalf("step %d update: %v", step, err)
			}
			for idx := range pending {
				if pending[idx].id == target.id {
					pending[idx].title = newTitle
					pending[idx].note = newNote
				}
			}
			for idx := range completed {
				if completed[idx].id == target.id {
					completed[idx].title = newTitle
					completed[idx].note = newNote
				}
			}
			assertMatches(step, "update")
		case action < 93:
			pool := make([]refTodo, 0, len(pending)+len(completed))
			pool = append(pool, pending...)
			pool = append(pool, completed...)
			target := pool[rng.Intn(len(pool))]
			_, _, isCompleted := findTodo(target.id)
			if err := svc.Delete(ctx, target.id); err != nil {
				t.Fatalf("step %d delete: %v", step, err)
			}
			if isCompleted {
				completed = removeFrom(completed, target.id)
			} else {
				pending = removeFrom(pending, target.id)
			}
			assertMatches(step, "delete")
		default:
			removed, err := svc.ClearCompleted(ctx, "short")
			if err != nil {
				t.Fatalf("step %d clear completed: %v", step, err)
			}
			if removed != len(completed) {
				t.Fatalf("step %d clear completed: removed=%d want=%d", step, removed, len(completed))
			}
			completed = nil
			assertMatches(step, "clear-completed")
		}
	}
}
