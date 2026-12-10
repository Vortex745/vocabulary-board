//go:build windows

package main

import (
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/w32"
)

const (
	// Win11 DWMWA_WINDOW_CORNER_PREFERENCE / DWMWCP_ROUND (ignored cleanly on Win10).
	dwmwaWindowCornerPreference w32.DWMWINDOWATTRIBUTE = 33
	dwmwcpRound                 uint32                 = 2

	trayMenuCursorGap        = 12
	trayMenuRevealDelayWin   = 25 * time.Millisecond
	trayOverflowHitPaddingPx = 24
	trayCompanionPollPeriod  = 30 * time.Millisecond

	trayWindowSubclassID     = uintptr(0x5642544D) // "VBTM"
	maNoActivate             = uintptr(3)
	spiGetClientAreaAnimFlag = uintptr(0x1042)
)

var (
	trayComctl32          = syscall.NewLazyDLL("comctl32.dll")
	procSetWindowSubclass = trayComctl32.NewProc("SetWindowSubclass")
	procDefSubclassProc   = trayComctl32.NewProc("DefSubclassProc")

	trayUser32                = syscall.NewLazyDLL("user32.dll")
	procIsChild               = trayUser32.NewProc("IsChild")
	procSystemParametersInfoW = trayUser32.NewProc("SystemParametersInfoW")

	win11OverflowClassUTF16 = w32.MustStringToUTF16Ptr("TopLevelWindowForOverflowXamlIsland")
	win10OverflowClassUTF16 = w32.MustStringToUTF16Ptr("NotifyIconOverflowWindow")
	shellTrayClassUTF16     = w32.MustStringToUTF16Ptr("Shell_TrayWnd")
)

type trayTaskbarEdge uint8

const (
	trayTaskbarEdgeUnknown trayTaskbarEdge = iota
	trayTaskbarEdgeBottom
	trayTaskbarEdgeTop
	trayTaskbarEdgeLeft
	trayTaskbarEdgeRight
)

type trayRevealTarget struct {
	overflowHWND w32.HWND
}

var (
	roundedTrayHWND         atomic.Uintptr
	subclassedTrayHWND      atomic.Uintptr
	trayCompanionNoActivate atomic.Bool
	traySubclassOnce        sync.Once
	traySubclassCB          uintptr

	trayCompanion = &trayOverflowWatcher{}
)

// trayOverflowWatcher keeps a tray menu opened from the Windows overflow flyout
// synchronized with the flyout lifetime while the menu is visible.
type trayOverflowWatcher struct {
	mu                sync.Mutex
	overflowHWND      w32.HWND
	trayHWND          w32.HWND
	stopCh            chan struct{}
	onExternalDismiss func()
}

func (w *trayOverflowWatcher) isActive() bool {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.overflowHWND != 0
}

func (w *trayOverflowWatcher) start(overflowHWND, trayHWND w32.HWND, onExternalDismiss func()) {
	w.stop()
	if overflowHWND == 0 || trayHWND == 0 || onExternalDismiss == nil {
		return
	}
	stopCh := make(chan struct{})
	w.mu.Lock()
	w.overflowHWND = overflowHWND
	w.trayHWND = trayHWND
	w.stopCh = stopCh
	w.onExternalDismiss = onExternalDismiss
	w.mu.Unlock()

	go func(ch <-chan struct{}) {
		ticker := time.NewTicker(trayCompanionPollPeriod)
		defer ticker.Stop()
		for {
			select {
			case <-ch:
				return
			case <-ticker.C:
				application.InvokeAsync(w.checkOnUIThread)
			}
		}
	}(stopCh)
}

func (w *trayOverflowWatcher) stop() w32.HWND {
	w.mu.Lock()
	overflowHWND := w.overflowHWND
	stopCh := w.stopCh
	w.overflowHWND = 0
	w.trayHWND = 0
	w.stopCh = nil
	w.onExternalDismiss = nil
	w.mu.Unlock()

	if stopCh != nil {
		close(stopCh)
	}
	return overflowHWND
}

func (w *trayOverflowWatcher) checkOnUIThread() {
	w.mu.Lock()
	overflowHWND := w.overflowHWND
	trayHWND := w.trayHWND
	dismiss := w.onExternalDismiss
	w.mu.Unlock()
	if overflowHWND == 0 || dismiss == nil {
		return
	}

	fg := w32.GetForegroundWindow()
	if !shouldDismissCompanionTrayMenu(
		isOverflowWindowVisible(overflowHWND),
		uintptr(fg),
		isWindowRelatedTo(fg, overflowHWND),
		isWindowRelatedTo(fg, trayHWND),
	) {
		return
	}

	leftDown := w32.GetAsyncKeyState(w32.VK_LBUTTON)&0x8000 != 0
	cx, cy, hasCursor := w32.GetCursorPos()
	if shouldDeferCompanionDismiss(leftDown, application.Point{X: cx, Y: cy}, hasCursor, rectOfHWND(trayHWND)) {
		return
	}
	dismiss()
}

