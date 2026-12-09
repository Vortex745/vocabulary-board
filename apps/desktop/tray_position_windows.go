//go:build windows

package main

import (
	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/w32"
)

func registerTrayDismissHook(trayWin *application.WebviewWindow, onDismiss func()) {
	if trayWin == nil || onDismiss == nil {
		return
	}
	// Listen strictly to top-level window deactivation (WA_INACTIVE) on Windows.
	// Common.WindowLostFocus also maps WM_KILLFOCUS, which fires when focus moves
	// from the host HWND into its child WebView2 control and would prematurely hide
	// the popup when clicking a menu item.
	trayWin.OnWindowEvent(events.Windows.WindowInactive, func(_ *application.WindowEvent) {
		onDismiss()
	})
}

func positionTrayMenuWindow(
	app *application.App,
	tray *application.SystemTray,
	win *application.WebviewWindow,
	offset int,
) {
	if win == nil {
		return
	}
	if tray != nil {
		if err := tray.PositionWindow(win, offset); err == nil {
			return
		}
	}

	if app == nil || app.Screen == nil {
		return
	}

	cx, cy, hasCursor := w32.GetCursorPos()
	var target *application.Screen
	if hasCursor {
		target = app.Screen.ScreenNearestPhysicalPoint(application.Point{X: cx, Y: cy})
	}
	if target == nil {
		target = app.Screen.GetPrimary()
	}
	if target == nil {
		return
	}

	bounds := win.Bounds()
	w := bounds.Width
	h := bounds.Height
	if w <= 0 {
		w = trayMenuWidth
	}
	if h <= 0 {
		h = trayMenuHeight
	}

	work := target.WorkArea
	minX := target.Bounds.X + work.X + offset
	minY := target.Bounds.Y + work.Y + offset
	maxX := target.Bounds.X + work.X + work.Width - w - offset
	maxY := target.Bounds.Y + work.Y + work.Height - h - offset
	if maxX < minX {
		maxX = minX
	}
	if maxY < minY {
		maxY = minY
	}

	newX := maxX
	newY := maxY
	if hasCursor {
		dip := app.Screen.PhysicalToDipPoint(application.Point{X: cx, Y: cy})
		newX = clampInt(dip.X-w/2, minX, maxX)
		newY = clampInt(dip.Y-h-offset, minY, maxY)
	}

	bounds.X = newX
	bounds.Y = newY
	bounds.Width = w
	bounds.Height = h
	win.SetBounds(bounds)
}

func clampInt(val, minVal, maxVal int) int {
	if val < minVal {
		return minVal
	}
	if val > maxVal {
		return maxVal
	}
	return val
}
