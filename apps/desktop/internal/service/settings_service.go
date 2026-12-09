package service

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"sync"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

const (
	settingKeyTheme        = "theme"
	settingKeyGlobalHotkey = "globalHotkey"
	settingKeyHideOnCopy   = "hideOnCopy"
)

type SettingsService struct {
	cfg         *config.Config
	settings    *repo.SettingsRepo
	host        DesktopHost
	mu          sync.RWMutex
	hotkeyError string
}

func NewSettingsService(cfg *config.Config, settings *repo.SettingsRepo, host DesktopHost) *SettingsService {
	return &SettingsService{
		cfg:      cfg,
		settings: settings,
		host:     normalizeHost(host),
	}
}

func (s *SettingsService) SetStartupHotkeyError(msg string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.hotkeyError = strings.TrimSpace(msg)
}

func (s *SettingsService) Get(ctx context.Context) (out model.AppSettings, err error) {
	ctx, end := startServiceSpan(ctx, "SettingsService.Get")
	defer func() {
		end(err, attribute.String("settings.theme", out.Theme), attribute.Bool("settings.hide_on_copy", out.HideOnCopy))
	}()

	dataDir := ""
	if s.cfg != nil {
		dataDir = s.cfg.DataDir
	}
	out = config.DefaultSettings(dataDir)

	raw, err := s.settings.GetAll(ctx)
	if err != nil {
		return model.AppSettings{}, err
	}

	if v, ok := raw[settingKeyTheme]; ok && isValidThemeMode(model.ThemeMode(v)) {
		out.Theme = v
	}
	if v, ok := raw[settingKeyGlobalHotkey]; ok && strings.TrimSpace(v) != "" {
		out.GlobalHotkey = v
	}
	if v, ok := raw[settingKeyHideOnCopy]; ok {
		if parsed, parseErr := strconv.ParseBool(v); parseErr == nil {
			out.HideOnCopy = parsed
		}
	}
	s.mu.RLock()
	out.HotkeyError = s.hotkeyError
	s.mu.RUnlock()
	return out, nil
}

func (s *SettingsService) Update(ctx context.Context, patch model.AppSettingsPatch) (next model.AppSettings, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"SettingsService.Update",
		attribute.Bool("patch.theme", patch.Theme != nil),
		attribute.Bool("patch.hotkey", patch.GlobalHotkey != nil),
		attribute.Bool("patch.hide_on_copy", patch.HideOnCopy != nil),
	)
	defer func() {
		end(err, attribute.String("settings.theme", next.Theme), attribute.Bool("settings.hide_on_copy", next.HideOnCopy))
	}()

	current, err := s.Get(ctx)
	if err != nil {
		return model.AppSettings{}, err
	}

	next = current
	updates := map[string]string{}

	if patch.Theme != nil {
		theme := model.ThemeMode(strings.TrimSpace(string(*patch.Theme)))
		if !isValidThemeMode(theme) {
			return model.AppSettings{}, fmt.Errorf("%w: invalid theme %q", model.ErrValidation, *patch.Theme)
		}
		next.Theme = string(theme)
		updates[settingKeyTheme] = next.Theme
	}

	if patch.GlobalHotkey != nil {
		hotkey := strings.TrimSpace(*patch.GlobalHotkey)
		if hotkey == "" {
			return model.AppSettings{}, fmt.Errorf("%w: globalHotkey cannot be empty", model.ErrValidation)
		}
		next.GlobalHotkey = hotkey
		updates[settingKeyGlobalHotkey] = next.GlobalHotkey
	}

	if patch.HideOnCopy != nil {
		next.HideOnCopy = *patch.HideOnCopy
		updates[settingKeyHideOnCopy] = strconv.FormatBool(next.HideOnCopy)
	}

	hotkeyChanged := patch.GlobalHotkey != nil && (next.GlobalHotkey != current.GlobalHotkey || current.HotkeyError != "")
	if hotkeyChanged {
		if err := s.host.UpdateHotkey(current.GlobalHotkey, next.GlobalHotkey); err != nil {
			return model.AppSettings{}, fmt.Errorf("update global hotkey: %w", err)
		}
		s.SetStartupHotkeyError("")
		next.HotkeyError = ""
	} else {
		s.mu.RLock()
		next.HotkeyError = s.hotkeyError
		s.mu.RUnlock()
	}

	if err := s.settings.UpsertMany(ctx, updates, repo.NowRFC3339()); err != nil {
		if hotkeyChanged {
			_ = s.host.UpdateHotkey(next.GlobalHotkey, current.GlobalHotkey)
		}
		return model.AppSettings{}, err
	}

	return next, nil
}

func (s *SettingsService) OpenDataDir(ctx context.Context) (err error) {
	_, end := startServiceSpan(ctx, "SettingsService.OpenDataDir")
	defer func() { end(err) }()

	if s.cfg == nil || strings.TrimSpace(s.cfg.DataDir) == "" {
		return fmt.Errorf("%w: dataDir is not configured", model.ErrValidation)
	}
	return s.host.OpenDir(s.cfg.DataDir)
}

func isValidThemeMode(mode model.ThemeMode) bool {
	switch mode {
	case model.ThemeLight, model.ThemeDark, model.ThemeSystem:
		return true
	default:
		return false
	}
}
