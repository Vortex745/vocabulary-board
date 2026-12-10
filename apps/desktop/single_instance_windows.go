//go:build windows

package main

import (
	"github.com/wailsapp/wails/v3/pkg/w32"
)

var procAllowSetForegroundWindow = trayUser32.NewProc("AllowSetForegroundWindow")

// wakeExistingInstance checks whether another instance already holds Wails's
// single-instance IPC window, grants it foreground focus permission, forwards
// an activation message, and reports whether the current process should exit.
func wakeExistingInstance(uniqueID string) bool {
	if uniqueID == "" {
		return false
	}
	id := "wails-app-" + uniqueID
	hwnd := w32.FindWindowW(
		w32.MustStringToUTF16Ptr(id+"-sic"),
		w32.MustStringToUTF16Ptr(id+"-siw"),
	)
	if hwnd == 0 {
		return false
	}
	if _, pid := w32.GetWindowThreadProcessId(hwnd); pid > 0 {
		_, _, _ = procAllowSetForegroundWindow.Call(uintptr(uint32(pid)))
	}
	w32.SendMessageToWindow(hwnd, "{}")
	return true
}
