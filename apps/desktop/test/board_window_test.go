package test

import (
	"fmt"
	"slices"
	"testing"

	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/service"
)

type fakeWindowOps struct {
	width         int
	height        int
	restoredWidth int
	restoredHeight int
	minWidth      int
	minHeight     int
	resizable     bool
	alwaysOnTop   bool
	maximised     bool
	hideCount     int
	calls         []string
}

func newFakeWindowOps(width, height int) *fakeWindowOps {
	return &fakeWindowOps{
		width:          width,
		height:         height,
		restoredWidth:  width,
		restoredHeight: height,
		minWidth:       service.NormalMinWidth,
		minHeight:      service.NormalMinHeight,
		resizable:      true,
		alwaysOnTop:    false,
	}
}

func (f *fakeWindowOps) resetCalls() {
	f.calls = nil
}

func (f *fakeWindowOps) Size() (int, int) {
	return f.width, f.height
}

func (f *fakeWindowOps) IsMaximised() bool {
	return f.maximised
}

func (f *fakeWindowOps) Maximise() {
	f.calls = append(f.calls, "Maximise()")
	if !f.maximised {
		f.restoredWidth = f.width
		f.restoredHeight = f.height
		f.maximised = true
		f.width = 1920
		f.height = 1040
	}
}

func (f *fakeWindowOps) UnMaximise() {
	f.calls = append(f.calls, "UnMaximise()")
	if f.maximised {
		f.maximised = false
		f.width = f.restoredWidth
		f.height = f.restoredHeight
	}
}

func (f *fakeWindowOps) SetMinSize(width, height int) {
	f.calls = append(f.calls, fmt.Sprintf("SetMinSize(%d,%d)", width, height))
	f.minWidth = width
	f.minHeight = height
	if f.width < width {
		f.width = width
	}
	if f.height < height {
		f.height = height
	}
}

func (f *fakeWindowOps) SetSize(width, height int) {
	f.calls = append(f.calls, fmt.Sprintf("SetSize(%d,%d)", width, height))
	if width < f.minWidth {
		width = f.minWidth
	}
	if height < f.minHeight {
		height = f.minHeight
	}
	f.width = width
	f.height = height
}

func (f *fakeWindowOps) SetResizable(resizable bool) {
	f.calls = append(f.calls, fmt.Sprintf("SetResizable(%t)", resizable))
	f.resizable = resizable
}

func (f *fakeWindowOps) SetAlwaysOnTop(onTop bool) {
	f.calls = append(f.calls, fmt.Sprintf("SetAlwaysOnTop(%t)", onTop))
	f.alwaysOnTop = onTop
}

func (f *fakeWindowOps) Hide() {
	f.calls = append(f.calls, "Hide()")
	f.hideCount++
}

