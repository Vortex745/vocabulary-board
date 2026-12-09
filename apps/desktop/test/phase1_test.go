package test

import (
	"database/sql"
	"encoding/json"
	"errors"
	"path/filepath"
	"regexp"
	"slices"
	"testing"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
	"vocabulary-board/desktop/internal/service"
)

type spyDesktopHost struct {
	clipboardHistory   []string
	clipboardErr       error
	hideCount          int
	hideAfterCopyCount int
	showCount          int
	toggleBoardCount   int
	hideTrayCount      int
	quitCount          int
	syncedThemes       []bool
	hotkeyCalls        [][2]string
	hotkeyErr          error
	openedDirs         []string
	openDirErr         error
	vaultLockedCount   int
	windowCtrl         *service.WindowController
	windowOps          service.WindowOps
}

func (s *spyDesktopHost) ensureWindowCtrl() *service.WindowController {
	if s.windowCtrl == nil {
		s.windowCtrl = service.NewWindowController()
	}
	return s.windowCtrl
}

type spyHideOnlyOps struct {
	onHide func()
}

func (o spyHideOnlyOps) Size() (int, int) {
	return service.NormalDefaultWidth, service.NormalDefaultHeight
}
func (o spyHideOnlyOps) IsMaximised() bool     { return false }
func (o spyHideOnlyOps) Maximise()             {}
func (o spyHideOnlyOps) UnMaximise()           {}
func (o spyHideOnlyOps) SetMinSize(int, int)   {}
func (o spyHideOnlyOps) SetSize(int, int)      {}
func (o spyHideOnlyOps) SetResizable(bool)     {}
func (o spyHideOnlyOps) SetAlwaysOnTop(bool)   {}
func (o spyHideOnlyOps) Hide()                 { o.onHide() }

func (s *spyDesktopHost) effectiveWindowOps() service.WindowOps {
	if s.windowOps != nil {
		return s.windowOps
	}
	return spyHideOnlyOps{onHide: s.HideWindow}
}

func (s *spyDesktopHost) SetClipboardText(text string) error {
	if s.clipboardErr != nil {
		return s.clipboardErr
	}
	s.clipboardHistory = append(s.clipboardHistory, text)
	return nil
}

func (s *spyDesktopHost) HideWindow() {
	s.hideCount++
}

func (s *spyDesktopHost) HideWindowAfterCopy() {
	s.hideAfterCopyCount++
	s.ensureWindowCtrl().HideAfterCopy(s.effectiveWindowOps())
}

func (s *spyDesktopHost) ShowWindow() {
	s.showCount++
}

func (s *spyDesktopHost) EmitToggleBoardMode() {
	s.toggleBoardCount++
}

func (s *spyDesktopHost) HideTrayMenu() {
	s.hideTrayCount++
}

func (s *spyDesktopHost) QuitApp() {
	s.quitCount++
}

func (s *spyDesktopHost) SyncTheme(isDark bool) {
	s.syncedThemes = append(s.syncedThemes, isDark)
}

func (s *spyDesktopHost) UpdateHotkey(oldHotkey, newHotkey string) error {
	s.hotkeyCalls = append(s.hotkeyCalls, [2]string{oldHotkey, newHotkey})
	if s.hotkeyErr != nil {
		return s.hotkeyErr
	}
	return nil
}

func (s *spyDesktopHost) OpenDir(dir string) error {
	s.openedDirs = append(s.openedDirs, dir)
	return s.openDirErr
}

func (s *spyDesktopHost) NotifyVaultLocked() {
	s.vaultLockedCount++
}

func (s *spyDesktopHost) WindowState() model.WindowState {
	return s.ensureWindowCtrl().State()
}

func (s *spyDesktopHost) EnterBoardMode() model.WindowState {
	return s.ensureWindowCtrl().EnterBoardMode(s.effectiveWindowOps())
}

func (s *spyDesktopHost) ExitBoardMode() model.WindowState {
	return s.ensureWindowCtrl().ExitBoardMode(s.effectiveWindowOps())
}

func (s *spyDesktopHost) SetBoardPinned(pinned bool) model.WindowState {
	return s.ensureWindowCtrl().SetBoardPinned(s.effectiveWindowOps(), pinned)
}

type phase1Harness struct {
	cfg     *config.Config
	store   *repo.Store
	session *crypto.VaultSession
	catRepo *repo.CategoryRepo
	tagRepo *repo.TagRepo
	prmRepo *repo.PromptRepo
	setRepo *repo.SettingsRepo
	catSvc  *service.CategoryService
	tagSvc  *service.TagService
	prmSvc  *service.PromptService
	setSvc  *service.SettingsService
	host    *spyDesktopHost
}

func newPhase1Harness(t *testing.T) *phase1Harness {
	t.Helper()
	dataDir := t.TempDir()
	cfg := &config.Config{
		DataDir: dataDir,
		DBPath:  filepath.Join(dataDir, config.DBFileName),
	}

	store, err := repo.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open sqlite store: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := store.Close(); closeErr != nil {
			t.Errorf("close sqlite store: %v", closeErr)
		}
	})

	session, err := crypto.NewVaultSession()
	if err != nil {
		t.Fatalf("new vault session: %v", err)
	}

	host := &spyDesktopHost{}
	catRepo := repo.NewCategoryRepo(store)
	tagRepo := repo.NewTagRepo(store)
	prmRepo := repo.NewPromptRepo(store)
	setRepo := repo.NewSettingsRepo(store)

	setSvc := service.NewSettingsService(cfg, setRepo, host)
	catSvc := service.NewCategoryService(catRepo, session)
	tagSvc := service.NewTagService(tagRepo, prmRepo, session)
	prmSvc := service.NewPromptService(prmRepo, catRepo, tagRepo, setSvc, session, host)

	return &phase1Harness{
		cfg:     cfg,
		store:   store,
		session: session,
		catRepo: catRepo,
		tagRepo: tagRepo,
		prmRepo: prmRepo,
		setRepo: setRepo,
		catSvc:  catSvc,
		tagSvc:  tagSvc,
		prmSvc:  prmSvc,
		setSvc:  setSvc,
		host:    host,
	}
}

func strPtr(s string) *string {
	return &s
}

