package service

import (
	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
)

type HealthService struct {
	cfg     *config.Config
	session *crypto.VaultSession
}

func NewHealthService(cfg *config.Config, session *crypto.VaultSession) *HealthService {
	return &HealthService{
		cfg:     cfg,
		session: session,
	}
}

func (h *HealthService) Settings() model.AppSettings {
	return config.DefaultSettings(h.cfg.DataDir)
}

func (h *HealthService) VaultStatus() model.VaultStatus {
	return model.VaultStatus{
		Initialized: false,
		Unlocked:    h.session.IsUnlocked(),
	}
}