func TestWindowControllerEnterPinUnpinAndExitFlow(t *testing.T) {
	ctrl := service.NewWindowController()
	ops := newFakeWindowOps(1240, 820)

	if got := ctrl.State(); got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected initial normal state, got %+v", got)
	}

	got := ctrl.EnterBoardMode(ops)
	if got != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected unlocked board state after EnterBoardMode, got %+v", got)
	}
	wantEnterCalls := []string{
		"SetMinSize(260,360)",
		"SetAlwaysOnTop(false)",
		"SetResizable(true)",
		"SetSize(315,513)",
	}
	if !slices.Equal(ops.calls, wantEnterCalls) {
		t.Fatalf("unexpected EnterBoardMode call sequence:\nwant: %v\ngot:  %v", wantEnterCalls, ops.calls)
	}
	if ops.width != 315 || ops.height != 513 || ops.minWidth != 260 || ops.minHeight != 360 || !ops.resizable || ops.alwaysOnTop {
		t.Fatalf("unexpected window state after EnterBoardMode: %+v", ops)
	}

	// Simulate user freely resizing board window while unlocked.
	ops.width = 410
	ops.height = 640
	ops.resetCalls()

	got = ctrl.SetBoardPinned(ops, true)
	if got != (model.WindowState{BoardMode: true, Pinned: true}) {
		t.Fatalf("expected pinned board state, got %+v", got)
	}
	wantPinCalls := []string{
		"SetAlwaysOnTop(true)",
		"SetResizable(false)",
	}
	if !slices.Equal(ops.calls, wantPinCalls) {
		t.Fatalf("unexpected SetBoardPinned(true) calls:\nwant: %v\ngot:  %v", wantPinCalls, ops.calls)
	}
	if ops.width != 410 || ops.height != 640 || ops.resizable || !ops.alwaysOnTop {
		t.Fatalf("expected resized dimensions locked on pin, got %+v", ops)
	}

	ops.resetCalls()
	got = ctrl.SetBoardPinned(ops, false)
	if got != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected unlocked board state after unpin, got %+v", got)
	}
	wantUnpinCalls := []string{
		"SetAlwaysOnTop(false)",
		"SetResizable(true)",
	}
	if !slices.Equal(ops.calls, wantUnpinCalls) {
		t.Fatalf("unexpected SetBoardPinned(false) calls:\nwant: %v\ngot:  %v", wantUnpinCalls, ops.calls)
	}
	if ops.width != 410 || ops.height != 640 || !ops.resizable || ops.alwaysOnTop {
		t.Fatalf("expected unpin to keep resized 410x640 dimensions, got %+v", ops)
	}

	ops.resetCalls()
	got = ctrl.ExitBoardMode(ops)
	if got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected normal state after ExitBoardMode from unlocked, got %+v", got)
	}
	wantExitCalls := []string{
		"SetAlwaysOnTop(false)",
		"SetResizable(true)",
		"SetSize(1240,820)",
		"SetMinSize(840,560)",
	}
	if !slices.Equal(ops.calls, wantExitCalls) {
		t.Fatalf("unexpected ExitBoardMode calls:\nwant: %v\ngot:  %v", wantExitCalls, ops.calls)
	}
	if ops.width != 1240 || ops.height != 820 || ops.minWidth != 840 || ops.minHeight != 560 || !ops.resizable || ops.alwaysOnTop {
		t.Fatalf("unexpected restored window state: %+v", ops)
	}

	// Re-enter, resize, pin, then exit directly from pinned state.
	ctrl.EnterBoardMode(ops)
	ops.width = 370
	ops.height = 590
	ctrl.SetBoardPinned(ops, true)
	ops.resetCalls()

	got = ctrl.ExitBoardMode(ops)
	if got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected normal state after ExitBoardMode from pinned, got %+v", got)
	}
	if !slices.Equal(ops.calls, wantExitCalls) {
		t.Fatalf("unexpected ExitBoardMode-from-pinned calls:\nwant: %v\ngot:  %v", wantExitCalls, ops.calls)
	}
	if ops.width != 1240 || ops.height != 820 || ops.minWidth != 840 || ops.minHeight != 560 || !ops.resizable || ops.alwaysOnTop {
		t.Fatalf("unexpected window state after exiting pinned board: %+v", ops)
	}
}

func TestWindowControllerEnterAndExitFromMaximisedState(t *testing.T) {
	ctrl := service.NewWindowController()
	ops := newFakeWindowOps(1280, 840)
	ops.Maximise()
	ops.resetCalls()

	got := ctrl.EnterBoardMode(ops)
	if got != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected unlocked board state, got %+v", got)
	}
	wantEnterCalls := []string{
		"UnMaximise()",
		"SetMinSize(260,360)",
		"SetAlwaysOnTop(false)",
		"SetResizable(true)",
		"SetSize(315,513)",
	}
	if !slices.Equal(ops.calls, wantEnterCalls) {
		t.Fatalf("unexpected EnterBoardMode-from-maximised calls:\nwant: %v\ngot:  %v", wantEnterCalls, ops.calls)
	}
	if ops.maximised || ops.width != 315 || ops.height != 513 {
		t.Fatalf("expected unmaximised 315x513 board window, got %+v", ops)
	}

	ops.resetCalls()
	got = ctrl.ExitBoardMode(ops)
	if got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected normal state after ExitBoardMode, got %+v", got)
	}
	wantExitCalls := []string{
		"SetAlwaysOnTop(false)",
		"SetResizable(true)",
		"SetSize(1280,840)",
		"SetMinSize(840,560)",
		"Maximise()",
	}
	if !slices.Equal(ops.calls, wantExitCalls) {
		t.Fatalf("unexpected ExitBoardMode-to-maximised calls:\nwant: %v\ngot:  %v", wantExitCalls, ops.calls)
	}
	if !ops.maximised || ops.restoredWidth != 1280 || ops.restoredHeight != 840 {
		t.Fatalf("expected maximised state restored over 1280x840, got %+v", ops)
	}

	// Next enter/exit after unmaximising must not re-maximise.
	ops.UnMaximise()
	ops.resetCalls()
	ctrl.EnterBoardMode(ops)
	ops.resetCalls()
	ctrl.ExitBoardMode(ops)
	if ops.maximised {
		t.Fatalf("expected normal unmaximised exit, got %+v", ops)
	}
}

