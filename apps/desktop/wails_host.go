package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"

	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/service"
)

var _ service.DesktopHost = (*wailsHost)(nil)

type wailsWindowOps struct {
	win *application.WebviewWindow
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
	o.win.SetSize(width, height)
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

type wailsHost struct {
	mu           sync.Mutex
	app          *application.App
	win          *application.WebviewWindow
	activeHotkey string
	windowCtrl   *service.WindowController
}

func newWailsHost() *wailsHost {
	return &wailsHost{
		windowCtrl: service.NewWindowController(),
	}
}

func (h *wailsHost) windowOps() service.WindowOps {
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win == nil {
		return nil
	}
	return wailsWindowOps{win: win}
}

func (h *wailsHost) Attach(app *application.App, win *application.WebviewWindow) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.app = app
	h.win = win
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
	h.windowCtrl.HideAfterCopy(h.windowOps())
}

func (h *wailsHost) WindowState() model.WindowState {
	return h.windowCtrl.State()
}

func (h *wailsHost) EnterBoardMode() model.WindowState {
	return h.windowCtrl.EnterBoardMode(h.windowOps())
}

func (h *wailsHost) ExitBoardMode() model.WindowState {
	return h.windowCtrl.ExitBoardMode(h.windowOps())
}

func (h *wailsHost) SetBoardPinned(pinned bool) model.WindowState {
	return h.windowCtrl.SetBoardPinned(h.windowOps(), pinned)
}

func (h *wailsHost) EmitToggleBoardMode() {
	h.ShowWindow()
	h.mu.Lock()
	app := h.app
	h.mu.Unlock()
	if app != nil && app.Event != nil {
		app.Event.Emit("window:toggle-board-mode")
	}
}

func (h *wailsHost) ShowWindow() {
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win == nil {
		return
	}
	win.Restore()
	win.Show()
	win.Focus()
}

func (h *wailsHost) ToggleWindow() {
	h.mu.Lock()
	win := h.win
	h.mu.Unlock()
	if win == nil {
		return
	}
	if win.IsVisible() && win.IsFocused() {
		win.Hide()
		return
	}
	win.Restore()
	win.Show()
	win.Focus()
}

func (h *wailsHost) UpdateHotkey(oldHotkey, newHotkey string) error {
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

func (h *wailsHost) OpenDir(dir string) error {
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