func registerTrayDismissHook(trayWin *application.WebviewWindow, onExternalDismiss func()) {
	if trayWin == nil || onExternalDismiss == nil {
		return
	}
	// Listen strictly to top-level deactivation (WA_INACTIVE) so moving focus into
	// the child WebView2 HWND does not prematurely hide the popup on click.
	trayWin.OnWindowEvent(events.Windows.WindowInactive, func(_ *application.WindowEvent) {
		if trayCompanion.isActive() {
			trayCompanion.checkOnUIThread()
			return
		}
		onExternalDismiss()
	})
}

func positionTrayMenuWindow(
	app *application.App,
	_ *application.SystemTray,
	win *application.WebviewWindow,
	offset int,
) trayRevealTarget {
	if win == nil || app == nil || app.Screen == nil {
		return trayRevealTarget{}
	}

	cx, cy, hasCursor := w32.GetCursorPos()
	overflowHWND := findActiveTrayOverflowWindow(application.Point{X: cx, Y: cy}, hasCursor)

	var target *application.Screen
	if hasCursor {
		target = app.Screen.ScreenNearestPhysicalPoint(application.Point{X: cx, Y: cy})
	}
	if target == nil {
		target = app.Screen.GetPrimary()
	}
	if target == nil {
		return trayRevealTarget{overflowHWND: overflowHWND}
	}

	bounds := win.Bounds()
	w, h := bounds.Width, bounds.Height
	if w <= 0 {
		w = trayMenuWidth
	}
	if h <= 0 {
		h = trayMenuHeight
	}

	var cursorDip application.Point
	if hasCursor {
		cursorDip = app.Screen.PhysicalToDipPoint(application.Point{X: cx, Y: cy})
	}

	origin := computeTrayMenuOrigin(
		target.WorkArea,
		w,
		h,
		offset,
		trayMenuCursorGap,
		cursorDip,
		hasCursor,
		detectTrayTaskbarEdge(),
	)

	bounds.X, bounds.Y, bounds.Width, bounds.Height = origin.X, origin.Y, w, h
	win.SetBounds(bounds)
	return trayRevealTarget{overflowHWND: overflowHWND}
}

func scheduleTrayMenuReveal(
	win *application.WebviewWindow,
	target trayRevealTarget,
	shouldShow func() bool,
	onExternalDismiss func(),
) {
	if win == nil || shouldShow == nil {
		return
	}
	// Defer Show past Wails's synchronous WM_RBUTTONUP / WM_CONTEXTMENU callbacks.
	time.AfterFunc(trayMenuRevealDelayWin, func() {
		application.InvokeAsync(func() {
			if !shouldShow() {
				return
			}
			trayHWND := nativeHWND(win)
			applyTrayWindowCorners(trayHWND)

			if target.overflowHWND != 0 {
				if !isOverflowWindowVisible(target.overflowHWND) {
					if onExternalDismiss != nil {
						onExternalDismiss()
					}
					return
				}
				ensureTrayWindowSubclass(trayHWND)
				setTrayNoActivate(trayHWND, true)
				if trayHWND != 0 {
					w32.ShowWindow(trayHWND, w32.SW_SHOWNOACTIVATE)
				}
				win.Show()
				if trayHWND != 0 {
					w32.SetWindowPos(
						trayHWND, w32.HWND_TOPMOST, 0, 0, 0, 0,
						w32.SWP_NOMOVE|w32.SWP_NOSIZE|w32.SWP_NOACTIVATE,
					)
				}
				trayCompanion.start(target.overflowHWND, trayHWND, onExternalDismiss)
				return
			}

			trayCompanion.stop()
			setTrayNoActivate(trayHWND, false)
			win.Show()
			win.Focus()
		})
	})
}

func hideTrayMenuWindow(win *application.WebviewWindow, dismissOverflow bool) bool {
	if win == nil {
		return false
	}
	var wasVisible bool
	application.InvokeSync(func() {
		overflowHWND := trayCompanion.stop()
		trayHWND := nativeHWND(win)
		wasVisible = win.IsVisible()
		setTrayNoActivate(trayHWND, false)
		if wasVisible {
			win.Hide()
		}
		if dismissOverflow && overflowHWND != 0 && isOverflowWindowVisible(overflowHWND) {
			if shellTray := w32.FindWindowW(shellTrayClassUTF16, nil); shellTray != 0 {
				w32.SetForegroundWindow(shellTray)
			}
		}
	})
	return wasVisible
}

