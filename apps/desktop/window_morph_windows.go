//go:build windows

package main

import (
	"math"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/w32"
)

const windowMorphSubclassID = uintptr(0x56424D52) // "VBMR"

var (
	morphDwmapi              = syscall.NewLazyDLL("dwmapi.dll")
	procDwmFlush             = morphDwmapi.NewProc("DwmFlush")
	procRemoveWindowSubclass = trayComctl32.NewProc("RemoveWindowSubclass")

	windowMorphSubclassOnce sync.Once
	windowMorphSubclassCB   uintptr
)

func ensureWindowMorphSubclassCB() uintptr {
	windowMorphSubclassOnce.Do(func() {
		windowMorphSubclassCB = syscall.NewCallback(windowMorphSubclassWndProc)
	})
	return windowMorphSubclassCB
}

// windowMorphSubclassWndProc suppresses intermediate WM_SIZE events while the
// top-level HWND glides between normal and compact board bounds. Wails v3's
// WM_SIZE handler sleeps on the UI thread and synchronously reallocates the
// WebView2 swapchain on every resize call, which turns a smooth tween into a
// 15-25fps stutter. Deferring WM_SIZE until the final frame while painting the
// active solid theme brush lets DWM composite every frame at native VSync.
func windowMorphSubclassWndProc(hwnd, msg, wParam, lParam, uIdSubclass, dwRefData uintptr) uintptr {
	switch uint32(msg) {
	case w32.WM_SIZE:
		return 0
	case w32.WM_ERASEBKGND:
		if dwRefData != 0 {
			if rc := w32.GetClientRect(w32.HWND(hwnd)); rc != nil {
				w32.FillRect(w32.HDC(wParam), rc, w32.HBRUSH(dwRefData))
				return 1
			}
		}
	case w32.WM_PAINT:
		if dwRefData != 0 {
			var ps w32.PAINTSTRUCT
			if hdc := w32.BeginPaint(w32.HWND(hwnd), &ps); hdc != 0 {
				w32.FillRect(hdc, &ps.RcPaint, w32.HBRUSH(dwRefData))
				w32.EndPaint(w32.HWND(hwnd), &ps)
				return 0
			}
		}
	case w32.WM_NCDESTROY:
		_, _, _ = procRemoveWindowSubclass.Call(hwnd, ensureWindowMorphSubclassCB(), uIdSubclass)
	}
	ret, _, _ := procDefSubclassProc.Call(hwnd, msg, wParam, lParam)
	return ret
}

func waitForDwmVSync() bool {
	if err := procDwmFlush.Find(); err != nil {
		return false
	}
	hr, _, _ := procDwmFlush.Call()
	return hr == 0
}

func animateWindowBounds(win *application.WebviewWindow, targetDipW, targetDipH int, bgColour application.RGBA, allowTween bool) {
	if win == nil {
		return
	}
	hwnd := w32.HWND(uintptr(win.NativeWindow()))
	if hwnd == 0 {
		animateWindowBoundsFallback(win, targetDipW, targetDipH, allowTween)
		return
	}

	raw := w32.GetWindowRect(hwnd)
	if raw == nil {
		animateWindowBoundsFallback(win, targetDipW, targetDipH, allowTween)
		return
	}

	start := application.Rect{
		X:      int(raw.Left),
		Y:      int(raw.Top),
		Width:  int(raw.Right - raw.Left),
		Height: int(raw.Bottom - raw.Top),
	}

	dpi := w32.GetDpiForWindow(hwnd)
	if dpi == 0 {
		dpi = 96
	}
	targetPhysW := max(int(math.Round(float64(targetDipW)*float64(dpi)/96.0)), 1)
	targetPhysH := max(int(math.Round(float64(targetDipH)*float64(dpi)/96.0)), 1)

	var workArea application.Rect
	hasWorkArea := false
	if mon := w32.MonitorFromWindow(hwnd, w32.MONITOR_DEFAULTTONEAREST); mon != 0 {
		var mi w32.MONITORINFO
		mi.CbSize = uint32(unsafe.Sizeof(mi))
		if w32.GetMonitorInfo(mon, &mi) {
			workArea = application.Rect{
				X:      int(mi.RcWork.Left),
				Y:      int(mi.RcWork.Top),
				Width:  int(mi.RcWork.Right - mi.RcWork.Left),
				Height: int(mi.RcWork.Bottom - mi.RcWork.Top),
			}
			hasWorkArea = true
		}
	}

	target := computeTopRightAnchoredBounds(start, targetPhysW, targetPhysH, workArea, hasWorkArea)
	if !allowTween || !windowAnimationsEnabled() || !win.IsVisible() || start == target {
		application.InvokeSync(func() {
			w32.SetWindowPos(
				hwnd,
				0,
				target.X,
				target.Y,
				target.Width,
				target.Height,
				w32.SWP_NOZORDER|w32.SWP_NOACTIVATE,
			)
		})
		return
	}

	colorRef := w32.COLORREF(uint32(bgColour.Red) | uint32(bgColour.Green)<<8 | uint32(bgColour.Blue)<<16)
	brush := w32.CreateSolidBrush(colorRef)
	defer func() {
		if brush != 0 {
			w32.DeleteObject(w32.HGDIOBJ(brush))
		}
	}()

	cb := ensureWindowMorphSubclassCB()
	subclassed := false
	application.InvokeSync(func() {
		ret, _, _ := procSetWindowSubclass.Call(
			uintptr(hwnd),
			cb,
			windowMorphSubclassID,
			uintptr(brush),
		)
		subclassed = ret != 0
	})

	startedAt := time.Now()
	last := start
	for {
		if !waitForDwmVSync() {
			time.Sleep(windowMorphFallbackFrameStep)
		}
		progress := float64(time.Since(startedAt)) / float64(windowMorphDuration)
		if progress >= 1 {
			break
		}
		next := interpolateWindowRect(start, target, easeWindowMorphCurve(progress))
		if next == last {
			continue
		}
		// Break before hitting exact target while WM_SIZE is suppressed so the
		// final unsuppressed SetWindowPos naturally triggers one clean WM_SIZE.
		if next == target {
			break
		}
		last = next
		application.InvokeSync(func() {
			w32.SetWindowPos(
				hwnd,
				0,
				next.X,
				next.Y,
				next.Width,
				next.Height,
				w32.SWP_NOZORDER|w32.SWP_NOACTIVATE|w32.SWP_NOCOPYBITS,
			)
			w32.UpdateWindow(hwnd)
		})
	}

	application.InvokeSync(func() {
		if subclassed {
			_, _, _ = procRemoveWindowSubclass.Call(uintptr(hwnd), cb, windowMorphSubclassID)
		}
		w32.SetWindowPos(
			hwnd,
			0,
			target.X,
			target.Y,
			target.Width,
			target.Height,
			w32.SWP_NOZORDER|w32.SWP_NOACTIVATE|w32.SWP_FRAMECHANGED,
		)
		if last.Width == target.Width && last.Height == target.Height {
			if rc := w32.GetClientRect(hwnd); rc != nil {
				cw := uintptr(uint16(rc.Right - rc.Left))
				ch := uintptr(uint16(rc.Bottom - rc.Top))
				w32.SendMessage(hwnd, w32.WM_SIZE, w32.SIZE_RESTORED, cw|(ch<<16))
			}
		}
	})
}
