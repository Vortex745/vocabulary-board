//go:build windows

package main

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestComputeTrayMenuOrigin(t *testing.T) {
	primaryWork := application.Rect{X: 0, Y: 0, Width: 2048, Height: 1104} // 2560x1440 @ 125% DPI

	tests := []struct {
		name       string
		workArea   application.Rect
		cursor     application.Point
		hasCursor  bool
		edge       trayTaskbarEdge
		wantOrigin application.Point
	}{
		{"win11 overflow flyout anchors above cursor", primaryWork, application.Point{X: 1612, Y: 1034}, true, trayTaskbarEdgeBottom, application.Point{X: 1496, Y: 814}},
		{"bottom taskbar pinned clamps flush above taskbar", primaryWork, application.Point{X: 1860, Y: 1128}, true, trayTaskbarEdgeBottom, application.Point{X: 1744, Y: 888}},
		{"bottom right edge clamps inside work area", primaryWork, application.Point{X: 2020, Y: 1128}, true, trayTaskbarEdgeBottom, application.Point{X: 1808, Y: 888}},
		{"bottom left edge clamps to minX", primaryWork, application.Point{X: 30, Y: 1128}, true, trayTaskbarEdgeBottom, application.Point{X: 8, Y: 888}},
		{"left secondary monitor negative origin", application.Rect{X: -1920, Y: 0, Width: 1920, Height: 1032}, application.Point{X: -320, Y: 960}, true, trayTaskbarEdgeBottom, application.Point{X: -436, Y: 740}},
		{"right secondary monitor non-zero origin", application.Rect{X: 2048, Y: 120, Width: 1920, Height: 1032}, application.Point{X: 3920, Y: 1170}, true, trayTaskbarEdgeBottom, application.Point{X: 3728, Y: 936}},
		{"top taskbar opens below taskbar", application.Rect{X: 0, Y: 48, Width: 1920, Height: 1032}, application.Point{X: 1700, Y: 24}, true, trayTaskbarEdgeTop, application.Point{X: 1584, Y: 56}},
		{"top overflow opens below cursor", application.Rect{X: 0, Y: 48, Width: 1920, Height: 1032}, application.Point{X: 1700, Y: 110}, true, trayTaskbarEdgeTop, application.Point{X: 1584, Y: 122}},
		{"left taskbar opens to right", application.Rect{X: 64, Y: 0, Width: 1856, Height: 1080}, application.Point{X: 32, Y: 900}, true, trayTaskbarEdgeLeft, application.Point{X: 72, Y: 796}},
		{"right taskbar opens to left", application.Rect{X: 0, Y: 0, Width: 1856, Height: 1080}, application.Point{X: 1890, Y: 900}, true, trayTaskbarEdgeRight, application.Point{X: 1616, Y: 796}},
		{"unknown edge infers top for upper-half cursor", primaryWork, application.Point{X: 1000, Y: 200}, true, trayTaskbarEdgeUnknown, application.Point{X: 884, Y: 212}},
		{"no cursor falls back to bottom-right", primaryWork, application.Point{}, false, trayTaskbarEdgeBottom, application.Point{X: 1808, Y: 888}},
		{"undersized work area clamps to min bounds", application.Rect{X: 100, Y: 50, Width: 180, Height: 150}, application.Point{X: 190, Y: 180}, true, trayTaskbarEdgeBottom, application.Point{X: 108, Y: 58}},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := computeTrayMenuOrigin(
				tc.workArea, trayMenuWidth, trayMenuHeight, trayMenuOffset, trayMenuCursorGap,
				tc.cursor, tc.hasCursor, tc.edge,
			)
			if got != tc.wantOrigin {
				t.Fatalf("computeTrayMenuOrigin() = %+v, want %+v", got, tc.wantOrigin)
			}
		})
	}
}

func TestTrayOverflowCompanionDecisions(t *testing.T) {
	overflowRect := application.Rect{X: 1620, Y: 1090, Width: 260, Height: 120}
	trayRect := application.Rect{X: 1500, Y: 820, Width: 290, Height: 260}

	t.Run("shouldUseTrayOverflowCompanion", func(t *testing.T) {
		cases := []struct {
			name         string
			visible      bool
			hwnd         uintptr
			cursor       application.Point
			hasCursor    bool
			fgIsOverflow bool
			want         bool
		}{
			{"cursor inside visible overflow", true, 0x1234, application.Point{X: 1660, Y: 1130}, true, true, true},
			{"cursor within padding margin", true, 0x1234, application.Point{X: 1605, Y: 1080}, true, false, true},
			{"foreground overflow without cursor", true, 0x1234, application.Point{}, false, true, true},
			{"hidden or cloaked overflow", false, 0x1234, application.Point{X: 1660, Y: 1130}, true, true, false},
			{"zero overflow handle", true, 0, application.Point{X: 1660, Y: 1130}, true, true, false},
			{"pinned taskbar click outside non-foreground overflow", true, 0x1234, application.Point{X: 2100, Y: 1410}, true, false, false},
		}
		for _, tc := range cases {
			if got := shouldUseTrayOverflowCompanion(tc.visible, tc.hwnd, overflowRect, tc.cursor, tc.hasCursor, tc.fgIsOverflow, trayOverflowHitPaddingPx); got != tc.want {
				t.Fatalf("%s: got %v, want %v", tc.name, got, tc.want)
			}
		}
	})

	t.Run("shouldDismissCompanionTrayMenu", func(t *testing.T) {
		cases := []struct {
			name            string
			overflowVisible bool
			fgHWND          uintptr
			fgOverflow      bool
			fgTray          bool
			want            bool
		}{
			{"overflow visible and foreground stays open", true, 0x100, true, false, false},
			{"overflow closed dismisses even if tray active", false, 0x200, false, true, true},
			{"unrelated foreground dismisses immediately", true, 0x999, false, false, true},
			{"transient own tray focus while overflow open stays open", true, 0x200, false, true, false},
			{"zero transient foreground while overflow open stays open", true, 0, false, false, false},
		}
		for _, tc := range cases {
			if got := shouldDismissCompanionTrayMenu(tc.overflowVisible, tc.fgHWND, tc.fgOverflow, tc.fgTray); got != tc.want {
				t.Fatalf("%s: got %v, want %v", tc.name, got, tc.want)
			}
		}
	})

	t.Run("shouldDeferCompanionDismiss", func(t *testing.T) {
		if !shouldDeferCompanionDismiss(true, application.Point{X: 1600, Y: 950}, true, trayRect) {
			t.Fatal("expected mid-click inside tray menu to defer dismissal")
		}
		if shouldDeferCompanionDismiss(true, application.Point{X: 900, Y: 500}, true, trayRect) {
			t.Fatal("expected click outside tray menu to dismiss immediately")
		}
		if shouldDeferCompanionDismiss(false, application.Point{X: 1600, Y: 950}, true, trayRect) {
			t.Fatal("expected mouse-up inside tray menu not to defer dismissal")
		}
	})
}
