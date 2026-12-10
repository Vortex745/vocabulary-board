//go:build !windows

package main

import "github.com/wailsapp/wails/v3/pkg/application"

func animateWindowBounds(win *application.WebviewWindow, targetW, targetH int, _ application.RGBA, allowTween bool) {
	animateWindowBoundsFallback(win, targetW, targetH, allowTween)
}