func nativeHWND(win *application.WebviewWindow) w32.HWND {
	if win == nil {
		return 0
	}
	if native := win.NativeWindow(); native != nil {
		return w32.HWND(uintptr(native))
	}
	return 0
}

func applyTrayWindowCorners(hwnd w32.HWND) {
	if hwnd == 0 || roundedTrayHWND.Load() == uintptr(hwnd) {
		return
	}
	preference := dwmwcpRound
	_ = w32.DwmSetWindowAttribute(
		hwnd, dwmwaWindowCornerPreference, unsafe.Pointer(&preference), unsafe.Sizeof(preference),
	)
	roundedTrayHWND.Store(uintptr(hwnd))
}

func ensureTrayWindowSubclass(hwnd w32.HWND) {
	if hwnd == 0 || subclassedTrayHWND.Load() == uintptr(hwnd) {
		return
	}
	traySubclassOnce.Do(func() {
		traySubclassCB = syscall.NewCallback(trayWindowSubclassProc)
	})
	if ret, _, _ := procSetWindowSubclass.Call(uintptr(hwnd), traySubclassCB, trayWindowSubclassID, 0); ret != 0 {
		subclassedTrayHWND.Store(uintptr(hwnd))
	}
}

func trayWindowSubclassProc(hwnd uintptr, msg uint32, wParam, lParam, _, _ uintptr) uintptr {
	if trayCompanionNoActivate.Load() {
		switch msg {
		case w32.WM_WINDOWPOSCHANGING:
			if lParam != 0 {
				wp := (*w32.WINDOWPOS)(*(*unsafe.Pointer)(unsafe.Pointer(&lParam)))
				wp.Flags |= w32.SWP_NOACTIVATE
			}
		case w32.WM_MOUSEACTIVATE:
			return maNoActivate
		}
	}
	ret, _, _ := procDefSubclassProc.Call(hwnd, uintptr(msg), wParam, lParam)
	return ret
}

func setTrayNoActivate(hwnd w32.HWND, enabled bool) {
	trayCompanionNoActivate.Store(enabled)
	if hwnd == 0 {
		return
	}
	current := uint32(w32.GetWindowLong(hwnd, w32.GWL_EXSTYLE))
	next := current
	if enabled {
		next |= w32.WS_EX_NOACTIVATE
	} else {
		next &^= w32.WS_EX_NOACTIVATE
	}
	if next != current {
		w32.SetWindowLong(hwnd, w32.GWL_EXSTYLE, next)
	}
}

func findActiveTrayOverflowWindow(cursorPhys application.Point, hasCursor bool) w32.HWND {
	fg := w32.GetForegroundWindow()
	for _, className := range []*uint16{win11OverflowClassUTF16, win10OverflowClassUTF16} {
		hwnd := w32.FindWindowW(className, nil)
		if hwnd != 0 && shouldUseTrayOverflowCompanion(
			isOverflowWindowVisible(hwnd),
			uintptr(hwnd),
			rectOfHWND(hwnd),
			cursorPhys,
			hasCursor,
			isWindowRelatedTo(fg, hwnd),
			trayOverflowHitPaddingPx,
		) {
			return hwnd
		}
	}
	return 0
}

func isOverflowWindowVisible(hwnd w32.HWND) bool {
	if hwnd == 0 || !w32.IsWindow(hwnd) || !w32.IsVisible(uintptr(hwnd)) {
		return false
	}
	var cloaked uint32
	if w32.DwmGetWindowAttribute(hwnd, w32.DWMWA_CLOAKED, unsafe.Pointer(&cloaked), unsafe.Sizeof(cloaked)) == 0 && cloaked != 0 {
		return false
	}
	rect := rectOfHWND(hwnd)
	return rect.Width > 0 && rect.Height > 0
}

func rectOfHWND(hwnd w32.HWND) application.Rect {
	if hwnd == 0 {
		return application.Rect{}
	}
	rc := w32.GetWindowRect(hwnd)
	if rc == nil {
		return application.Rect{}
	}
	return application.Rect{
		X:      int(rc.Left),
		Y:      int(rc.Top),
		Width:  int(rc.Right - rc.Left),
		Height: int(rc.Bottom - rc.Top),
	}
}

func isWindowRelatedTo(hwnd, target w32.HWND) bool {
	if hwnd == 0 || target == 0 {
		return false
	}
	if hwnd == target || w32.GetWindow(hwnd, w32.GW_OWNER) == target {
		return true
	}
	ret, _, _ := procIsChild.Call(uintptr(target), uintptr(hwnd))
	return ret != 0
}

