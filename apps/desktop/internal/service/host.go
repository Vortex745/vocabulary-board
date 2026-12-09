package service

import "vocabulary-board/desktop/internal/model"

type DesktopHost interface {
	SetClipboardText(text string) error
	HideWindow()
	HideWindowAfterCopy()
	ShowWindow()
	EmitToggleBoardMode()
	HideTrayMenu()
	QuitApp()
	SyncTheme(isDark bool)
	UpdateHotkey(oldHotkey, newHotkey string) error
	OpenDir(dir string) error
	NotifyVaultLocked()
	WindowState() model.WindowState
	EnterBoardMode() model.WindowState
	ExitBoardMode() model.WindowState
	SetBoardPinned(pinned bool) model.WindowState
}

type NoopDesktopHost struct{}

func (NoopDesktopHost) SetClipboardText(string) error       { return nil }
func (NoopDesktopHost) HideWindow()                         {}
func (NoopDesktopHost) HideWindowAfterCopy()                {}
func (NoopDesktopHost) ShowWindow()                         {}
func (NoopDesktopHost) EmitToggleBoardMode()                {}
func (NoopDesktopHost) HideTrayMenu()                       {}
func (NoopDesktopHost) QuitApp()                            {}
func (NoopDesktopHost) SyncTheme(bool)                      {}
func (NoopDesktopHost) UpdateHotkey(string, string) error   { return nil }
func (NoopDesktopHost) OpenDir(string) error                { return nil }
func (NoopDesktopHost) NotifyVaultLocked()                  {}
func (NoopDesktopHost) WindowState() model.WindowState      { return model.WindowState{} }
func (NoopDesktopHost) EnterBoardMode() model.WindowState   { return model.WindowState{} }
func (NoopDesktopHost) ExitBoardMode() model.WindowState    { return model.WindowState{} }
func (NoopDesktopHost) SetBoardPinned(bool) model.WindowState { return model.WindowState{} }

func normalizeHost(host DesktopHost) DesktopHost {
	if host == nil {
		return NoopDesktopHost{}
	}
	return host
}
