package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
)

const (
	NonceSize = 12
	SaltSize  = 16
)

func GenerateRandomBytes(n int) ([]byte, error) {
	if n < 0 {
		return nil, errors.New("random byte length must be non-negative")
	}
	if n == 0 {
		return []byte{}, nil
	}
	buf := make([]byte, n)
	if _, err := rand.Read(buf); err != nil {
		return nil, fmt.Errorf("read random bytes: %w", err)
	}
	return buf, nil
}

func ZeroBytes(b []byte) {
	clear(b)
}

func Seal(key, plaintext []byte) (ciphertext, nonce []byte, err error) {
	if len(key) != DEKSize {
		return nil, nil, fmt.Errorf("invalid AES-256 key length: got %d, want %d", len(key), DEKSize)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, nil, fmt.Errorf("create aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, nil, fmt.Errorf("create aes-gcm: %w", err)
	}

	nonce, err = GenerateRandomBytes(NonceSize)
	if err != nil {
		return nil, nil, fmt.Errorf("generate nonce: %w", err)
	}
	ciphertext = gcm.Seal(nil, nonce, plaintext, nil)
	return ciphertext, nonce, nil
}

func Open(key, ciphertext, nonce []byte) ([]byte, error) {
	if len(key) != DEKSize {
		return nil, fmt.Errorf("invalid AES-256 key length: got %d, want %d", len(key), DEKSize)
	}
	if len(nonce) != NonceSize {
		return nil, fmt.Errorf("invalid AES-GCM nonce length: got %d, want %d", len(nonce), NonceSize)
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, fmt.Errorf("create aes cipher: %w", err)
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, fmt.Errorf("create aes-gcm: %w", err)
	}
	plaintext, err := gcm.Open(nil, nonce, ciphertext, nil)
	if err != nil {
		return nil, fmt.Errorf("decrypt aes-gcm: %w", err)
	}
	return plaintext, nil
}

func SealJSON(key []byte, v any) ([]byte, []byte, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal json payload: %w", err)
	}
	defer ZeroBytes(raw)
	return Seal(key, raw)
}

func OpenJSON(key, ciphertext, nonce []byte, dst any) error {
	raw, err := Open(key, ciphertext, nonce)
	if err != nil {
		return err
	}
	defer ZeroBytes(raw)
	if err := json.Unmarshal(raw, dst); err != nil {
		return fmt.Errorf("unmarshal json payload: %w", err)
	}
	return nil
}

func SealStringBase64(key []byte, s string) (string, []byte, error) {
	plain := []byte(s)
	defer ZeroBytes(plain)
	ct, nonce, err := Seal(key, plain)
	if err != nil {
		return "", nil, err
	}
	return base64.StdEncoding.EncodeToString(ct), nonce, nil
}

func OpenStringBase64(key []byte, b64 string, nonce []byte) (string, error) {
	ct, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return "", fmt.Errorf("decode base64 ciphertext: %w", err)
	}
	plain, err := Open(key, ct, nonce)
	if err != nil {
		return "", err
	}
	defer ZeroBytes(plain)
	return string(plain), nil
}
