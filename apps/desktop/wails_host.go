package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/service"
	"vocabulary-board/desktop/internal/telemetry"
)

var _ service.DesktopHost = (*wailsHost)(nil)

type wailsWindowOps struct {
	win        *application.WebviewWindow
	bg         application.RGBA
	allowTween bool
}

func (o wailsWindowOps) Size() (int, int) {
	return o.win.Size()
}

func (o wailsWindowOps) IsMaximised() bool {
	return o.win.IsMaximised()
}

func (o wailsWindowOps) Maximise() {
	o.win.Maximise()
}

func (o wailsWindowOps) UnMaximise() {
	o.win.UnMaximise()
}

func (o wailsWindowOps) SetMinSize(width, height int) {
	o.win.SetMinSize(width, height)
}

func (o wailsWindowOps) SetSize(width, height int) {
	animateWindowBounds(o.win, width, height, o.bg, o.allowTween)
}

func (o wailsWindowOps) SetResizable(resizable bool) {
	o.win.SetResizable(resizable)
}

func (o wailsWindowOps) SetAlwaysOnTop(onTop bool) {
	o.win.SetAlwaysOnTop(onTop)
}

func (o wailsWindowOps) Hide() {
	o.win.Hide()
}

const (
	trayMenuWidth           = 232
	trayMenuHeight          = 208
	trayMenuOffset          = 8
	trayToggleDebounceDelay = 220 * time.Millisecond
	trayOpenDebounceDelay   = 150 * time.Millisecond
)

type wailsHost struct {
	mu               sync.Mutex
	app              *application.App
	win              *application.WebviewWindow
	tray             *application.SystemTray
	trayWin          *application.WebviewWindow
	quitFn           func()
	lastTrayHiddenAt time.Time
	lastTrayOpenedAt time.Time
	trayOpenPending         bool
	trayOpenSeq             uint64
	activeHotkey            string
	isDark                  bool
	wasMaximisedBeforeBoard bool
	windowCtrl              *service.WindowController
}

func newWailsHost() *wailsHost {
	return &wailsHost{
		windowCtrl: service.NewWindowController(),
	}
}

func (h *wailsHost) windowOps(allowTween bool) service.WindowOps {
	h.mu.Lock()
	win := h.win
	isDark := h.isDark
	h.mu.Unlock()
	if win == nil {
		return nil
	}
	return wailsWindowOps{
		win:        win,
		bg:         backgroundColourForDark(isDark),
		allowTween: allowTween,
	}
}

func (h *wailsHost) Attach(app *application.App, win *application.WebviewWindow) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.app = app
	h.win = win
}

func (h *wailsHost) AttachTray(tray *application.SystemTray, trayWin *application.WebviewWindow, quitFn func()) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.tray = tray
	h.trayWin = trayWin
	h.quitFn = quitFn
}

func (h *wailsHost) SetClipboardText(text string) error {
	h.mu.Lock()
	app := h.app
	h.mu.Unlock()
	if app == nil || app.Clipboard == nil {
		return errors.New("clipboard is not ready")
	}
	if !app.Clipboard.SetText(text) {
		return errors.New("failed to write text to system clipboard")
	}
	return nil
}

func (h *wailsHost) HideWindow() {
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win != nil {
		win.Hide()
	}
}

func (h *wailsHost) HideWindowAfterCopy() {
	h.windowCtrl.HideAfterCopy(h.windowOps(false))
}

func (h *wailsHost) WindowState() model.WindowState {
	return h.windowCtrl.State()
}

func (h *wailsHost) EnterBoardMode() model.WindowState {
	alreadyInBoard := h.windowCtrl.State().BoardMode
	ops := h.windowOps(true)
	wasMax := !alreadyInBoard && ops != nil && ops.IsMaximised()
	state := h.windowCtrl.EnterBoardMode(ops)
	if !alreadyInBoard && state.BoardMode {
		h.mu.Lock()
		h.wasMaximisedBeforeBoard = wasMax
		h.mu.Unlock()
	}
	return state
}

