//go:build !windows

package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

func registerTrayDismissHook(trayWin *application.WebviewWindow, onDismiss func()) {
	if trayWin == nil || onDismiss == nil {
		return
	}
	trayWin.OnWindowEvent(events.Common.WindowLostFocus, func(_ *application.WindowEvent) {
		onDismiss()
	})
}

func positionTrayMenuWindow(
	_ *application.App,
	tray *application.SystemTray,
	win *application.WebviewWindow,
	offset int,
) {
	if tray == nil || win == nil {
		return
	}
	_ = tray.PositionWindow(win, offset)
}