func TestNewIDAndInTxRollback(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	uuidPattern := regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`)
	id1, err := repo.NewID()
	if err != nil {
		t.Fatalf("NewID failed: %v", err)
	}
	id2, err := repo.NewID()
	if err != nil {
		t.Fatalf("NewID second call failed: %v", err)
	}
	if !uuidPattern.MatchString(id1) || !uuidPattern.MatchString(id2) {
		t.Fatalf("expected RFC 4122 v4 UUIDs, got %q and %q", id1, id2)
	}
	if id1 == id2 {
		t.Fatalf("expected unique UUIDs, got duplicate %q", id1)
	}

	sentinel := errors.New("boom")
	err = h.store.InTx(ctx, func(tx *sql.Tx) error {
		_, execErr := tx.ExecContext(ctx,
			`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)`,
			"rollback_test", "value", repo.NowRFC3339(),
		)
		if execErr != nil {
			return execErr
		}
		return sentinel
	})
	if !errors.Is(err, sentinel) {
		t.Fatalf("expected sentinel error from InTx, got %v", err)
	}
	settingsMap, err := h.setRepo.GetAll(ctx)
	if err != nil {
		t.Fatalf("get settings after rollback: %v", err)
	}
	if _, exists := settingsMap["rollback_test"]; exists {
		t.Fatal("expected InTx insert to be rolled back on error")
	}
}

func TestCategoryCRUDAndDeleteMovesPromptsToUncategorized(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	emptyCats, err := h.catSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list empty categories: %v", err)
	}
	if emptyCats == nil || len(emptyCats) != 0 {
		t.Fatalf("expected non-nil empty category slice, got %#v", emptyCats)
	}
	rawJSON, err := json.Marshal(emptyCats)
	if err != nil || string(rawJSON) != "[]" {
		t.Fatalf("expected [] JSON for empty categories, got %s (%v)", string(rawJSON), err)
	}

	if _, err := h.catSvc.Create(ctx, model.SpacePublic, "   ", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank category name, got %v", err)
	}
	if _, err := h.catSvc.Create(ctx, model.SpaceKind("other"), "Valid", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for invalid space, got %v", err)
	}

	catA, err := h.catSvc.Create(ctx, model.SpacePublic, "  Coding  ", "")
	if err != nil {
		t.Fatalf("create catA: %v", err)
	}
	catB, err := h.catSvc.Create(ctx, model.SpacePublic, "Writing", "")
	if err != nil {
		t.Fatalf("create catB: %v", err)
	}
	catC, err := h.catSvc.Create(ctx, model.SpacePublic, "Review", "")
	if err != nil {
		t.Fatalf("create catC: %v", err)
	}

	if catA.Name != "Coding" || catA.SortOrder != 0 || catB.SortOrder != 1 || catC.SortOrder != 2 {
		t.Fatalf("unexpected created categories: %+v, %+v, %+v", catA, catB, catC)
	}

	renamedB, err := h.catSvc.Rename(ctx, catB.ID, "  Copywriting ", "")
	if err != nil {
		t.Fatalf("rename catB: %v", err)
	}
	if renamedB.Name != "Copywriting" {
		t.Fatalf("expected renamed name Copywriting, got %q", renamedB.Name)
	}
	if _, err := h.catSvc.Rename(ctx, "missing-id", "Name", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound renaming missing category, got %v", err)
	}

	if err := h.catSvc.Reorder(ctx, model.SpacePublic, []string{catA.ID, catA.ID}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for duplicate reorder IDs, got %v", err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpacePublic, []string{catA.ID, "nonexistent"}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for unknown reorder ID, got %v", err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpacePublic, []string{catC.ID, catA.ID, catB.ID}, ""); err != nil {
		t.Fatalf("reorder categories: %v", err)
	}

	listed, err := h.catSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list reordered categories: %v", err)
	}
	gotIDs := []string{listed[0].ID, listed[1].ID, listed[2].ID}
	wantIDs := []string{catC.ID, catA.ID, catB.ID}
	if !slices.Equal(gotIDs, wantIDs) {
		t.Fatalf("expected reordered IDs %v, got %v", wantIDs, gotIDs)
	}
	if listed[0].SortOrder != 0 || listed[1].SortOrder != 1 || listed[2].SortOrder != 2 {
		t.Fatalf("expected sort orders 0,1,2, got %+v", listed)
	}

	activePrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &catA.ID,
		Title:      "Active in Coding",
		Content:    "Explain {{topic}}",
	}, "")
	if err != nil {
		t.Fatalf("create activePrompt: %v", err)
	}
	trashedPrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &catA.ID,
		Title:      "Trashed in Coding",
		Content:    "Old draft",
	}, "")
	if err != nil {
		t.Fatalf("create trashedPrompt: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, trashedPrompt.ID, ""); err != nil {
		t.Fatalf("soft delete trashedPrompt: %v", err)
	}

	if err := h.catSvc.Delete(ctx, catA.ID, ""); err != nil {
		t.Fatalf("delete catA: %v", err)
	}
	if err := h.catSvc.Delete(ctx, catA.ID, ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound deleting already-deleted category, got %v", err)
	}

	activeUncat, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space:      model.SpacePublic,
		CategoryID: "uncategorized",
	}, "")
	if err != nil {
		t.Fatalf("list active uncategorized: %v", err)
	}
	if len(activeUncat) != 1 || activeUncat[0].ID != activePrompt.ID || activeUncat[0].CategoryID != nil {
		t.Fatalf("expected active prompt moved to uncategorized, got %+v", activeUncat)
	}

	trashedUncat, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space:      model.SpacePublic,
		CategoryID: "uncategorized",
		OnlyTrash:  true,
	}, "")
	if err != nil {
		t.Fatalf("list trashed uncategorized: %v", err)
	}
	if len(trashedUncat) != 1 || trashedUncat[0].ID != trashedPrompt.ID || trashedUncat[0].CategoryID != nil {
		t.Fatalf("expected trashed prompt moved to uncategorized, got %+v", trashedUncat)
	}
}

func TestPromptCRUDTagsSearchFilterAndSorting(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	emptyPrompts, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil {
		t.Fatalf("list empty prompts: %v", err)
	}
	if emptyPrompts == nil || len(emptyPrompts) != 0 {
		t.Fatalf("expected non-nil empty prompt slice, got %#v", emptyPrompts)
	}

	if _, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "   ",
		Content: "Valid content",
	}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank title, got %v", err)
	}
	if _, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Valid title",
		Content: "  \n\t ",
	}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank content, got %v", err)
	}
	if _, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: strPtr("no-such-category"),
		Title:      "Title",
		Content:    "Content",
	}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for unknown categoryId, got %v", err)
	}
	if _, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space:  model.SpacePublic,
		SortBy: model.PromptSortBy("badSort"),
	}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for invalid sortBy, got %v", err)
	}

	catWork, err := h.catSvc.Create(ctx, model.SpacePublic, "Work", "")
	if err != nil {
		t.Fatalf("create catWork: %v", err)
	}

	p1, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &catWork.ID,
		Title:      "  SQL Optimizer  ",
		Content:    "  Keep 100% indentation:\n  SELECT * FROM foo_bar;",
		Tags:       []string{" Go ", "", "SQL", "go", "  ", "SQLite"},
	}, "")
	if err != nil {
		t.Fatalf("create p1: %v", err)
	}
	if p1.Title != "SQL Optimizer" {
		t.Fatalf("expected trimmed title, got %q", p1.Title)
	}
	if p1.Content != "  Keep 100% indentation:\n  SELECT * FROM foo_bar;" {
		t.Fatalf("expected content formatting preserved, got %q", p1.Content)
	}
	if !slices.Equal(p1.Tags, []string{"Go", "SQL", "SQLite"}) {
		t.Fatalf("expected normalized tags [Go SQL SQLite], got %v", p1.Tags)
	}

	p2, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: nil,
		Title:      "Bug Triage",
		Content:    "Reproduce {{issue}} carefully",
		Tags:       nil,
	}, "")
	if err != nil {
		t.Fatalf("create p2: %v", err)
	}
	if p2.Tags == nil || len(p2.Tags) != 0 {
		t.Fatalf("expected non-nil empty tags slice, got %#v", p2.Tags)
	}

	p3, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &catWork.ID,
		Title:      "Release Checklist",
		Content:    "Verify build and changelog",
		Tags:       []string{"golang", "ops"},
	}, "")
	if err != nil {
		t.Fatalf("create p3: %v", err)
	}

	updatedP1, err := h.prmSvc.Update(ctx, p1.ID, model.UpdatePromptInput{
		CategoryID: &catWork.ID,
		Title:      "SQL Query Tuner",
		Content:    p1.Content,
		Tags:       []string{"Go", "Database", "go"},
	}, "")
	if err != nil {
		t.Fatalf("update p1: %v", err)
	}
	if updatedP1.Title != "SQL Query Tuner" || !slices.Equal(updatedP1.Tags, []string{"Go", "Database"}) {
		t.Fatalf("unexpected updated p1: %+v", updatedP1)
	}

	setMetrics := func(id string, copies int, created string, updated string) {
		t.Helper()
		if _, err := h.store.DB().ExecContext(ctx,
			`UPDATE prompts SET copy_count = ?, created_at = ?, updated_at = ? WHERE id = ?`,
			copies, created, updated, id,
		); err != nil {
			t.Fatalf("set metrics for %s: %v", id, err)
		}
	}
	setMetrics(p1.ID, 10, "2026-12-01T00:00:01Z", "2026-12-01T00:00:30Z")
	setMetrics(p2.ID, 2, "2026-12-01T00:00:02Z", "2026-12-01T00:00:10Z")
	setMetrics(p3.ID, 5, "2026-12-01T00:00:03Z", "2026-12-01T00:00:20Z")

	byUpdated, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil {
		t.Fatalf("list default sort: %v", err)
	}
	if !slices.Equal([]string{byUpdated[0].ID, byUpdated[1].ID, byUpdated[2].ID}, []string{p1.ID, p3.ID, p2.ID}) {
		t.Fatalf("unexpected updatedAt order: %v", []string{byUpdated[0].ID, byUpdated[1].ID, byUpdated[2].ID})
	}

	byCopyCount, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space:  model.SpacePublic,
		SortBy: model.SortByCopyCount,
	}, "")
	if err != nil {
		t.Fatalf("list copyCount sort: %v", err)
	}
	if !slices.Equal([]string{byCopyCount[0].ID, byCopyCount[1].ID, byCopyCount[2].ID}, []string{p1.ID, p3.ID, p2.ID}) {
		t.Fatalf("unexpected copyCount order: %v", []string{byCopyCount[0].ID, byCopyCount[1].ID, byCopyCount[2].ID})
	}

	byCreated, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space:  model.SpacePublic,
		SortBy: model.SortByCreatedAt,
	}, "")
	if err != nil {
		t.Fatalf("list createdAt sort: %v", err)
	}
	if !slices.Equal([]string{byCreated[0].ID, byCreated[1].ID, byCreated[2].ID}, []string{p3.ID, p2.ID, p1.ID}) {
		t.Fatalf("unexpected createdAt order: %v", []string{byCreated[0].ID, byCreated[1].ID, byCreated[2].ID})
	}

	assertSearchIDs := func(filter model.PromptFilter, want ...string) {
		t.Helper()
		res, err := h.prmSvc.List(ctx, filter, "")
		if err != nil {
			t.Fatalf("list with filter %+v failed: %v", filter, err)
		}
		got := make([]string, 0, len(res))
		for _, item := range res {
			got = append(got, item.ID)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("filter %+v: expected %v, got %v", filter, want, got)
		}
	}

	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "tuner"}, p1.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "100%"}, p1.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "foo_bar"}, p1.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "1000"})
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "changelog"}, p3.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "DATABASE"}, p1.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Query: "["})
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, Tag: "go"}, p1.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, CategoryID: "uncategorized"}, p2.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, CategoryID: "all"}, p1.ID, p3.ID, p2.ID)
	assertSearchIDs(model.PromptFilter{Space: model.SpacePublic, CategoryID: catWork.ID}, p1.ID, p3.ID)
}

func TestPromptTrashLifecycleAndSpaceIsolation(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	p1, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Prompt One",
		Content: "Body 1",
	}, "")
	if err != nil {
		t.Fatalf("create p1: %v", err)
	}
	p2, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Prompt Two",
		Content: "Body 2",
	}, "")
	if err != nil {
		t.Fatalf("create p2: %v", err)
	}
	p3, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Prompt Three",
		Content: "Body 3",
	}, "")
	if err != nil {
		t.Fatalf("create p3: %v", err)
	}

	vaultTrashedID, err := repo.NewID()
	if err != nil {
		t.Fatalf("new id: %v", err)
	}
	now := repo.NowRFC3339()
	if err := h.prmRepo.Create(ctx, repo.PromptRow{
		Prompt: model.Prompt{
			ID:        vaultTrashedID,
			Space:     model.SpaceVault,
			Title:     "",
			Content:   "",
			Tags:      []string{},
			CreatedAt: now,
			UpdatedAt: now,
			DeletedAt: &now,
		},
		PayloadCiphertext: []byte("cipher"),
		PayloadNonce:      []byte("nonce"),
	}); err != nil {
		t.Fatalf("seed vault trashed prompt: %v", err)
	}

	if err := h.prmSvc.SoftDelete(ctx, p1.ID, ""); err != nil {
		t.Fatalf("soft delete p1: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, p2.ID, ""); err != nil {
		t.Fatalf("soft delete p2: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, p1.ID, ""); err != nil {
		t.Fatalf("idempotent soft delete p1: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, "missing", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on missing soft delete, got %v", err)
	}

	active, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil {
		t.Fatalf("list active: %v", err)
	}
	if len(active) != 1 || active[0].ID != p3.ID {
		t.Fatalf("expected only p3 active, got %+v", active)
	}

	trashed, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic, OnlyTrash: true}, "")
	if err != nil {
		t.Fatalf("list trash: %v", err)
	}
	if len(trashed) != 2 {
		t.Fatalf("expected 2 trashed prompts, got %d", len(trashed))
	}

	if _, err := h.prmSvc.RecordCopy(ctx, p1.ID, "", ""); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed RecordCopy, got %v", err)
	}
	if _, err := h.prmSvc.Update(ctx, p1.ID, model.UpdatePromptInput{Title: "x", Content: "y"}, ""); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed Update, got %v", err)
	}

	if err := h.prmSvc.PermanentDelete(ctx, p3.ID, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation permanently deleting active prompt, got %v", err)
	}

	if err := h.prmSvc.Restore(ctx, p1.ID, ""); err != nil {
		t.Fatalf("restore p1: %v", err)
	}
	if err := h.prmSvc.Restore(ctx, p1.ID, ""); err != nil {
		t.Fatalf("idempotent restore p1: %v", err)
	}

	if err := h.prmSvc.PermanentDelete(ctx, p2.ID, ""); err != nil {
		t.Fatalf("permanent delete p2: %v", err)
	}
	if _, err := h.prmRepo.GetByID(ctx, p2.ID); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected p2 permanently deleted, got %v", err)
	}

	if err := h.prmSvc.SoftDelete(ctx, p1.ID, ""); err != nil {
		t.Fatalf("re-soft delete p1: %v", err)
	}
	if err := h.prmSvc.EmptyTrash(ctx, model.SpacePublic, ""); err != nil {
		t.Fatalf("empty public trash: %v", err)
	}

	if _, err := h.prmRepo.GetByID(ctx, p1.ID); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected p1 purged by EmptyTrash, got %v", err)
	}
	activeAfterEmpty, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil {
		t.Fatalf("list active after empty trash: %v", err)
	}
	if len(activeAfterEmpty) != 1 || activeAfterEmpty[0].ID != p3.ID {
		t.Fatalf("expected p3 to survive EmptyTrash, got %+v", activeAfterEmpty)
	}
	if _, err := h.prmRepo.GetByID(ctx, vaultTrashedID); err != nil {
		t.Fatalf("expected vault trashed prompt to survive public EmptyTrash, got %v", err)
	}
	rawVault, err := h.prmRepo.ListBySpaceRaw(ctx, model.SpaceVault)
	if err != nil {
		t.Fatalf("ListBySpaceRaw(vault) failed: %v", err)
	}
	if len(rawVault) != 1 || rawVault[0].ID != vaultTrashedID || string(rawVault[0].PayloadCiphertext) != "cipher" {
		t.Fatalf("unexpected raw vault rows: %+v", rawVault)
	}
}

func TestRecordCopyAndHideOnCopy(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	p, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Template",
		Content: "Hello {{name}}",
	}, "")
	if err != nil {
		t.Fatalf("create prompt: %v", err)
	}

	copied1, err := h.prmSvc.RecordCopy(ctx, p.ID, "", "")
	if err != nil {
		t.Fatalf("record copy 1: %v", err)
	}
	if copied1.CopyCount != 1 || copied1.LastCopiedAt == nil {
		t.Fatalf("expected copyCount=1 and lastCopiedAt set, got %+v", copied1)
	}
	if !slices.Equal(h.host.clipboardHistory, []string{"Hello {{name}}"}) {
		t.Fatalf("unexpected clipboard history: %v", h.host.clipboardHistory)
	}
	if h.host.hideCount != 0 {
		t.Fatalf("expected hideCount=0 when hideOnCopy=false, got %d", h.host.hideCount)
	}

	hideOnCopy := true
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{HideOnCopy: &hideOnCopy}); err != nil {
		t.Fatalf("enable hideOnCopy: %v", err)
	}
	copied2, err := h.prmSvc.RecordCopy(ctx, p.ID, "Hello Alice", "")
	if err != nil {
		t.Fatalf("record copy 2: %v", err)
	}
	if copied2.CopyCount != 2 {
		t.Fatalf("expected copyCount=2, got %d", copied2.CopyCount)
	}
	if !slices.Equal(h.host.clipboardHistory, []string{"Hello {{name}}", "Hello Alice"}) {
		t.Fatalf("unexpected clipboard history: %v", h.host.clipboardHistory)
	}
	if h.host.hideCount != 1 {
		t.Fatalf("expected hideCount=1 when hideOnCopy=true, got %d", h.host.hideCount)
	}

	h.host.clipboardErr = errors.New("clipboard locked")
	if _, err := h.prmSvc.RecordCopy(ctx, p.ID, "Hello Bob", ""); err == nil {
		t.Fatal("expected error when clipboard write fails")
	}
	afterFail, err := h.prmRepo.GetByID(ctx, p.ID)
	if err != nil {
		t.Fatalf("get prompt after clipboard failure: %v", err)
	}
	if afterFail.CopyCount != 2 || h.host.hideCount != 1 {
		t.Fatalf("expected copyCount=2 and hideCount=1 unchanged, got %d / %d", afterFail.CopyCount, h.host.hideCount)
	}

	headlessSvc := service.NewPromptService(h.prmRepo, h.catRepo, nil, nil, h.session, nil)
	copied3, err := headlessSvc.RecordCopy(ctx, p.ID, "Headless", "")
	if err != nil || copied3.CopyCount != 3 {
		t.Fatalf("expected headless NoopDesktopHost copy to succeed with count 3, got %+v (%v)", copied3, err)
	}
}

func TestSettingsServiceDefaultsPatchHotkeyRollbackAndOpenDataDir(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	initial, err := h.setSvc.Get(ctx)
	if err != nil {
		t.Fatalf("get default settings: %v", err)
	}
	wantDefaults := config.DefaultSettings(h.cfg.DataDir)
	if initial != wantDefaults {
		t.Fatalf("expected defaults %+v, got %+v", wantDefaults, initial)
	}

	dark := model.ThemeDark
	updated, err := h.setSvc.Update(ctx, model.AppSettingsPatch{Theme: &dark})
	if err != nil {
		t.Fatalf("update theme: %v", err)
	}
	if updated.Theme != string(model.ThemeDark) || updated.GlobalHotkey != "Alt+Space" || updated.HideOnCopy {
		t.Fatalf("unexpected partial patch result: %+v", updated)
	}
	if len(h.host.hotkeyCalls) != 0 {
		t.Fatalf("expected no hotkey update call when hotkey unchanged, got %v", h.host.hotkeyCalls)
	}

	reloadedSvc := service.NewSettingsService(h.cfg, h.setRepo, h.host)
	reloaded, err := reloadedSvc.Get(ctx)
	if err != nil {
		t.Fatalf("reloaded settings get: %v", err)
	}
	if reloaded != updated {
		t.Fatalf("expected persisted settings %+v, got %+v", updated, reloaded)
	}

	badTheme := model.ThemeMode("neon")
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{
		Theme:        &badTheme,
		GlobalHotkey: strPtr("Ctrl+Shift+Space"),
	}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for bad theme, got %v", err)
	}
	if len(h.host.hotkeyCalls) != 0 {
		t.Fatalf("expected validation failure to skip UpdateHotkey, got %v", h.host.hotkeyCalls)
	}
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{GlobalHotkey: strPtr("   ")}); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank hotkey, got %v", err)
	}

	updated, err = h.setSvc.Update(ctx, model.AppSettingsPatch{GlobalHotkey: strPtr("Ctrl+Shift+Space")})
	if err != nil {
		t.Fatalf("update hotkey: %v", err)
	}
	if updated.GlobalHotkey != "Ctrl+Shift+Space" {
		t.Fatalf("expected Ctrl+Shift+Space, got %q", updated.GlobalHotkey)
	}
	if len(h.host.hotkeyCalls) != 1 || h.host.hotkeyCalls[0] != [2]string{"Alt+Space", "Ctrl+Shift+Space"} {
		t.Fatalf("unexpected hotkey calls: %v", h.host.hotkeyCalls)
	}

	h.host.hotkeyErr = errors.New("hotkey already in use")
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{GlobalHotkey: strPtr("Ctrl+Alt+P")}); err == nil {
		t.Fatal("expected error when UpdateHotkey fails")
	}
	afterConflict, err := h.setSvc.Get(ctx)
	if err != nil {
		t.Fatalf("get settings after conflict: %v", err)
	}
	if afterConflict.GlobalHotkey != "Ctrl+Shift+Space" {
		t.Fatalf("expected previous hotkey preserved after failure, got %q", afterConflict.GlobalHotkey)
	}

	h.host.hotkeyErr = nil
	h.setSvc.SetStartupHotkeyError("initial conflict")
	retried, err := h.setSvc.Update(ctx, model.AppSettingsPatch{GlobalHotkey: strPtr("Ctrl+Shift+Space")})
	if err != nil {
		t.Fatalf("retry same hotkey after clearing conflict: %v", err)
	}
	if retried.HotkeyError != "" {
		t.Fatalf("expected HotkeyError cleared on retry, got %q", retried.HotkeyError)
	}
	if len(h.host.hotkeyCalls) != 3 || h.host.hotkeyCalls[2] != [2]string{"Ctrl+Shift+Space", "Ctrl+Shift+Space"} {
		t.Fatalf("expected UpdateHotkey retried when HotkeyError was set, got %v", h.host.hotkeyCalls)
	}

	if err := h.setSvc.OpenDataDir(ctx); err != nil {
		t.Fatalf("OpenDataDir failed: %v", err)
	}
	if !slices.Equal(h.host.openedDirs, []string{h.cfg.DataDir}) {
		t.Fatalf("expected OpenDir(%q), got %v", h.cfg.DataDir, h.host.openedDirs)
	}
}

func TestPublicEndpointsRejectVaultSpaceAndVaultRows(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	now := repo.NowRFC3339()
	vaultCatID, err := repo.NewID()
	if err != nil {
		t.Fatalf("new vault category id: %v", err)
	}
	if err := h.catRepo.Create(ctx, repo.CategoryRow{
		Category: model.Category{
			ID:        vaultCatID,
			Space:     model.SpaceVault,
			Name:      "cipher-b64",
			SortOrder: 0,
			CreatedAt: now,
			UpdatedAt: now,
		},
		NameNonce: []byte("nonce-12b"),
	}); err != nil {
		t.Fatalf("seed vault category: %v", err)
	}

	vaultPromptID, err := repo.NewID()
	if err != nil {
		t.Fatalf("new vault prompt id: %v", err)
	}
	if err := h.prmRepo.Create(ctx, repo.PromptRow{
		Prompt: model.Prompt{
			ID:         vaultPromptID,
			Space:      model.SpaceVault,
			CategoryID: &vaultCatID,
			Title:      "",
			Content:    "",
			Tags:       []string{},
			CreatedAt:  now,
			UpdatedAt:  now,
		},
		PayloadCiphertext: []byte("secret-payload"),
		PayloadNonce:      []byte("payload-nonce"),
	}); err != nil {
		t.Fatalf("seed vault prompt: %v", err)
	}

	pubCat, err := h.catSvc.Create(ctx, model.SpacePublic, "Public", "")
	if err != nil {
		t.Fatalf("create public category: %v", err)
	}
	pubPrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &pubCat.ID,
		Title:      "Public Prompt",
		Content:    "Public Content",
	}, "")
	if err != nil {
		t.Fatalf("create public prompt: %v", err)
	}

	if _, err := h.catSvc.List(ctx, model.SpaceVault, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.List(vault), got %v", err)
	}
	if _, err := h.catSvc.Create(ctx, model.SpaceVault, "Secret", ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.Create(vault), got %v", err)
	}
	if _, err := h.catSvc.Rename(ctx, vaultCatID, "Hacked", ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.Rename(vault row), got %v", err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpaceVault, []string{vaultCatID}, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.Reorder(vault), got %v", err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpacePublic, []string{pubCat.ID, vaultCatID}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation mixing vault category ID into public reorder, got %v", err)
	}
	if err := h.catSvc.Delete(ctx, vaultCatID, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.Delete(vault row), got %v", err)
	}

	if _, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.List(vault), got %v", err)
	}
	if _, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Secret",
		Content: "Secret",
	}, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.Create(vault), got %v", err)
	}
	if _, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &vaultCatID,
		Title:      "Cross space",
		Content:    "Should fail",
	}, ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation linking public prompt to vault category, got %v", err)
	}
	if _, err := h.prmSvc.Update(ctx, vaultPromptID, model.UpdatePromptInput{
		Title:   "Hacked",
		Content: "Hacked",
	}, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.Update(vault row), got %v", err)
	}
	if _, err := h.prmSvc.RecordCopy(ctx, vaultPromptID, "", ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.RecordCopy(vault row), got %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, vaultPromptID, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.SoftDelete(vault row), got %v", err)
	}
	if err := h.prmSvc.Restore(ctx, vaultPromptID, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.Restore(vault row), got %v", err)
	}
	if err := h.prmSvc.PermanentDelete(ctx, vaultPromptID, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.PermanentDelete(vault row), got %v", err)
	}
	if err := h.prmSvc.EmptyTrash(ctx, model.SpaceVault, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.EmptyTrash(vault), got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, vaultPromptID, model.SpacePublic, nil, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.MoveSpace(vault row), got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpacePublic, nil, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.MoveSpace(public -> public while locked), got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, nil, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on PromptService.MoveSpace(public -> vault), got %v", err)
	}

	pubCats, err := h.catSvc.List(ctx, model.SpacePublic, "")
	if err != nil || len(pubCats) != 1 || pubCats[0].ID != pubCat.ID {
		t.Fatalf("expected only public category, got %+v (%v)", pubCats, err)
	}
	pubPrompts, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil || len(pubPrompts) != 1 || pubPrompts[0].ID != pubPrompt.ID {
		t.Fatalf("expected only public prompt, got %+v (%v)", pubPrompts, err)
	}
}

func TestOpenAddsInBoardColumnToLegacyPromptsTable(t *testing.T) {
	ctx := t.Context()
	dbPath := filepath.Join(t.TempDir(), "legacy.db")

	legacy, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatalf("open legacy sqlite: %v", err)
	}
	if _, err := legacy.Exec(`
		CREATE TABLE prompts (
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
	`); err != nil {
		t.Fatalf("create legacy prompts table: %v", err)
	}

	legacyID, err := repo.NewID()
	if err != nil {
		t.Fatalf("new legacy prompt id: %v", err)
	}
	now := repo.NowRFC3339()
	if _, err := legacy.ExecContext(ctx, `
		INSERT INTO prompts (id, space, title, content, created_at, updated_at)
		VALUES (?, 'public', ?, ?, ?, ?)
	`, legacyID, "Legacy Prompt", "Legacy body", now, now); err != nil {
		t.Fatalf("seed legacy prompt: %v", err)
	}
	if err := legacy.Close(); err != nil {
		t.Fatalf("close legacy sqlite: %v", err)
	}

	store, err := repo.Open(dbPath)
	if err != nil {
		t.Fatalf("open migrated store: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := store.Close(); closeErr != nil {
			t.Errorf("close migrated store: %v", closeErr)
		}
	})

	columns, err := store.DB().QueryContext(ctx, "PRAGMA table_info(prompts)")
	if err != nil {
		t.Fatalf("inspect migrated prompts columns: %v", err)
	}
	hasInBoard := false
	for columns.Next() {
		var (
			cid       int
			name      string
			colType   string
			notNull   int
			dfltValue sql.NullString
			pk        int
		)
		if scanErr := columns.Scan(&cid, &name, &colType, &notNull, &dfltValue, &pk); scanErr != nil {
			_ = columns.Close()
			t.Fatalf("scan migrated prompts column: %v", scanErr)
		}
		if name == "in_board" {
			hasInBoard = true
		}
	}
	if err := columns.Close(); err != nil {
		t.Fatalf("close migrated prompts columns: %v", err)
	}
	if !hasInBoard {
		t.Fatal("expected in_board column after repo.Open() migration")
	}

	var indexCount int
	if err := store.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_prompts_space_board'`,
	).Scan(&indexCount); err != nil {
		t.Fatalf("query board index: %v", err)
	}
	if indexCount != 1 {
		t.Fatalf("expected idx_prompts_space_board after migration, got %d", indexCount)
	}

	var rawInBoard int
	if err := store.DB().QueryRowContext(ctx,
		`SELECT in_board FROM prompts WHERE id = ?`, legacyID,
	).Scan(&rawInBoard); err != nil {
		t.Fatalf("read migrated in_board: %v", err)
	}
	if rawInBoard != 0 {
		t.Fatalf("expected pre-existing row to read in_board = 0, got %d", rawInBoard)
	}

	migrated, err := repo.NewPromptRepo(store).GetByID(ctx, legacyID)
	if err != nil {
		t.Fatalf("get migrated legacy prompt: %v", err)
	}
	if migrated.InBoard {
		t.Fatalf("expected pre-existing prompt to stay out of the board, got %+v", migrated.Prompt)
	}
	if migrated.Title != "Legacy Prompt" || migrated.Content != "Legacy body" {
		t.Fatalf("expected legacy row preserved by migration, got %+v", migrated.Prompt)
	}

	session, err := crypto.NewVaultSession()
	if err != nil {
		t.Fatalf("new vault session for legacy db: %v", err)
	}
	prmSvc := service.NewPromptService(
		repo.NewPromptRepo(store),
		repo.NewCategoryRepo(store),
		repo.NewTagRepo(store),
		nil,
		session,
		nil,
	)

	created, err := prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Post-Migration Prompt",
		Content: "Created against legacy schema",
		Tags:    []string{"legacy"},
		InBoard: true,
	}, "")
	if err != nil {
		t.Fatalf("create prompt on legacy migrated db: %v", err)
	}
	if created.Title != "Post-Migration Prompt" || !created.InBoard {
		t.Fatalf("unexpected created prompt on legacy db: %+v", created)
	}

	updated, err := prmSvc.Update(ctx, created.ID, model.UpdatePromptInput{
		Title:   "Post-Migration Updated",
		Content: "Updated against legacy schema",
		Tags:    []string{"legacy", "ok"},
		InBoard: false,
	}, "")
	if err != nil {
		t.Fatalf("update prompt on legacy migrated db: %v", err)
	}
	if updated.Title != "Post-Migration Updated" || updated.InBoard || !slices.Equal(updated.Tags, []string{"legacy", "ok"}) {
		t.Fatalf("unexpected updated prompt on legacy db: %+v", updated)
	}

	listed, err := prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil {
		t.Fatalf("list prompts on legacy migrated db: %v", err)
	}
	if len(listed) != 2 {
		t.Fatalf("expected 2 prompts on legacy migrated db, got %d (%+v)", len(listed), listed)
	}
}

