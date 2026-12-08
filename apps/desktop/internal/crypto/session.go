package crypto

import (
	"crypto/rand"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/crypto/argon2"
)

const (
	DEKSize        = 32
	JWTSecretSize  = 32
	Argon2Time     = 3
	Argon2MemoryKB = 64 * 1024
	Argon2Threads  = 4
)

var (
	ErrVaultLocked  = errors.New("vault is locked")
	ErrInvalidToken = errors.New("invalid vault session token")
)

type VaultSession struct {
	mu        sync.RWMutex
	jwtSecret []byte
	dek       []byte
}

func NewVaultSession() (*VaultSession, error) {
	secret := make([]byte, JWTSecretSize)
	if _, err := rand.Read(secret); err != nil {
		return nil, fmt.Errorf("generate process jwt secret: %w", err)
	}
	return &VaultSession{jwtSecret: secret}, nil
}

func DeriveKEK(password string, salt []byte) []byte {
	return argon2.IDKey([]byte(password), salt, Argon2Time, Argon2MemoryKB, Argon2Threads, DEKSize)
}

func (s *VaultSession) IsUnlocked() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.dek) == DEKSize
}

func (s *VaultSession) IssueSessionToken(dek []byte) (string, error) {
	if len(dek) != DEKSize {
		return "", errors.New("invalid DEK length")
	}

	s.mu.Lock()
	s.clearDEKLocked()
	s.dek = append([]byte(nil), dek...)
	secret := s.jwtSecret
	s.mu.Unlock()

	claims := jwt.RegisteredClaims{
		Subject:  "vault",
		IssuedAt: jwt.NewNumericDate(time.Now()),
	}
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	signed, err := token.SignedString(secret)
	if err != nil {
		s.Lock()
		return "", fmt.Errorf("sign vault jwt: %w", err)
	}
	return signed, nil
}

func (s *VaultSession) VerifyToken(tokenString string) error {
	s.mu.RLock()
	unlocked := len(s.dek) == DEKSize
	secret := s.jwtSecret
	s.mu.RUnlock()

	if !unlocked {
		return ErrVaultLocked
	}

	parsed, err := jwt.ParseWithClaims(
		tokenString,
		&jwt.RegisteredClaims{},
		func(t *jwt.Token) (any, error) {
			if t.Method != jwt.SigningMethodHS256 {
				return nil, ErrInvalidToken
			}
			return secret, nil
		},
	)
	if err != nil || !parsed.Valid {
		return ErrInvalidToken
	}
	return nil
}

func (s *VaultSession) Lock() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.clearDEKLocked()
}

func (s *VaultSession) clearDEKLocked() {
	for i := range s.dek {
		s.dek[i] = 0
	}
	s.dek = nil
}