func shouldUseTrayOverflowCompanion(
	overflowVisible bool,
	overflowHWND uintptr,
	overflowRect application.Rect,
	cursorPhys application.Point,
	hasCursor bool,
	fgRelatedToOverflow bool,
	hitPadding int,
) bool {
	if !overflowVisible || overflowHWND == 0 {
		return false
	}
	return (hasCursor && pointInRectWithMargin(cursorPhys, overflowRect, hitPadding)) || fgRelatedToOverflow
}

func shouldDismissCompanionTrayMenu(
	overflowVisible bool,
	fgHWND uintptr,
	fgRelatedToOverflow bool,
	fgRelatedToTray bool,
) bool {
	if !overflowVisible {
		return true
	}
	return fgHWND != 0 && !fgRelatedToOverflow && !fgRelatedToTray
}

func shouldDeferCompanionDismiss(
	leftButtonDown bool,
	cursorPhys application.Point,
	hasCursor bool,
	trayRect application.Rect,
) bool {
	return leftButtonDown && hasCursor && pointInRectWithMargin(cursorPhys, trayRect, 0)
}

func pointInRectWithMargin(pt application.Point, rect application.Rect, margin int) bool {
	if rect.Width <= 0 || rect.Height <= 0 {
		return false
	}
	return pt.X >= rect.X-margin && pt.X <= rect.X+rect.Width+margin &&
		pt.Y >= rect.Y-margin && pt.Y <= rect.Y+rect.Height+margin
}

func detectTrayTaskbarEdge() trayTaskbarEdge {
	bar := w32.GetTaskbarPosition()
	if bar == nil {
		return trayTaskbarEdgeUnknown
	}
	switch bar.UEdge {
	case w32.ABE_BOTTOM:
		return trayTaskbarEdgeBottom
	case w32.ABE_TOP:
		return trayTaskbarEdgeTop
	case w32.ABE_LEFT:
		return trayTaskbarEdgeLeft
	case w32.ABE_RIGHT:
		return trayTaskbarEdgeRight
	default:
		return trayTaskbarEdgeUnknown
	}
}

func computeTrayMenuOrigin(
	workArea application.Rect,
	menuWidth, menuHeight, margin, cursorGap int,
	cursorDip application.Point,
	hasCursor bool,
	edge trayTaskbarEdge,
) application.Point {
	minX := workArea.X + margin
	minY := workArea.Y + margin
	maxX := max(workArea.X+workArea.Width-menuWidth-margin, minX)
	maxY := max(workArea.Y+workArea.Height-menuHeight-margin, minY)

	if !hasCursor {
		switch edge {
		case trayTaskbarEdgeTop:
			return application.Point{X: maxX, Y: minY}
		case trayTaskbarEdgeLeft:
			return application.Point{X: minX, Y: maxY}
		default:
			return application.Point{X: maxX, Y: maxY}
		}
	}

	resolvedEdge := edge
	if resolvedEdge == trayTaskbarEdgeUnknown {
		if cursorDip.Y >= workArea.Y+workArea.Height/2 {
			resolvedEdge = trayTaskbarEdgeBottom
		} else {
			resolvedEdge = trayTaskbarEdgeTop
		}
	}

	switch resolvedEdge {
	case trayTaskbarEdgeTop:
		return application.Point{
			X: clampInt(cursorDip.X-menuWidth/2, minX, maxX),
			Y: clampInt(cursorDip.Y+cursorGap, minY, maxY),
		}
	case trayTaskbarEdgeLeft:
		return application.Point{
			X: clampInt(cursorDip.X+cursorGap, minX, maxX),
			Y: clampInt(cursorDip.Y-menuHeight/2, minY, maxY),
		}
	case trayTaskbarEdgeRight:
		return application.Point{
			X: clampInt(cursorDip.X-menuWidth-cursorGap, minX, maxX),
			Y: clampInt(cursorDip.Y-menuHeight/2, minY, maxY),
		}
	default:
		return application.Point{
			X: clampInt(cursorDip.X-menuWidth/2, minX, maxX),
			Y: clampInt(cursorDip.Y-menuHeight-cursorGap, minY, maxY),
		}
	}
}

func windowAnimationsEnabled() bool {
	var enabled int32 = 1
	if ret, _, _ := procSystemParametersInfoW.Call(
		spiGetClientAreaAnimFlag, 0, uintptr(unsafe.Pointer(&enabled)), 0,
	); ret != 0 {
		return enabled != 0
	}
	return true
}

func clampInt(val, minVal, maxVal int) int {
	return min(max(val, minVal), maxVal)
}
