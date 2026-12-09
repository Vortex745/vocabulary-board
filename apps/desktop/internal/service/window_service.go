package service

import (
	"context"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/model"
)

type WindowService struct {
	host DesktopHost
}

func NewWindowService(host DesktopHost) *WindowService {
	return &WindowService{
		host: normalizeHost(host),
	}
}

func (s *WindowService) GetState(ctx context.Context) (state model.WindowState) {
	_, end := startServiceSpan(ctx, "WindowService.GetState")
	defer func() {
		end(nil, attribute.Bool("window.board_mode", state.BoardMode), attribute.Bool("window.pinned", state.Pinned))
	}()
	return s.host.WindowState()
}

func (s *WindowService) EnterBoardMode(ctx context.Context) (state model.WindowState) {
	_, end := startServiceSpan(ctx, "WindowService.EnterBoardMode")
	defer func() {
		end(nil, attribute.Bool("window.board_mode", state.BoardMode), attribute.Bool("window.pinned", state.Pinned))
	}()
	return s.host.EnterBoardMode()
}

func (s *WindowService) ExitBoardMode(ctx context.Context) (state model.WindowState) {
	_, end := startServiceSpan(ctx, "WindowService.ExitBoardMode")
	defer func() {
		end(nil, attribute.Bool("window.board_mode", state.BoardMode), attribute.Bool("window.pinned", state.Pinned))
	}()
	return s.host.ExitBoardMode()
}

func (s *WindowService) SetBoardPinned(ctx context.Context, pinned bool) (state model.WindowState) {
	_, end := startServiceSpan(ctx, "WindowService.SetBoardPinned", attribute.Bool("window.target_pinned", pinned))
	defer func() {
		end(nil, attribute.Bool("window.board_mode", state.BoardMode), attribute.Bool("window.pinned", state.Pinned))
	}()
	return s.host.SetBoardPinned(pinned)
}

func (s *WindowService) ShowMainWindow(ctx context.Context) {
	_, end := startServiceSpan(ctx, "WindowService.ShowMainWindow")
	defer func() { end(nil) }()
	s.host.HideTrayMenu()
	s.host.ShowWindow()
}

func (s *WindowService) ToggleBoardModeFromTray(ctx context.Context) {
	_, end := startServiceSpan(ctx, "WindowService.ToggleBoardModeFromTray")
	defer func() { end(nil) }()
	s.host.HideTrayMenu()
	s.host.EmitToggleBoardMode()
}

func (s *WindowService) HideTrayMenu(ctx context.Context) {
	_, end := startServiceSpan(ctx, "WindowService.HideTrayMenu")
	defer func() { end(nil) }()
	s.host.HideTrayMenu()
}

func (s *WindowService) QuitApp(ctx context.Context) {
	_, end := startServiceSpan(ctx, "WindowService.QuitApp")
	defer func() { end(nil) }()
	s.host.HideTrayMenu()
	s.host.QuitApp()
}

func (s *WindowService) SyncTheme(ctx context.Context, isDark bool) {
	_, end := startServiceSpan(ctx, "WindowService.SyncTheme", attribute.Bool("theme.dark", isDark))
	defer func() { end(nil) }()
	s.host.SyncTheme(isDark)
}
