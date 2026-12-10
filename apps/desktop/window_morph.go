package main

import (
	"math"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
)

const (
	windowMorphDuration          = 175 * time.Millisecond
	windowMorphFallbackFrameStep = 8 * time.Millisecond
)

// computeTopRightAnchoredBounds resizes a window to targetW x targetH while keeping
// its top-right corner anchored (where the board-mode toggle sits), clamped inside
// workArea when available so multi-monitor and edge-dragged windows stay on screen.
func computeTopRightAnchoredBounds(
	start application.Rect,
	targetW, targetH int,
	workArea application.Rect,
	hasWorkArea bool,
) application.Rect {
	x := start.X + start.Width - targetW
	y := start.Y

	if hasWorkArea && workArea.Width > 0 && workArea.Height > 0 {
		maxX := max(workArea.X+workArea.Width-targetW, workArea.X)
		maxY := max(workArea.Y+workArea.Height-targetH, workArea.Y)
		x = min(max(x, workArea.X), maxX)
		y = min(max(y, workArea.Y), maxY)
	}

	return application.Rect{
		X:      x,
		Y:      y,
		Width:  targetW,
		Height: targetH,
	}
}

// easeWindowMorphCurve evaluates asymmetric ease-in-out cubic-bezier(0.32, 0.08, 0.22, 1)
// for on-screen window morphing: smooth organic acceleration off the starting frame,
// fluid mid-flight glide, and a crisp deceleration tail that hands off directly into
// the content spring reveal without a dead flat pause.
func easeWindowMorphCurve(t float64) float64 {
	if t <= 0 {
		return 0
	}
	if t >= 1 {
		return 1
	}
	// Solve B_x(u) = t on [0, 1] for x1=0.32, x2=0.22, then evaluate B_y(u) for y1=0.08, y2=1.0.
	lo, hi := 0.0, 1.0
	for range 16 {
		mid := 0.5 * (lo + hi)
		inv := 1 - mid
		bx := 3*inv*inv*mid*0.32 + 3*inv*mid*mid*0.22 + mid*mid*mid
		if bx < t {
			lo = mid
		} else {
			hi = mid
		}
	}
	u := 0.5 * (lo + hi)
	inv := 1 - u
	return 3*inv*inv*u*0.08 + 3*inv*u*u + u*u*u
}

// interpolateWindowRect interpolates edges (left, right, top, bottom) rather than
// origin + size independently, eliminating 1px rounding jitter on anchored edges.
func interpolateWindowRect(start, target application.Rect, eased float64) application.Rect {
	if eased <= 0 {
		return start
	}
	if eased >= 1 {
		return target
	}
	lerp := func(a, b int) int {
		return int(math.Round(float64(a) + float64(b-a)*eased))
	}
	left := lerp(start.X, target.X)
	right := lerp(start.X+start.Width, target.X+target.Width)
	top := lerp(start.Y, target.Y)
	bottom := lerp(start.Y+start.Height, target.Y+target.Height)
	return application.Rect{
		X:      left,
		Y:      top,
		Width:  max(right-left, 1),
		Height: max(bottom-top, 1),
	}
}

func animateWindowBoundsFallback(win *application.WebviewWindow, targetW, targetH int, allowTween bool) {
	if win == nil {
		return
	}
	start := win.Bounds()
	var workArea application.Rect
	hasWorkArea := false
	if scr, err := win.GetScreen(); err == nil && scr != nil {
		workArea = scr.WorkArea
		hasWorkArea = true
	}

	target := computeTopRightAnchoredBounds(start, targetW, targetH, workArea, hasWorkArea)
	if !allowTween || !windowAnimationsEnabled() || !win.IsVisible() || start == target {
		win.SetBounds(target)
		return
	}

	startedAt := time.Now()
	ticker := time.NewTicker(windowMorphFallbackFrameStep)
	defer ticker.Stop()

	last := start
	for {
		<-ticker.C
		progress := float64(time.Since(startedAt)) / float64(windowMorphDuration)
		if progress >= 1 {
			win.SetBounds(target)
			return
		}
		next := interpolateWindowRect(start, target, easeWindowMorphCurve(progress))
		if next != last {
			win.SetBounds(next)
			last = next
		}
	}
}