func (h *wailsHost) ExitBoardMode() model.WindowState {
	if !h.windowCtrl.State().BoardMode {
		return h.windowCtrl.State()
	}
	h.mu.Lock()
	restoreMax := h.wasMaximisedBeforeBoard
	h.wasMaximisedBeforeBoard = false
	h.mu.Unlock()
	return h.windowCtrl.ExitBoardMode(h.windowOps(!restoreMax))
}

func (h *wailsHost) SetBoardPinned(pinned bool) model.WindowState {
	return h.windowCtrl.SetBoardPinned(h.windowOps(false), pinned)
}

func (h *wailsHost) EmitToggleBoardMode() {
	h.hideTrayMenu(false)
	h.ShowWindow()
	h.mu.Lock()
	app := h.app
	h.mu.Unlock()
	if app != nil && app.Event != nil {
		app.Event.Emit("window:toggle-board-mode")
	}
}

func (h *wailsHost) HideTrayMenu() {
	h.hideTrayMenu(true)
}

func (h *wailsHost) hideTrayMenuExternal() {
	h.hideTrayMenu(false)
}

func (h *wailsHost) hideTrayMenu(dismissOverflow bool) {
	h.mu.Lock()
	trayWin := h.trayWin
	wasPending := h.trayOpenPending
	h.trayOpenPending = false
	h.trayOpenSeq++
	h.mu.Unlock()
	if trayWin == nil {
		return
	}
	wasVisible := hideTrayMenuWindow(trayWin, dismissOverflow)
	h.mu.Lock()
	if wasVisible || wasPending {
		h.lastTrayHiddenAt = time.Now()
	}
	h.mu.Unlock()
}

func (h *wailsHost) ToggleTrayMenu() {
	_, end := telemetry.StartSpan(context.Background(), "tray.toggle_menu", nil)
	h.mu.Lock()
	app := h.app
	tray := h.tray
	trayWin := h.trayWin
	now := time.Now()
	recentlyHidden := !h.lastTrayHiddenAt.IsZero() && now.Sub(h.lastTrayHiddenAt) < trayToggleDebounceDelay
	recentlyOpened := h.trayOpenPending || (!h.lastTrayOpenedAt.IsZero() && now.Sub(h.lastTrayOpenedAt) < trayOpenDebounceDelay)
	h.mu.Unlock()
	if trayWin == nil {
		end(nil, attribute.String("action", "unavailable"))
		return
	}
	// Wails v3 on Windows dispatches both WM_RBUTTONUP and WM_CONTEXTMENU to
	// OnRightClick for a single right-click; absorb the duplicate event before
	// checking visibility so the menu never opens twice or immediately self-closes.
	if recentlyOpened {
		end(nil, attribute.String("action", "debounced"))
		return
	}
	if trayWin.IsVisible() {
		h.HideTrayMenu()
		end(nil, attribute.String("action", "close"))
		return
	}
	if recentlyHidden {
		end(nil, attribute.String("action", "debounced"))
		return
	}
	h.mu.Lock()
	h.trayOpenPending = true
	h.lastTrayOpenedAt = time.Now()
	h.trayOpenSeq++
	openSeq := h.trayOpenSeq
	h.mu.Unlock()

	revealTarget := positionTrayMenuWindow(app, tray, trayWin, trayMenuOffset)
	if app != nil && app.Event != nil {
		app.Event.Emit("tray:refresh")
	}
	scheduleTrayMenuReveal(trayWin, revealTarget, func() bool {
		h.mu.Lock()
		defer h.mu.Unlock()
		if !h.trayOpenPending || h.trayOpenSeq != openSeq {
			return false
		}
		h.trayOpenPending = false
		return true
	}, h.hideTrayMenuExternal)
	end(nil, attribute.String("action", "open"))
}

func (h *wailsHost) QuitApp() {
	h.HideTrayMenu()
	h.mu.Lock()
	quitFn := h.quitFn
	app := h.app
	h.mu.Unlock()
	if quitFn != nil {
		quitFn()
		return
	}
	if app != nil {
		app.Quit()
	}
}

