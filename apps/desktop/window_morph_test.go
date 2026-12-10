package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestComputeTopRightAnchoredBounds(t *testing.T) {
	work := application.Rect{X: 0, Y: 0, Width: 1920, Height: 1040}

	tests := []struct {
		name        string
		start       application.Rect
		targetW     int
		targetH     int
		workArea    application.Rect
		hasWorkArea bool
		want        application.Rect
	}{
		{
			name:        "shrinking to board keeps top-right edge pinned",
			start:       application.Rect{X: 300, Y: 120, Width: 1180, Height: 780},
			targetW:     315,
			targetH:     513,
			workArea:    work,
			hasWorkArea: true,
			want:        application.Rect{X: 1165, Y: 120, Width: 315, Height: 513},
		},
		{
			name:        "expanding back to workspace keeps top-right edge pinned",
			start:       application.Rect{X: 1165, Y: 120, Width: 315, Height: 513},
			targetW:     1180,
			targetH:     780,
			workArea:    work,
			hasWorkArea: true,
			want:        application.Rect{X: 300, Y: 120, Width: 1180, Height: 780},
		},
		{
			name:        "expanding from left edge clamps cleanly inside workArea",
			start:       application.Rect{X: 40, Y: 100, Width: 315, Height: 513},
			targetW:     1180,
			targetH:     780,
			workArea:    work,
			hasWorkArea: true,
			want:        application.Rect{X: 0, Y: 100, Width: 1180, Height: 780},
		},
		{
			name:        "expanding near bottom clamps Y inside workArea",
			start:       application.Rect{X: 1200, Y: 480, Width: 315, Height: 513},
			targetW:     1180,
			targetH:     780,
			workArea:    work,
			hasWorkArea: true,
			want:        application.Rect{X: 335, Y: 260, Width: 1180, Height: 780},
		},
		{
			name:        "secondary monitor with negative X origin clamps to negative workArea",
			start:       application.Rect{X: -1880, Y: 80, Width: 315, Height: 513},
			targetW:     1180,
			targetH:     780,
			workArea:    application.Rect{X: -1920, Y: 0, Width: 1920, Height: 1040},
			hasWorkArea: true,
			want:        application.Rect{X: -1920, Y: 80, Width: 1180, Height: 780},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := computeTopRightAnchoredBounds(tc.start, tc.targetW, tc.targetH, tc.workArea, tc.hasWorkArea)
			if got != tc.want {
				t.Fatalf("computeTopRightAnchoredBounds() = %+v, want %+v", got, tc.want)
			}
		})
	}
}

func TestEaseWindowMorphCurveAndEdgePinnedInterpolation(t *testing.T) {
	if got := easeWindowMorphCurve(0); got != 0 {
		t.Fatalf("easeWindowMorphCurve(0) = %v, want 0", got)
	}
	if got := easeWindowMorphCurve(1); got != 1 {
		t.Fatalf("easeWindowMorphCurve(1) = %v, want 1", got)
	}
	prev := 0.0
	for i := 1; i <= 40; i++ {
		cur := easeWindowMorphCurve(float64(i) / 40.0)
		if cur < prev {
			t.Fatalf("easeWindowMorphCurve not monotonic at step %d: %v < %v", i, cur, prev)
		}
		prev = cur
	}
	// Asymmetric ease-in-out morph curve: smooth acceleration without a frame-1 snap,
	// strong mid-flight glide (~78% at t=0.5), and crisp landing without a flat dead tail.
	if early := easeWindowMorphCurve(0.15); early <= 0.05 || early >= 0.25 {
		t.Fatalf("easeWindowMorphCurve(0.15) = %v, expected smooth takeoff in (0.05, 0.25)", early)
	}
	if mid := easeWindowMorphCurve(0.5); mid <= 0.70 || mid >= 0.88 {
		t.Fatalf("easeWindowMorphCurve(0.5) = %v, expected fluid mid-glide in (0.70, 0.88)", mid)
	}
	if late := easeWindowMorphCurve(0.75); late <= 0.92 || late >= 0.99 {
		t.Fatalf("easeWindowMorphCurve(0.75) = %v, expected crisp landing in (0.92, 0.99)", late)
	}

	start := application.Rect{X: 300, Y: 120, Width: 1180, Height: 780}
	target := application.Rect{X: 1165, Y: 120, Width: 315, Height: 513}
	wantRight := start.X + start.Width
	for i := 0; i <= 40; i++ {
		frame := interpolateWindowRect(start, target, easeWindowMorphCurve(float64(i)/40.0))
		if frame.X+frame.Width != wantRight {
			t.Fatalf("step %d right edge drifted: got %d, want %d (rect=%+v)", i, frame.X+frame.Width, wantRight, frame)
		}
		if frame.Y != start.Y {
			t.Fatalf("step %d top edge drifted: got %d, want %d", i, frame.Y, start.Y)
		}
	}
}
