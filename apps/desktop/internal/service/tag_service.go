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

type TagService struct {
	tags    *repo.TagRepo
	prompts *repo.PromptRepo
	session *crypto.VaultSession
}

func NewTagService(tags *repo.TagRepo, prompts *repo.PromptRepo, session *crypto.VaultSession) *TagService {
	return &TagService{
		tags:    tags,
		prompts: prompts,
		session: session,
	}
}

func (s *TagService) List(ctx context.Context, space model.SpaceKind, vaultToken string) (result []model.Tag, err error) {
	ctx, end := startServiceSpan(ctx, "TagService.List", attribute.String("space", string(space)))
	defer func() {
		end(err, attribute.Int("result.count", len(result)))
	}()

	if err := validateSpaceKind(space); err != nil {
		return nil, err
	}

	if space == model.SpacePublic {
		rows, err := s.tags.ListBySpace(ctx, space)
		if err != nil {
			return nil, err
		}
		out := make([]model.Tag, 0, len(rows))
		for _, row := range rows {
			out = append(out, row.Tag)
		}
		return out, nil
	}

	out := make([]model.Tag, 0)
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		rows, err := s.tags.ListBySpace(ctx, space)
		if err != nil {
			return err
		}
		out = make([]model.Tag, 0, len(rows))
		for _, row := range rows {
			name, decErr := crypto.OpenStringBase64(dek, row.Name, row.NameNonce)
			if decErr != nil {
				return fmt.Errorf("decrypt vault tag %q: %w", row.ID, decErr)
			}
			row.Name = name
			out = append(out, row.Tag)
		}
		return nil
	}); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *TagService) Create(ctx context.Context, space model.SpaceKind, name string, vaultToken string) (createdTag model.Tag, err error) {
	ctx, end := startServiceSpan(ctx, "TagService.Create", attribute.String("space", string(space)))
	defer func() { end(err) }()

	if err := validateSpaceKind(space); err != nil {
		return model.Tag{}, err
	}

	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return model.Tag{}, fmt.Errorf("%w: tag name is required", model.ErrValidation)
	}

	if space == model.SpacePublic {
		rows, err := s.tags.ListBySpace(ctx, space)
		if err != nil {
			return model.Tag{}, err
		}
		for _, row := range rows {
			if strings.EqualFold(row.Name, trimmed) {
				return row.Tag, nil
			}
		}
		return s.createTagRow(ctx, space, trimmed, trimmed, nil)
	}

	var created model.Tag
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		rows, err := s.tags.ListBySpace(ctx, space)
		if err != nil {
			return err
		}
		for _, row := range rows {
			plainName, decErr := crypto.OpenStringBase64(dek, row.Name, row.NameNonce)
			if decErr != nil {
				return fmt.Errorf("decrypt vault tag %q: %w", row.ID, decErr)
			}
			if strings.EqualFold(plainName, trimmed) {
				row.Name = plainName
				created = row.Tag
				return nil
			}
		}

		cipherName, nonce, err := crypto.SealStringBase64(dek, trimmed)
		if err != nil {
			return err
		}
		tag, err := s.createTagRow(ctx, space, trimmed, cipherName, nonce)
		if err != nil {
			return err
		}
		created = tag
		return nil
	}); err != nil {
		return model.Tag{}, err
	}
	return created, nil
}

func (s *TagService) createTagRow(
	ctx context.Context,
	space model.SpaceKind,
	plainName string,
	storedName string,
	nonce []byte,
) (model.Tag, error) {
	id, err := repo.NewID()
	if err != nil {
		return model.Tag{}, err
	}

	now := repo.NowRFC3339()
	row := repo.TagRow{
		Tag: model.Tag{
			ID:        id,
			Space:     space,
			Name:      storedName,
			CreatedAt: now,
			UpdatedAt: now,
		},
		NameNonce: nonce,
	}
	if err := s.tags.Create(ctx, row); err != nil {
		return model.Tag{}, err
	}

	row.Name = plainName
	return row.Tag, nil
}

