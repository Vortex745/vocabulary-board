package crypto

import (
	"crypto/rand"
	"encoding/hex"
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
	mu            sync.RWMutex
	jwtSecret     []byte
	dek           []byte
	activeTokenID string
}

func NewVaultSession() (*VaultSession, error) {
	secret := make([]byte, JWTSecretSize)
	if _, err := rand.Read(secret); err != nil {
		return nil, fmt.Errorf("generate process jwt secret: %w", err)
	}
	return &VaultSession{jwtSecret: secret}, nil
}

func DeriveKEK(password string, salt []byte) []byte {
	return DeriveKEKWithParams(password, salt, Argon2Time, Argon2MemoryKB, Argon2Threads)
}

func DeriveKEKWithParams(password string, salt []byte, timeCost uint32, memoryKB uint32, threads uint8) []byte {
	pw := []byte(password)
	defer ZeroBytes(pw)
	return argon2.IDKey(pw, salt, timeCost, memoryKB, threads, DEKSize)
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

	tokenIDBytes, err := GenerateRandomBytes(16)
	if err != nil {
		return "", fmt.Errorf("generate vault token id: %w", err)
	}
	tokenID := hex.EncodeToString(tokenIDBytes)

	s.mu.Lock()
	s.clearDEKLocked()
	s.dek = append([]byte(nil), dek...)
	s.activeTokenID = tokenID
	secret := s.jwtSecret
	s.mu.Unlock()

	claims := jwt.RegisteredClaims{
		Subject:  "vault",
		ID:       tokenID,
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
	activeTokenID := s.activeTokenID
	s.mu.RUnlock()

	if !unlocked {
		return ErrVaultLocked
	}
	return verifySessionJWT(secret, activeTokenID, tokenString)
}

// WithDEK authorizes tokenString, copies the active DEK into a temporary buffer,
// releases the session lock, runs fn with that copy, and zeros the copy afterward.
func (s *VaultSession) WithDEK(tokenString string, fn func(dek []byte) error) error {
	s.mu.RLock()
	if len(s.dek) != DEKSize {
		s.mu.RUnlock()
		return ErrVaultLocked
	}
	secret := s.jwtSecret
	activeTokenID := s.activeTokenID
	if err := verifySessionJWT(secret, activeTokenID, tokenString); err != nil {
		s.mu.RUnlock()
		return err
	}
	dekCopy := make([]byte, DEKSize)
	copy(dekCopy, s.dek)
	s.mu.RUnlock()

	defer ZeroBytes(dekCopy)
	if fn == nil {
		return nil
	}
	return fn(dekCopy)
}

func (s *VaultSession) Lock() {
	s.mu.Lock()
	s.clearDEKLocked()
	s.mu.Unlock()
}

func (s *VaultSession) clearDEKLocked() {
	ZeroBytes(s.dek)
	s.dek = nil
	s.activeTokenID = ""
}

func verifySessionJWT(secret []byte, activeTokenID string, tokenString string) error {
	var claims jwt.RegisteredClaims
	parsed, err := jwt.ParseWithClaims(
		tokenString,
		&claims,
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
	if claims.Subject != "vault" || activeTokenID == "" || claims.ID != activeTokenID {
		return ErrInvalidToken
	}
	return nil
}
