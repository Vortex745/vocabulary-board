package config

import (
	"fmt"
	"os"
	"path/filepath"

	"vocabulary-board/desktop/internal/model"
)

const (
	AppDirName  = "vocabulary-board"
	DBFileName  = "prompts.db"
	DataDirEnv  = "VOCABULARY_BOARD_DATA_DIR"
)

type Config struct {
	DataDir string
	DBPath  string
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
		DataDir: baseDir,
		DBPath:  filepath.Join(baseDir, DBFileName),
	}, nil
}

func DefaultSettings(dataDir string) model.AppSettings {
	return model.AppSettings{
		Theme:        "system",
		GlobalHotkey: "Alt+Space",
		HideOnCopy:   false,
		DataDir:      dataDir,
	}
}
