package service

import (
	"sync"

	"vocabulary-board/desktop/internal/model"
)

type WindowMode int

const (
	WindowModeNormal WindowMode = iota
	WindowModeBoardUnlocked
	WindowModeBoardPinned
)

const (
	NormalDefaultWidth  = 1180
	NormalDefaultHeight = 780
	NormalMinWidth      = 840
	NormalMinHeight     = 560
	BoardDefaultWidth   = 315
	BoardDefaultHeight  = 513
	BoardMinWidth       = 260
	BoardMinHeight      = 360
)

type WindowOps interface {
	Size() (int, int)
	IsMaximised() bool
	Maximise()
	UnMaximise()
	SetMinSize(width, height int)
	SetSize(width, height int)
	SetResizable(resizable bool)
	SetAlwaysOnTop(onTop bool)
	Hide()
}

type WindowController struct {
	mu             sync.Mutex
	mode           WindowMode
	savedWidth     int
	savedHeight    int
	savedMaximised bool
}

func NewWindowController() *WindowController {
	return &WindowController{
		mode:        WindowModeNormal,
		savedWidth:  NormalDefaultWidth,
		savedHeight: NormalDefaultHeight,
	}
}

func (c *WindowController) State() model.WindowState {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.stateLocked()
}

func (c *WindowController) EnterBoardMode(ops WindowOps) model.WindowState {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.mode != WindowModeNormal {
		return c.stateLocked()
	}

	wasMaximised := ops != nil && ops.IsMaximised()
	if wasMaximised {
		ops.UnMaximise()
	}

	w, h := NormalDefaultWidth, NormalDefaultHeight
	if ops != nil {
		w, h = ops.Size()
	}
	if w < NormalMinWidth || h < NormalMinHeight {
		w, h = NormalDefaultWidth, NormalDefaultHeight
	}

	c.savedWidth = w
	c.savedHeight = h
	c.savedMaximised = wasMaximised
	c.mode = WindowModeBoardUnlocked

	if ops != nil {
		ops.SetMinSize(BoardMinWidth, BoardMinHeight)
		ops.SetAlwaysOnTop(false)
		ops.SetResizable(true)
		ops.SetSize(BoardDefaultWidth, BoardDefaultHeight)
	}

	return c.stateLocked()
}

func (c *WindowController) SetBoardPinned(ops WindowOps, pinned bool) model.WindowState {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.mode == WindowModeNormal {
		return c.stateLocked()
	}

	if pinned {
		if c.mode == WindowModeBoardPinned {
			return c.stateLocked()
		}
		c.mode = WindowModeBoardPinned
		if ops != nil {
			ops.SetAlwaysOnTop(true)
			ops.SetResizable(false)
		}
		return c.stateLocked()
	}

	if c.mode == WindowModeBoardUnlocked {
		return c.stateLocked()
	}
	c.mode = WindowModeBoardUnlocked
	if ops != nil {
		ops.SetAlwaysOnTop(false)
		ops.SetResizable(true)
	}
	return c.stateLocked()
}

func (c *WindowController) ExitBoardMode(ops WindowOps) model.WindowState {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.mode == WindowModeNormal {
		return c.stateLocked()
	}

	savedW, savedH := c.savedWidth, c.savedHeight
	if savedW < NormalMinWidth || savedH < NormalMinHeight {
		savedW, savedH = NormalDefaultWidth, NormalDefaultHeight
	}
	restoreMaximised := c.savedMaximised

	c.savedMaximised = false
	c.mode = WindowModeNormal

	if ops != nil {
		ops.SetAlwaysOnTop(false)
		ops.SetResizable(true)
		ops.SetSize(savedW, savedH)
		ops.SetMinSize(NormalMinWidth, NormalMinHeight)
		if restoreMaximised {
			ops.Maximise()
		}
	}

	return c.stateLocked()
}

func (c *WindowController) HideAfterCopy(ops WindowOps) {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.mode == WindowModeBoardPinned {
		return
	}
	if ops != nil {
		ops.Hide()
	}
}

func (c *WindowController) stateLocked() model.WindowState {
	switch c.mode {
	case WindowModeBoardUnlocked:
		return model.WindowState{BoardMode: true, Pinned: false}
	case WindowModeBoardPinned:
		return model.WindowState{BoardMode: true, Pinned: true}
	default:
		return model.WindowState{BoardMode: false, Pinned: false}
	}
}