func TestPromptInBoardFlagToggleAndOnlyInBoardFilter(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	catWork, err := h.catSvc.Create(ctx, model.SpacePublic, "Work", "")
	if err != nil {
		t.Fatalf("create catWork: %v", err)
	}

	boarded, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &catWork.ID,
		Title:      "Boarded Prompt",
		Content:    "Copy me straight",
		InBoard:    true,
	}, "")
	if err != nil {
		t.Fatalf("create boarded prompt: %v", err)
	}
	if !boarded.InBoard {
		t.Fatalf("expected Create to persist InBoard=true, got %+v", boarded)
	}

	plain, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Plain Prompt",
		Content: "Not on the board",
	}, "")
	if err != nil {
		t.Fatalf("create plain prompt: %v", err)
	}
	if plain.InBoard {
		t.Fatalf("expected Create to default InBoard=false, got %+v", plain)
	}

	trashed, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Trashed Boarded",
		Content: "In trash",
		InBoard: true,
	}, "")
	if err != nil {
		t.Fatalf("create trashed prompt: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, trashed.ID, ""); err != nil {
		t.Fatalf("soft delete trashed prompt: %v", err)
	}

	assertBoardIDs := func(filter model.PromptFilter, want ...string) {
		t.Helper()
		res, err := h.prmSvc.List(ctx, filter, "")
		if err != nil {
			t.Fatalf("list with filter %+v failed: %v", filter, err)
		}
		got := make([]string, 0, len(res))
		for _, item := range res {
			got = append(got, item.ID)
		}
		slices.Sort(got)
		wantSorted := slices.Clone(want)
		slices.Sort(wantSorted)
		if !slices.Equal(got, wantSorted) {
			t.Fatalf("filter %+v: expected %v, got %v", filter, wantSorted, got)
		}
	}

	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic}, boarded.ID, plain.ID)
	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true}, boarded.ID)
	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true, CategoryID: catWork.ID}, boarded.ID)
	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true, CategoryID: "uncategorized"})

	unboarded, err := h.prmSvc.ToggleBoard(ctx, boarded.ID, "")
	if err != nil {
		t.Fatalf("toggle board off: %v", err)
	}
	if unboarded.InBoard {
		t.Fatalf("expected ToggleBoard to flip boarded prompt off, got %+v", unboarded)
	}

	boardedAgain, err := h.prmSvc.ToggleBoard(ctx, plain.ID, "")
	if err != nil {
		t.Fatalf("toggle board on: %v", err)
	}
	if !boardedAgain.InBoard {
		t.Fatalf("expected ToggleBoard to flip plain prompt on, got %+v", boardedAgain)
	}

	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true}, plain.ID)

	rawRow, err := h.prmRepo.GetByID(ctx, plain.ID)
	if err != nil {
		t.Fatalf("re-read toggled prompt: %v", err)
	}
	if !rawRow.InBoard {
		t.Fatalf("expected in_board persisted in SQLite, got %+v", rawRow.Prompt)
	}

	updated, err := h.prmSvc.Update(ctx, boarded.ID, model.UpdatePromptInput{
		CategoryID: &catWork.ID,
		Title:      "Boarded Prompt",
		Content:    "Copy me straight",
		InBoard:    true,
	}, "")
	if err != nil {
		t.Fatalf("update boarded prompt: %v", err)
	}
	if !updated.InBoard {
		t.Fatalf("expected Update to persist InBoard=true, got %+v", updated)
	}
	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true}, boarded.ID, plain.ID)

	cleared, err := h.prmSvc.Update(ctx, plain.ID, model.UpdatePromptInput{
		Title:   "Plain Prompt",
		Content: "Not on the board",
		InBoard: false,
	}, "")
	if err != nil {
		t.Fatalf("update plain prompt: %v", err)
	}
	if cleared.InBoard {
		t.Fatalf("expected Update to persist InBoard=false, got %+v", cleared)
	}
	assertBoardIDs(model.PromptFilter{Space: model.SpacePublic, OnlyInBoard: true}, boarded.ID)

	if _, err := h.prmSvc.ToggleBoard(ctx, trashed.ID, ""); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed ToggleBoard, got %v", err)
	}
	if _, err := h.prmSvc.ToggleBoard(ctx, "missing-id", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound on missing ToggleBoard, got %v", err)
	}
}