func TestWindowControllerIdempotencyGuardsAndFallback(t *testing.T) {
	ctrl := service.NewWindowController()
	ops := newFakeWindowOps(0, 0) // smaller than NormalMinWidth/Height -> fallback to 1180x780

	// In normal mode, pin/unpin/exit are no-ops.
	if got := ctrl.SetBoardPinned(ops, true); got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected pin ignored in normal mode, got %+v", got)
	}
	if got := ctrl.SetBoardPinned(ops, false); got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected unpin ignored in normal mode, got %+v", got)
	}
	if got := ctrl.ExitBoardMode(ops); got != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected exit ignored in normal mode, got %+v", got)
	}
	if len(ops.calls) != 0 {
		t.Fatalf("expected zero ops calls for normal-mode no-ops, got %v", ops.calls)
	}

	// Enter board mode with undersized window captures fallback 1180x780.
	ctrl.EnterBoardMode(ops)
	ops.resetCalls()

	// Repeated EnterBoardMode and SetBoardPinned(false) are idempotent no-ops.
	if got := ctrl.EnterBoardMode(ops); got != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected repeated enter to keep unlocked state, got %+v", got)
	}
	if got := ctrl.SetBoardPinned(ops, false); got != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected repeated unpin to keep unlocked state, got %+v", got)
	}
	if len(ops.calls) != 0 {
		t.Fatalf("expected zero ops calls for idempotent unlocked ops, got %v", ops.calls)
	}

	ctrl.SetBoardPinned(ops, true)
	ops.resetCalls()

	// Repeated SetBoardPinned(true) and EnterBoardMode while pinned are no-ops.
	if got := ctrl.SetBoardPinned(ops, true); got != (model.WindowState{BoardMode: true, Pinned: true}) {
		t.Fatalf("expected repeated pin to keep pinned state, got %+v", got)
	}
	if got := ctrl.EnterBoardMode(ops); got != (model.WindowState{BoardMode: true, Pinned: true}) {
		t.Fatalf("expected enter while pinned to keep pinned state, got %+v", got)
	}
	if len(ops.calls) != 0 {
		t.Fatalf("expected zero ops calls for idempotent pinned ops, got %v", ops.calls)
	}

	ops.resetCalls()
	ctrl.ExitBoardMode(ops)
	if ops.width != service.NormalDefaultWidth || ops.height != service.NormalDefaultHeight {
		t.Fatalf("expected fallback normal size %dx%d, got %dx%d",
			service.NormalDefaultWidth, service.NormalDefaultHeight, ops.width, ops.height)
	}

	// Nil ops must never panic.
	nilCtrl := service.NewWindowController()
	if got := nilCtrl.EnterBoardMode(nil); !got.BoardMode || got.Pinned {
		t.Fatalf("unexpected nil-ops enter state: %+v", got)
	}
	if got := nilCtrl.SetBoardPinned(nil, true); !got.BoardMode || !got.Pinned {
		t.Fatalf("unexpected nil-ops pin state: %+v", got)
	}
	nilCtrl.HideAfterCopy(nil)
	if got := nilCtrl.SetBoardPinned(nil, false); !got.BoardMode || got.Pinned {
		t.Fatalf("unexpected nil-ops unpin state: %+v", got)
	}
	nilCtrl.HideAfterCopy(nil)
	if got := nilCtrl.ExitBoardMode(nil); got.BoardMode || got.Pinned {
		t.Fatalf("unexpected nil-ops exit state: %+v", got)
	}
}

