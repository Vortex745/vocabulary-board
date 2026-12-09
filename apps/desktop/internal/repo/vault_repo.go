package repo

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"math"

	"vocabulary-board/desktop/internal/model"
)

type VaultRepo struct {
	store *Store
}

func NewVaultRepo(store *Store) *VaultRepo {
	return &VaultRepo{store: store}
}

func (r *VaultRepo) IsInitialized(ctx context.Context) (bool, error) {
	var exists int
	err := r.store.db.QueryRowContext(ctx, `SELECT 1 FROM vault_meta WHERE id = 1`).Scan(&exists)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return false, nil
		}
		return false, fmt.Errorf("check vault initialized: %w", err)
	}
	return true, nil
}

func (r *VaultRepo) GetMeta(ctx context.Context) (model.VaultMeta, error) {
	var meta model.VaultMeta
	var kdfTime, kdfMemory, kdfThreads int64
	err := r.store.db.QueryRowContext(ctx, `
		SELECT kdf_salt, kdf_time, kdf_memory, kdf_threads, wrapped_dek, wrapped_dek_nonce, updated_at
		FROM vault_meta
		WHERE id = 1
	`).Scan(
		&meta.KDFSalt,
		&kdfTime,
		&kdfMemory,
		&kdfThreads,
		&meta.WrappedDEK,
		&meta.WrappedDEKNonce,
		&meta.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return model.VaultMeta{}, model.ErrVaultNotInitialized
		}
		return model.VaultMeta{}, fmt.Errorf("get vault meta: %w", err)
	}
	if kdfTime <= 0 || kdfTime > math.MaxUint32 ||
		kdfMemory <= 0 || kdfMemory > math.MaxUint32 ||
		kdfThreads <= 0 || kdfThreads > math.MaxUint8 {
		return model.VaultMeta{}, fmt.Errorf("%w: invalid stored vault KDF parameters", model.ErrValidation)
	}
	meta.KDFTime = uint32(kdfTime)
	meta.KDFMemory = uint32(kdfMemory)
	meta.KDFThreads = uint8(kdfThreads)
	return meta, nil
}

func (r *VaultRepo) CreateMeta(ctx context.Context, meta model.VaultMeta) error {
	_, err := r.store.db.ExecContext(ctx, `
		INSERT INTO vault_meta (
			id, kdf_salt, kdf_time, kdf_memory, kdf_threads,
			wrapped_dek, wrapped_dek_nonce, updated_at
		) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
	`,
		meta.KDFSalt,
		meta.KDFTime,
		meta.KDFMemory,
		meta.KDFThreads,
		meta.WrappedDEK,
		meta.WrappedDEKNonce,
		meta.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("create vault meta: %w", err)
	}
	return nil
}

func (r *VaultRepo) UpdateWrappedDEK(ctx context.Context, meta model.VaultMeta) error {
	res, err := r.store.db.ExecContext(ctx, `
		UPDATE vault_meta
		SET kdf_salt = ?, kdf_time = ?, kdf_memory = ?, kdf_threads = ?,
		    wrapped_dek = ?, wrapped_dek_nonce = ?, updated_at = ?
		WHERE id = 1
	`,
		meta.KDFSalt,
		meta.KDFTime,
		meta.KDFMemory,
		meta.KDFThreads,
		meta.WrappedDEK,
		meta.WrappedDEKNonce,
		meta.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("update vault wrapped dek: %w", err)
	}
	affected, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("update vault wrapped dek rows affected: %w", err)
	}
	if affected == 0 {
		return model.ErrVaultNotInitialized
	}
	return nil
}

func (r *VaultRepo) ResetAndWipe(ctx context.Context) error {
	return r.store.InTx(ctx, func(tx *sql.Tx) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM prompts WHERE space = ?`, string(model.SpaceVault)); err != nil {
			return fmt.Errorf("wipe vault prompts: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM categories WHERE space = ?`, string(model.SpaceVault)); err != nil {
			return fmt.Errorf("wipe vault categories: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM tags WHERE space = ?`, string(model.SpaceVault)); err != nil {
			return fmt.Errorf("wipe vault tags: %w", err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM vault_meta`); err != nil {
			return fmt.Errorf("wipe vault meta: %w", err)
		}
		return nil
	})
}