func (h *wailsHost) SyncTheme(isDark bool) {
	h.mu.Lock()
	h.isDark = isDark
	app := h.app
	win := h.win
	trayWin := h.trayWin
	h.mu.Unlock()
	bg := backgroundColourForDark(isDark)
	if win != nil {
		win.SetBackgroundColour(bg)
	}
	if trayWin != nil {
		trayWin.SetBackgroundColour(bg)
	}
	if app != nil && app.Event != nil {
		app.Event.Emit("theme:changed", map[string]bool{
			"isDark": isDark,
		})
	}
}

func (h *wailsHost) ShowWindow() {
	h.hideTrayMenu(false)
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win == nil {
		return
	}
	if win.IsMinimised() {
		win.UnMinimise()
	}
	win.Show()
	win.Focus()
}

func (h *wailsHost) ToggleWindow() {
	_, end := telemetry.StartSpan(context.Background(), "hotkey.toggle_window", nil)
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win == nil {
		end(nil, attribute.String("action", "unavailable"))
		return
	}
	if win.IsVisible() && win.IsFocused() {
		win.Hide()
		end(nil, attribute.String("action", "hide"))
		return
	}
	win.Restore()
	win.Show()
	win.Focus()
	end(nil, attribute.String("action", "show"))
}

func (h *wailsHost) UpdateHotkey(oldHotkey, newHotkey string) (err error) {
	_, end := telemetry.StartSpan(context.Background(), "hotkey.update", nil)
	defer func() { end(err) }()

	trimmedNew := strings.TrimSpace(newHotkey)
	if trimmedNew == "" {
		return errors.New("global hotkey cannot be empty")
	}

	h.mu.Lock()
	app := h.app
	prev := h.activeHotkey
	if prev == "" {
		prev = strings.TrimSpace(oldHotkey)
	}
	h.mu.Unlock()

	if app == nil || app.GlobalShortcut == nil {
		return errors.New("global shortcut manager is not ready")
	}

	wasRegistered := prev != "" && app.GlobalShortcut.IsRegistered(prev)
	if wasRegistered && !strings.EqualFold(prev, trimmedNew) {
		if err := app.GlobalShortcut.Unregister(prev); err != nil {
			return fmt.Errorf("unregister previous hotkey %q: %w", prev, err)
		}
	}

	if app.GlobalShortcut.IsRegistered(trimmedNew) {
		h.mu.Lock()
		h.activeHotkey = trimmedNew
		h.mu.Unlock()
		return nil
	}

	if err := app.GlobalShortcut.Register(trimmedNew, h.ToggleWindow); err != nil {
		if wasRegistered && !strings.EqualFold(prev, trimmedNew) {
			_ = app.GlobalShortcut.Register(prev, h.ToggleWindow)
		}
		return err
	}

	h.mu.Lock()
	h.activeHotkey = trimmedNew
	h.mu.Unlock()
	return nil
}

func (h *wailsHost) OpenDir(dir string) (err error) {
	_, end := telemetry.StartSpan(context.Background(), "host.open_dir", nil, attribute.String("os", runtime.GOOS))
	defer func() { end(err) }()

	cleanDir := filepath.Clean(strings.TrimSpace(dir))
	if cleanDir == "" {
		return errors.New("data directory path is empty")
	}
	info, err := os.Stat(cleanDir)
	if err != nil {
		return fmt.Errorf("inspect data directory: %w", err)
	}
	if !info.IsDir() {
		return fmt.Errorf("path %q is not a directory", cleanDir)
	}

	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		cmd = exec.Command("explorer.exe", cleanDir)
	case "darwin":
		cmd = exec.Command("open", cleanDir)
	default:
		cmd = exec.Command("xdg-open", cleanDir)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("open data directory: %w", err)
	}
	return nil
}

func (h *wailsHost) NotifyVaultLocked() {
	h.mu.Lock()
	app := h.app
	h.mu.Unlock()
	if app != nil && app.Event != nil {
		app.Event.Emit("vault:locked")
	}
}
