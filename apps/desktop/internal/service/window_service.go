package service

import (
	"context"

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

func (s *WindowService) GetState(_ context.Context) model.WindowState {
	return s.host.WindowState()
}

func (s *WindowService) EnterBoardMode(_ context.Context) model.WindowState {
	return s.host.EnterBoardMode()
}

func (s *WindowService) ExitBoardMode(_ context.Context) model.WindowState {
	return s.host.ExitBoardMode()
}

func (s *WindowService) SetBoardPinned(_ context.Context, pinned bool) model.WindowState {
	return s.host.SetBoardPinned(pinned)
}