func TestTagCRUDRenameAndDeleteCascade(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	emptyTags, err := h.tagSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list empty tags: %v", err)
	}
	if emptyTags == nil || len(emptyTags) != 0 {
		t.Fatalf("expected non-nil empty tag slice, got %#v", emptyTags)
	}
	rawJSON, err := json.Marshal(emptyTags)
	if err != nil || string(rawJSON) != "[]" {
		t.Fatalf("expected [] JSON for empty tags, got %s (%v)", string(rawJSON), err)
	}

	if _, err := h.tagSvc.Create(ctx, model.SpacePublic, "   ", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank tag name, got %v", err)
	}
	if _, err := h.tagSvc.Create(ctx, model.SpaceKind("other"), "Valid", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for invalid space, got %v", err)
	}

	tagFrontend, err := h.tagSvc.Create(ctx, model.SpacePublic, "  Frontend  ", "")
	if err != nil {
		t.Fatalf("create Frontend tag: %v", err)
	}
	if tagFrontend.Name != "Frontend" || tagFrontend.Space != model.SpacePublic {
		t.Fatalf("unexpected created tag: %+v", tagFrontend)
	}

	dupFrontend, err := h.tagSvc.Create(ctx, model.SpacePublic, "frontend", "")
	if err != nil {
		t.Fatalf("idempotent duplicate tag create: %v", err)
	}
	if dupFrontend.ID != tagFrontend.ID || dupFrontend.Name != "Frontend" {
		t.Fatalf("expected idempotent return of existing tag, got %+v vs %+v", dupFrontend, tagFrontend)
	}

	p1, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "React Review",
		Content: "Check hooks",
		Tags:    []string{"frontend", "Backend", "API"},
	}, "")
	if err != nil {
		t.Fatalf("create p1: %v", err)
	}
	p2, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Only Backend",
		Content: "Check SQL",
		Tags:    []string{"Backend"},
	}, "")
	if err != nil {
		t.Fatalf("create p2: %v", err)
	}

	allTags, err := h.tagSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list tags after prompt create: %v", err)
	}
	tagNames := make([]string, 0, len(allTags))
	var tagBackend model.Tag
	for _, item := range allTags {
		tagNames = append(tagNames, item.Name)
		if item.Name == "Backend" {
			tagBackend = item
		}
	}
	if !slices.Equal(tagNames, []string{"Frontend", "Backend", "API"}) {
		t.Fatalf("expected auto-registered tags [Frontend Backend API], got %v", tagNames)
	}

	dedupePromptID, err := repo.NewID()
	if err != nil {
		t.Fatalf("new dedupe prompt id: %v", err)
	}
	now := repo.NowRFC3339()
	if err := h.prmRepo.Create(ctx, repo.PromptRow{
		Prompt: model.Prompt{
			ID:        dedupePromptID,
			Space:     model.SpacePublic,
			Title:     "Dedupe Case",
			Content:   "Body",
			Tags:      []string{"Frontend", "web"},
			CreatedAt: now,
			UpdatedAt: now,
		},
	}); err != nil {
		t.Fatalf("seed dedupe prompt: %v", err)
	}

	renamed, err := h.tagSvc.Rename(ctx, tagFrontend.ID, "  Web  ", "")
	if err != nil {
		t.Fatalf("rename Frontend -> Web: %v", err)
	}
	if renamed.Name != "Web" {
		t.Fatalf("expected renamed tag Web, got %+v", renamed)
	}

	sameRenamed, err := h.tagSvc.Rename(ctx, tagFrontend.ID, "Web", "")
	if err != nil || sameRenamed.Name != "Web" {
		t.Fatalf("expected exact same name rename to succeed, got %+v (%v)", sameRenamed, err)
	}

	p1AfterRename, err := h.prmRepo.GetByID(ctx, p1.ID)
	if err != nil {
		t.Fatalf("get p1 after rename: %v", err)
	}
	if !slices.Equal(p1AfterRename.Tags, []string{"Web", "Backend", "API"}) {
		t.Fatalf("expected p1 tags cascaded to [Web Backend API], got %v", p1AfterRename.Tags)
	}

	dedupeAfterRename, err := h.prmRepo.GetByID(ctx, dedupePromptID)
	if err != nil {
		t.Fatalf("get dedupe prompt after rename: %v", err)
	}
	if !slices.Equal(dedupeAfterRename.Tags, []string{"Web"}) {
		t.Fatalf("expected dedupe prompt tags deduplicated to [Web], got %v", dedupeAfterRename.Tags)
	}

	if _, err := h.tagSvc.Rename(ctx, tagBackend.ID, "web", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation on case-insensitive rename collision, got %v", err)
	}
	if _, err := h.tagSvc.Rename(ctx, "", "New", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank tag id, got %v", err)
	}
	if _, err := h.tagSvc.Rename(ctx, tagBackend.ID, "   ", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank new tag name, got %v", err)
	}
	if _, err := h.tagSvc.Rename(ctx, "missing-tag-id", "Ghost", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for missing tag on Rename, got %v", err)
	}
	if err := h.tagSvc.Delete(ctx, "missing-tag-id", ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound for missing tag on Delete, got %v", err)
	}
	if err := h.tagSvc.Delete(ctx, "   ", ""); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for blank tag id on Delete, got %v", err)
	}

	if err := h.tagSvc.Delete(ctx, tagFrontend.ID, ""); err != nil {
		t.Fatalf("delete Web tag: %v", err)
	}
	if err := h.tagSvc.Delete(ctx, tagFrontend.ID, ""); !errors.Is(err, model.ErrNotFound) {
		t.Fatalf("expected ErrNotFound deleting already-deleted tag, got %v", err)
	}

	remainingTags, err := h.tagSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list tags after delete: %v", err)
	}
	remainingNames := make([]string, 0, len(remainingTags))
	for _, item := range remainingTags {
		remainingNames = append(remainingNames, item.Name)
	}
	if !slices.Equal(remainingNames, []string{"Backend", "API"}) {
		t.Fatalf("expected remaining tags [Backend API], got %v", remainingNames)
	}

	p1AfterDelete, err := h.prmRepo.GetByID(ctx, p1.ID)
	if err != nil {
		t.Fatalf("get p1 after delete: %v", err)
	}
	if !slices.Equal(p1AfterDelete.Tags, []string{"Backend", "API"}) {
		t.Fatalf("expected p1 tags stripped to [Backend API], got %v", p1AfterDelete.Tags)
	}
	p2AfterDelete, err := h.prmRepo.GetByID(ctx, p2.ID)
	if err != nil {
		t.Fatalf("get p2 after delete: %v", err)
	}
	if !slices.Equal(p2AfterDelete.Tags, []string{"Backend"}) {
		t.Fatalf("expected unaffected p2 tags unchanged [Backend], got %v", p2AfterDelete.Tags)
	}
	dedupeAfterDelete, err := h.prmRepo.GetByID(ctx, dedupePromptID)
	if err != nil {
		t.Fatalf("get dedupe prompt after delete: %v", err)
	}
	if len(dedupeAfterDelete.Tags) != 0 {
		t.Fatalf("expected dedupe prompt tags empty after delete, got %v", dedupeAfterDelete.Tags)
	}
}
