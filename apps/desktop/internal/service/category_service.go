package service

import (
	"context"
	"fmt"
	"strings"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

type CategoryService struct {
	categories *repo.CategoryRepo
	session    *crypto.VaultSession
}

func NewCategoryService(categories *repo.CategoryRepo, session *crypto.VaultSession) *CategoryService {
	return &CategoryService{
		categories: categories,
		session:    session,
	}
}

func (s *CategoryService) List(ctx context.Context, space model.SpaceKind, vaultToken string) (result []model.Category, err error) {
	ctx, end := startServiceSpan(ctx, "CategoryService.List", attribute.String("space", string(space)))
	defer func() {
		end(err, attribute.Int("result.count", len(result)))
	}()

	if err := validateSpaceKind(space); err != nil {
		return nil, err
	}

	if space == model.SpacePublic {
		rows, err := s.categories.ListBySpace(ctx, space)
		if err != nil {
			return nil, err
		}
		out := make([]model.Category, 0, len(rows))
		for _, row := range rows {
			out = append(out, row.Category)
		}
		return out, nil
	}

	var out []model.Category
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		rows, err := s.categories.ListBySpace(ctx, space)
		if err != nil {
			return err
		}
		out = make([]model.Category, 0, len(rows))
		for _, row := range rows {
			name, decErr := crypto.OpenStringBase64(dek, row.Name, row.NameNonce)
			if decErr != nil {
				return fmt.Errorf("decrypt vault category %q: %w", row.ID, decErr)
			}
			row.Name = name
			out = append(out, row.Category)
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *CategoryService) Create(ctx context.Context, space model.SpaceKind, name string, vaultToken string) (created model.Category, err error) {
	ctx, end := startServiceSpan(ctx, "CategoryService.Create", attribute.String("space", string(space)))
	defer func() { end(err) }()

	if err := validateSpaceKind(space); err != nil {
		return model.Category{}, err
	}

	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return model.Category{}, fmt.Errorf("%w: category name is required", model.ErrValidation)
	}

	if space == model.SpacePublic {
		return s.createCategoryRow(ctx, space, trimmed, trimmed, nil)
	}

	var catOut model.Category
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		cipherName, nonce, err := crypto.SealStringBase64(dek, trimmed)
		if err != nil {
			return err
		}
		cat, err := s.createCategoryRow(ctx, space, trimmed, cipherName, nonce)
		if err != nil {
			return err
		}
		catOut = cat
		return nil
	}); err != nil {
		return model.Category{}, err
	}
	return catOut, nil
}

func (s *CategoryService) createCategoryRow(
	ctx context.Context,
	space model.SpaceKind,
	plainName string,
	storedName string,
	nonce []byte,
) (model.Category, error) {
	id, err := repo.NewID()
	if err != nil {
		return model.Category{}, err
	}
	sortOrder, err := s.categories.NextSortOrder(ctx, space)
	if err != nil {
		return model.Category{}, err
	}

	now := repo.NowRFC3339()
	row := repo.CategoryRow{
		Category: model.Category{
			ID:        id,
			Space:     space,
			Name:      storedName,
			SortOrder: sortOrder,
			CreatedAt: now,
			UpdatedAt: now,
		},
		NameNonce: nonce,
	}
	if err := s.categories.Create(ctx, row); err != nil {
		return model.Category{}, err
	}

	row.Name = plainName
	return row.Category, nil
}

func (s *CategoryService) Rename(ctx context.Context, id string, newName string, vaultToken string) (renamed model.Category, err error) {
	ctx, end := startServiceSpan(ctx, "CategoryService.Rename")
	defer func() {
		if renamed.Space != "" {
			end(err, attribute.String("space", string(renamed.Space)))
		} else {
			end(err)
		}
	}()

	if strings.TrimSpace(id) == "" {
		return model.Category{}, fmt.Errorf("%w: category id is required", model.ErrValidation)
	}
	trimmed := strings.TrimSpace(newName)
	if trimmed == "" {
		return model.Category{}, fmt.Errorf("%w: category name is required", model.ErrValidation)
	}

	existing, err := s.categories.GetByID(ctx, id)
	if err != nil {
		return model.Category{}, err
	}

	if existing.Space == model.SpacePublic {
		now := repo.NowRFC3339()
		if err := s.categories.Rename(ctx, id, trimmed, nil, now); err != nil {
			return model.Category{}, err
		}
		existing.Name = trimmed
		existing.UpdatedAt = now
		return existing.Category, nil
	}

	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		cipherName, nonce, sealErr := crypto.SealStringBase64(dek, trimmed)
		if sealErr != nil {
			return sealErr
		}
		now := repo.NowRFC3339()
		if renameErr := s.categories.Rename(ctx, id, cipherName, nonce, now); renameErr != nil {
			return renameErr
		}
		existing.Name = trimmed
		existing.UpdatedAt = now
		return nil
	}); err != nil {
		return model.Category{}, err
	}
	return existing.Category, nil
}

func (s *CategoryService) Reorder(ctx context.Context, space model.SpaceKind, orderedIDs []string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(
		ctx,
		"CategoryService.Reorder",
		attribute.String("space", string(space)),
		attribute.Int("item.count", len(orderedIDs)),
	)
	defer func() { end(err) }()

	if err := validateSpaceKind(space); err != nil {
		return err
	}
	if space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}

	existing, err := s.categories.ListBySpace(ctx, space)
	if err != nil {
		return err
	}
	inSpace := make(map[string]struct{}, len(existing))
	for _, cat := range existing {
		inSpace[cat.ID] = struct{}{}
	}

	seen := make(map[string]struct{}, len(orderedIDs))
	for _, id := range orderedIDs {
		if strings.TrimSpace(id) == "" {
			return fmt.Errorf("%w: category id cannot be empty", model.ErrValidation)
		}
		if _, dup := seen[id]; dup {
			return fmt.Errorf("%w: duplicate category id %q", model.ErrValidation, id)
		}
		if _, ok := inSpace[id]; !ok {
			return fmt.Errorf("%w: category %q does not belong to space %q", model.ErrValidation, id, space)
		}
		seen[id] = struct{}{}
	}

	if len(orderedIDs) == 0 {
		return nil
	}
	return s.categories.Reorder(ctx, space, orderedIDs, repo.NowRFC3339())
}

func (s *CategoryService) Delete(ctx context.Context, id string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "CategoryService.Delete")
	var space model.SpaceKind
	defer func() {
		if space != "" {
			end(err, attribute.String("space", string(space)))
		} else {
			end(err)
		}
	}()

	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: category id is required", model.ErrValidation)
	}

	existing, err := s.categories.GetByID(ctx, id)
	if err != nil {
		return err
	}
	space = existing.Space
	if existing.Space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}

	return s.categories.Delete(ctx, id)
}

func validateSpaceKind(space model.SpaceKind) error {
	switch space {
	case model.SpacePublic, model.SpaceVault:
		return nil
	default:
		return fmt.Errorf("%w: invalid space %q", model.ErrValidation, space)
	}
}
