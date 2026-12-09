package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"vocabulary-board/desktop/internal/model"
)

const (
	AppDirName     = "vocabulary-board"
	DBFileName     = "prompts.db"
	LogDirName     = "logs"
	DataDirEnv     = "VOCABULARY_BOARD_DATA_DIR"
	OTelEnabledEnv = "VOCABULARY_BOARD_OTEL_ENABLED"
)

type Config struct {
	DataDir     string
	DBPath      string
	LogDir      string
	OTelEnabled bool
}

func Resolve() (*Config, error) {
	baseDir := os.Getenv(DataDirEnv)
	if baseDir == "" {
		userConfigDir, err := os.UserConfigDir()
		if err != nil {
			return nil, fmt.Errorf("resolve user config dir: %w", err)
		}
		baseDir = filepath.Join(userConfigDir, AppDirName)
	}

	if err := os.MkdirAll(baseDir, 0o700); err != nil {
		return nil, fmt.Errorf("ensure data dir %s: %w", baseDir, err)
	}

	return &Config{
		DataDir:     baseDir,
		DBPath:      filepath.Join(baseDir, DBFileName),
		LogDir:      filepath.Join(baseDir, LogDirName),
		OTelEnabled: parseEnvBoolDefault(OTelEnabledEnv, true),
	}, nil
}

func parseEnvBoolDefault(key string, fallback bool) bool {
	raw, ok := os.LookupEnv(key)
	if !ok {
		return fallback
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "0", "false", "no", "off":
		return false
	case "1", "true", "yes", "on":
		return true
	default:
		return fallback
	}
}

func DefaultSettings(dataDir string) model.AppSettings {
	return model.AppSettings{
		Theme:        "system",
		GlobalHotkey: "Alt+Space",
		HideOnCopy:   false,
		DataDir:      dataDir,
	}
}