func TestRecordCopyHideOnCopyExemptsPinnedBoardMode(t *testing.T) {
	h := newPhase1Harness(t)
	ctx := t.Context()

	ops := newFakeWindowOps(1200, 800)
	h.host.windowOps = ops
	windowSvc := service.NewWindowService(h.host)

	hideOnCopy := true
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{HideOnCopy: &hideOnCopy}); err != nil {
		t.Fatalf("enable hideOnCopy: %v", err)
	}

	prompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Quick Reply",
		Content: "Hello world",
	}, "")
	if err != nil {
		t.Fatalf("create prompt: %v", err)
	}

	// Normal mode: hideOnCopy hides window.
	copied, err := h.prmSvc.RecordCopy(ctx, prompt.ID, "", "")
	if err != nil {
		t.Fatalf("record copy in normal mode: %v", err)
	}
	if copied.CopyCount != 1 || ops.hideCount != 1 || h.host.hideAfterCopyCount != 1 {
		t.Fatalf("expected normal copy to hide once, got count=%d opsHide=%d afterCopyCalls=%d",
			copied.CopyCount, ops.hideCount, h.host.hideAfterCopyCount)
	}

	// Unlocked board mode: hideOnCopy still hides window.
	if st := windowSvc.EnterBoardMode(ctx); !st.BoardMode || st.Pinned {
		t.Fatalf("expected unlocked board state, got %+v", st)
	}
	copied, err = h.prmSvc.RecordCopy(ctx, prompt.ID, "", "")
	if err != nil {
		t.Fatalf("record copy in unlocked board mode: %v", err)
	}
	if copied.CopyCount != 2 || ops.hideCount != 2 || h.host.hideAfterCopyCount != 2 {
		t.Fatalf("expected unlocked board copy to hide, got count=%d opsHide=%d afterCopyCalls=%d",
			copied.CopyCount, ops.hideCount, h.host.hideAfterCopyCount)
	}

	// Pinned board mode: hideOnCopy MUST NOT hide window.
	if st := windowSvc.SetBoardPinned(ctx, true); !st.BoardMode || !st.Pinned {
		t.Fatalf("expected pinned board state, got %+v", st)
	}
	copied, err = h.prmSvc.RecordCopy(ctx, prompt.ID, "", "")
	if err != nil {
		t.Fatalf("record copy in pinned board mode: %v", err)
	}
	if copied.CopyCount != 3 || ops.hideCount != 2 || h.host.hideAfterCopyCount != 3 {
		t.Fatalf("expected pinned board copy to skip hide, got count=%d opsHide=%d afterCopyCalls=%d",
			copied.CopyCount, ops.hideCount, h.host.hideAfterCopyCount)
	}

	// Unpinned board mode: hideOnCopy resumes hiding window.
	if st := windowSvc.SetBoardPinned(ctx, false); !st.BoardMode || st.Pinned {
		t.Fatalf("expected unpinned board state, got %+v", st)
	}
	copied, err = h.prmSvc.RecordCopy(ctx, prompt.ID, "", "")
	if err != nil {
		t.Fatalf("record copy after unpin: %v", err)
	}
	if copied.CopyCount != 4 || ops.hideCount != 3 || h.host.hideAfterCopyCount != 4 {
		t.Fatalf("expected unpinned board copy to hide again, got count=%d opsHide=%d afterCopyCalls=%d",
			copied.CopyCount, ops.hideCount, h.host.hideAfterCopyCount)
	}
}

