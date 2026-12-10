//go:build !windows

package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

type trayRevealTarget struct{}

func registerTrayDismissHook(trayWin *application.WebviewWindow, onExternalDismiss func()) {
	if trayWin == nil || onExternalDismiss == nil {
		return
	}
	trayWin.OnWindowEvent(events.Common.WindowLostFocus, func(_ *application.WindowEvent) {
		onExternalDismiss()
	})
}

func positionTrayMenuWindow(
	_ *application.App,
	tray *application.SystemTray,
	win *application.WebviewWindow,
	offset int,
) trayRevealTarget {
	if tray == nil || win == nil {
		return trayRevealTarget{}
	}
	_ = tray.PositionWindow(win, offset)
	return trayRevealTarget{}
}

func scheduleTrayMenuReveal(
	win *application.WebviewWindow,
	_ trayRevealTarget,
	shouldShow func() bool,
	_ func(),
) {
	if win == nil || shouldShow == nil {
		return
	}
	if !shouldShow() {
		return
	}
	win.Show()
	win.Focus()
}

func hideTrayMenuWindow(win *application.WebviewWindow, _ bool) bool {
	if win == nil {
		return false
	}
	wasVisible := win.IsVisible()
	if wasVisible {
		win.Hide()
	}
	return wasVisible
}

func windowAnimationsEnabled() bool {
	return true
}