func (s *TagService) Rename(ctx context.Context, id string, newName string, vaultToken string) (renamedTag model.Tag, err error) {
	ctx, end := startServiceSpan(ctx, "TagService.Rename")
	defer func() {
		if renamedTag.Space != "" {
			end(err, attribute.String("space", string(renamedTag.Space)))
		} else {
			end(err)
		}
	}()

	if strings.TrimSpace(id) == "" {
		return model.Tag{}, fmt.Errorf("%w: tag id is required", model.ErrValidation)
	}
	trimmed := strings.TrimSpace(newName)
	if trimmed == "" {
		return model.Tag{}, fmt.Errorf("%w: tag name is required", model.ErrValidation)
	}

	existing, err := s.tags.GetByID(ctx, id)
	if err != nil {
		return model.Tag{}, err
	}

	if existing.Space == model.SpacePublic {
		rows, err := s.tags.ListBySpace(ctx, model.SpacePublic)
		if err != nil {
			return model.Tag{}, err
		}
		for _, other := range rows {
			if other.ID != id && strings.EqualFold(other.Name, trimmed) {
				return model.Tag{}, fmt.Errorf("%w: tag %q already exists", model.ErrValidation, trimmed)
			}
		}
		if existing.Name == trimmed {
			return existing.Tag, nil
		}

		now := repo.NowRFC3339()
		if err := s.tags.RenamePublicWithPrompts(ctx, id, existing.Name, trimmed, now); err != nil {
			return model.Tag{}, err
		}
		existing.Name = trimmed
		existing.UpdatedAt = now
		return existing.Tag, nil
	}

	var updated model.Tag
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		existingName, decErr := crypto.OpenStringBase64(dek, existing.Name, existing.NameNonce)
		if decErr != nil {
			return fmt.Errorf("decrypt vault tag %q: %w", existing.ID, decErr)
		}

		rows, err := s.tags.ListBySpace(ctx, model.SpaceVault)
		if err != nil {
			return err
		}
		for _, other := range rows {
			if other.ID == id {
				continue
			}
			otherName, otherErr := crypto.OpenStringBase64(dek, other.Name, other.NameNonce)
			if otherErr != nil {
				return fmt.Errorf("decrypt vault tag %q: %w", other.ID, otherErr)
			}
			if strings.EqualFold(otherName, trimmed) {
				return fmt.Errorf("%w: tag %q already exists", model.ErrValidation, trimmed)
			}
		}

		if existingName == trimmed {
			updated = existing.Tag
			updated.Name = existingName
			return nil
		}

		cipherName, nameNonce, sealErr := crypto.SealStringBase64(dek, trimmed)
		if sealErr != nil {
			return sealErr
		}

		promptUpdates, err := s.buildVaultPromptUpdates(ctx, dek, func(tags []string) ([]string, bool) {
			return replaceTagName(tags, existingName, trimmed)
		})
		if err != nil {
			return err
		}

		now := repo.NowRFC3339()
		if err := s.tags.RenameVaultWithPrompts(ctx, id, cipherName, nameNonce, now, promptUpdates); err != nil {
			return err
		}

		updated = existing.Tag
		updated.Name = trimmed
		updated.UpdatedAt = now
		return nil
	}); err != nil {
		return model.Tag{}, err
	}
	return updated, nil
}

func (s *TagService) Delete(ctx context.Context, id string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "TagService.Delete")
	var space model.SpaceKind
	defer func() {
		if space != "" {
			end(err, attribute.String("space", string(space)))
		} else {
			end(err)
		}
	}()

	if strings.TrimSpace(id) == "" {
		return fmt.Errorf("%w: tag id is required", model.ErrValidation)
	}

	existing, err := s.tags.GetByID(ctx, id)
	if err != nil {
		return err
	}
	space = existing.Space

	if existing.Space == model.SpacePublic {
		return s.tags.DeletePublicWithPrompts(ctx, id, existing.Name, repo.NowRFC3339())
	}

	return requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		existingName, decErr := crypto.OpenStringBase64(dek, existing.Name, existing.NameNonce)
		if decErr != nil {
			return fmt.Errorf("decrypt vault tag %q: %w", existing.ID, decErr)
		}

		promptUpdates, err := s.buildVaultPromptUpdates(ctx, dek, func(tags []string) ([]string, bool) {
			return removeTagName(tags, existingName)
		})
		if err != nil {
			return err
		}

		return s.tags.DeleteVaultWithPrompts(ctx, id, repo.NowRFC3339(), promptUpdates)
	})
}

func (s *TagService) buildVaultPromptUpdates(
	ctx context.Context,
	dek []byte,
	transform func([]string) ([]string, bool),
) ([]repo.VaultPromptPayloadUpdate, error) {
	if s.prompts == nil {
		return nil, nil
	}

	promptRows, err := s.prompts.ListBySpaceRaw(ctx, model.SpaceVault)
	if err != nil {
		return nil, err
	}

	updates := make([]repo.VaultPromptPayloadUpdate, 0)
	for _, pRow := range promptRows {
		prompt, decErr := decryptVaultPromptRow(dek, pRow)
		if decErr != nil {
			return nil, decErr
		}
		nextTags, changed := transform(prompt.Tags)
		if !changed {
			continue
		}
		ciphertext, nonce, sealErr := sealVaultPromptPayload(dek, prompt.Title, prompt.Content, nextTags)
		if sealErr != nil {
			return nil, sealErr
		}
		updates = append(updates, repo.VaultPromptPayloadUpdate{
			ID:         prompt.ID,
			Ciphertext: ciphertext,
			Nonce:      nonce,
		})
	}
	return updates, nil
}

func replaceTagName(tags []string, oldName string, newName string) ([]string, bool) {
	out := make([]string, 0, len(tags))
	seen := make(map[string]struct{}, len(tags))
	changed := false
	for _, tag := range tags {
		candidate := tag
		if strings.EqualFold(tag, oldName) {
			candidate = newName
			if tag != newName {
				changed = true
			}
		}
		key := strings.ToLower(candidate)
		if _, dup := seen[key]; dup {
			changed = true
			continue
		}
		seen[key] = struct{}{}
		out = append(out, candidate)
	}
	return out, changed
}

func removeTagName(tags []string, target string) ([]string, bool) {
	out := make([]string, 0, len(tags))
	changed := false
	for _, tag := range tags {
		if strings.EqualFold(tag, target) {
			changed = true
			continue
		}
		out = append(out, tag)
	}
	return out, changed
}