func TestWindowServiceDelegation(t *testing.T) {
	ctx := t.Context()
	ops := newFakeWindowOps(1300, 860)
	host := &spyDesktopHost{windowOps: ops}
	svc := service.NewWindowService(host)

	if st := svc.GetState(ctx); st != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected initial GetState normal, got %+v", st)
	}
	if st := svc.SetBoardPinned(ctx, true); st != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected normal-mode pin no-op, got %+v", st)
	}
	if st := svc.EnterBoardMode(ctx); st != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected EnterBoardMode unlocked, got %+v", st)
	}
	if st := svc.GetState(ctx); st != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected GetState unlocked, got %+v", st)
	}
	if st := svc.SetBoardPinned(ctx, true); st != (model.WindowState{BoardMode: true, Pinned: true}) {
		t.Fatalf("expected SetBoardPinned(true) pinned, got %+v", st)
	}
	if st := svc.SetBoardPinned(ctx, false); st != (model.WindowState{BoardMode: true, Pinned: false}) {
		t.Fatalf("expected SetBoardPinned(false) unlocked, got %+v", st)
	}
	if st := svc.ExitBoardMode(ctx); st != (model.WindowState{BoardMode: false, Pinned: false}) {
		t.Fatalf("expected ExitBoardMode normal, got %+v", st)
	}
	if ops.width != 1300 || ops.height != 860 {
		t.Fatalf("expected normal size 1300x860 restored, got %dx%d", ops.width, ops.height)
	}

	headlessSvc := service.NewWindowService(nil)
	if st := headlessSvc.GetState(ctx); st != (model.WindowState{}) {
		t.Fatalf("expected zero state on NoopDesktopHost, got %+v", st)
	}
	if st := headlessSvc.EnterBoardMode(ctx); st != (model.WindowState{}) {
		t.Fatalf("expected zero state on NoopDesktopHost EnterBoardMode, got %+v", st)
	}
	if st := headlessSvc.SetBoardPinned(ctx, true); st != (model.WindowState{}) {
		t.Fatalf("expected zero state on NoopDesktopHost SetBoardPinned, got %+v", st)
	}
	if st := headlessSvc.ExitBoardMode(ctx); st != (model.WindowState{}) {
		t.Fatalf("expected zero state on NoopDesktopHost ExitBoardMode, got %+v", st)
	}
	headlessSvc.ShowMainWindow(ctx)
	headlessSvc.ToggleBoardModeFromTray(ctx)
	headlessSvc.HideTrayMenu(ctx)
	headlessSvc.QuitApp(ctx)
	headlessSvc.SyncTheme(ctx, true)
}

func TestWindowServiceTrayActionsAndThemeSync(t *testing.T) {
	ctx := t.Context()
	host := &spyDesktopHost{}
	svc := service.NewWindowService(host)

	svc.ShowMainWindow(ctx)
	if host.hideTrayCount != 1 || host.showCount != 1 {
		t.Fatalf("expected ShowMainWindow to hide tray and show main window, got hideTray=%d show=%d",
			host.hideTrayCount, host.showCount)
	}

	svc.ToggleBoardModeFromTray(ctx)
	if host.hideTrayCount != 2 || host.toggleBoardCount != 1 {
		t.Fatalf("expected ToggleBoardModeFromTray to hide tray and emit toggle, got hideTray=%d toggle=%d",
			host.hideTrayCount, host.toggleBoardCount)
	}

	svc.HideTrayMenu(ctx)
	if host.hideTrayCount != 3 {
		t.Fatalf("expected HideTrayMenu count=3, got %d", host.hideTrayCount)
	}

	svc.SyncTheme(ctx, true)
	svc.SyncTheme(ctx, false)
	if !slices.Equal(host.syncedThemes, []bool{true, false}) {
		t.Fatalf("expected syncedThemes=[true false], got %v", host.syncedThemes)
	}

	svc.QuitApp(ctx)
	if host.hideTrayCount != 4 || host.quitCount != 1 {
		t.Fatalf("expected QuitApp to hide tray and quit, got hideTray=%d quit=%d",
			host.hideTrayCount, host.quitCount)
	}
}
