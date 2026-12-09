package service

import (
	"context"
	"fmt"
	"strings"
	"sync"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

const minVaultPasswordLength = 4

type VaultService struct {
	mu      sync.Mutex
	vault   *repo.VaultRepo
	session *crypto.VaultSession
	host    DesktopHost
}

func NewVaultService(vault *repo.VaultRepo, session *crypto.VaultSession, host DesktopHost) *VaultService {
	return &VaultService{
		vault:   vault,
		session: session,
		host:    normalizeHost(host),
	}
}

func (s *VaultService) Status(ctx context.Context) (status model.VaultStatus, err error) {
	ctx, end := startServiceSpan(ctx, "VaultService.Status")
	defer func() {
		end(err, attribute.Bool("vault.initialized", status.Initialized), attribute.Bool("vault.unlocked", status.Unlocked))
	}()

	if s.vault == nil {
		return model.VaultStatus{}, fmt.Errorf("%w: vault repository is not configured", model.ErrValidation)
	}
	initialized, err := s.vault.IsInitialized(ctx)
	if err != nil {
		return model.VaultStatus{}, err
	}
	unlocked := initialized && s.session != nil && s.session.IsUnlocked()
	return model.VaultStatus{
		Initialized: initialized,
		Unlocked:    unlocked,
	}, nil
}

func (s *VaultService) Setup(ctx context.Context, password string) (res model.VaultAuthResult, err error) {
	ctx, end := startServiceSpan(ctx, "VaultService.Setup")
	defer func() { end(err) }()

	if len(strings.TrimSpace(password)) < minVaultPasswordLength {
		return model.VaultAuthResult{}, fmt.Errorf(
			"%w: vault password must be at least %d characters",
			model.ErrValidation,
			minVaultPasswordLength,
		)
	}
	if s.vault == nil || s.session == nil {
		return model.VaultAuthResult{}, crypto.ErrVaultLocked
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	initialized, err := s.vault.IsInitialized(ctx)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	if initialized {
		return model.VaultAuthResult{}, model.ErrVaultAlreadyInitialized
	}

	salt, err := crypto.GenerateRandomBytes(crypto.SaltSize)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	kek := crypto.DeriveKEK(password, salt)
	defer crypto.ZeroBytes(kek)

	dek, err := crypto.GenerateRandomBytes(crypto.DEKSize)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	defer crypto.ZeroBytes(dek)

	wrappedDEK, nonce, err := crypto.Seal(kek, dek)
	if err != nil {
		return model.VaultAuthResult{}, err
	}

	meta := model.VaultMeta{
		KDFSalt:         salt,
		KDFTime:         crypto.Argon2Time,
		KDFMemory:       crypto.Argon2MemoryKB,
		KDFThreads:      crypto.Argon2Threads,
		WrappedDEK:      wrappedDEK,
		WrappedDEKNonce: nonce,
		UpdatedAt:       repo.NowRFC3339(),
	}
	if err := s.vault.CreateMeta(ctx, meta); err != nil {
		return model.VaultAuthResult{}, err
	}

	token, err := s.session.IssueSessionToken(dek)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	return model.VaultAuthResult{Token: token}, nil
}

func (s *VaultService) Unlock(ctx context.Context, password string) (res model.VaultAuthResult, err error) {
	ctx, end := startServiceSpan(ctx, "VaultService.Unlock")
	defer func() { end(err) }()

	if s.vault == nil || s.session == nil {
		return model.VaultAuthResult{}, crypto.ErrVaultLocked
	}

	meta, err := s.vault.GetMeta(ctx)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	if meta.KDFTime == 0 || meta.KDFMemory == 0 || meta.KDFThreads == 0 || len(meta.KDFSalt) == 0 {
		return model.VaultAuthResult{}, fmt.Errorf("%w: corrupted vault KDF metadata", model.ErrValidation)
	}

	kek := crypto.DeriveKEKWithParams(password, meta.KDFSalt, meta.KDFTime, meta.KDFMemory, meta.KDFThreads)
	defer crypto.ZeroBytes(kek)

	dek, err := crypto.Open(kek, meta.WrappedDEK, meta.WrappedDEKNonce)
	if err != nil {
		return model.VaultAuthResult{}, model.ErrInvalidPassword
	}
	defer crypto.ZeroBytes(dek)

	token, err := s.session.IssueSessionToken(dek)
	if err != nil {
		return model.VaultAuthResult{}, err
	}
	return model.VaultAuthResult{Token: token}, nil
}

func (s *VaultService) Lock(ctx context.Context) (err error) {
	_, end := startServiceSpan(ctx, "VaultService.Lock")
	defer func() { end(err) }()

	if s.session != nil {
		s.session.Lock()
	}
	s.host.NotifyVaultLocked()
	return nil
}

func (s *VaultService) ChangePassword(ctx context.Context, oldPassword, newPassword, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "VaultService.ChangePassword")
	defer func() { end(err) }()

	if err := requireSessionToken(s.session, vaultToken); err != nil {
		return err
	}
	if len(strings.TrimSpace(newPassword)) < minVaultPasswordLength {
		return fmt.Errorf(
			"%w: new vault password must be at least %d characters",
			model.ErrValidation,
			minVaultPasswordLength,
		)
	}
	if s.vault == nil {
		return fmt.Errorf("%w: vault repository is not configured", model.ErrValidation)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	meta, err := s.vault.GetMeta(ctx)
	if err != nil {
		return err
	}
	if meta.KDFTime == 0 || meta.KDFMemory == 0 || meta.KDFThreads == 0 || len(meta.KDFSalt) == 0 {
		return fmt.Errorf("%w: corrupted vault KDF metadata", model.ErrValidation)
	}

	oldKEK := crypto.DeriveKEKWithParams(oldPassword, meta.KDFSalt, meta.KDFTime, meta.KDFMemory, meta.KDFThreads)
	defer crypto.ZeroBytes(oldKEK)

	dek, err := crypto.Open(oldKEK, meta.WrappedDEK, meta.WrappedDEKNonce)
	if err != nil {
		return model.ErrInvalidPassword
	}
	defer crypto.ZeroBytes(dek)

	newSalt, err := crypto.GenerateRandomBytes(crypto.SaltSize)
	if err != nil {
		return err
	}
	newKEK := crypto.DeriveKEK(newPassword, newSalt)
	defer crypto.ZeroBytes(newKEK)

	wrappedDEK, nonce, err := crypto.Seal(newKEK, dek)
	if err != nil {
		return err
	}

	return s.vault.UpdateWrappedDEK(ctx, model.VaultMeta{
		KDFSalt:         newSalt,
		KDFTime:         crypto.Argon2Time,
		KDFMemory:       crypto.Argon2MemoryKB,
		KDFThreads:      crypto.Argon2Threads,
		WrappedDEK:      wrappedDEK,
		WrappedDEKNonce: nonce,
		UpdatedAt:       repo.NowRFC3339(),
	})
}

func (s *VaultService) ResetAndWipe(ctx context.Context, confirmPhrase string) (err error) {
	ctx, end := startServiceSpan(ctx, "VaultService.ResetAndWipe")
	defer func() { end(err) }()

	if confirmPhrase != "RESET" {
		return model.ErrInvalidConfirmPhrase
	}
	if s.vault == nil {
		return fmt.Errorf("%w: vault repository is not configured", model.ErrValidation)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.vault.ResetAndWipe(ctx); err != nil {
		return err
	}
	if s.session != nil {
		s.session.Lock()
	}
	s.host.NotifyVaultLocked()
	return nil
}

func requireSessionToken(session *crypto.VaultSession, vaultToken string) error {
	if session == nil {
		return crypto.ErrVaultLocked
	}
	return session.VerifyToken(vaultToken)
}

func requireSessionWithDEK(session *crypto.VaultSession, vaultToken string, fn func(dek []byte) error) error {
	if session == nil {
		return crypto.ErrVaultLocked
	}
	return session.WithDEK(vaultToken, fn)
}
