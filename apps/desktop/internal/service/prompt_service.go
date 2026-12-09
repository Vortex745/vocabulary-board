package service

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
)

type PromptService struct {
	prompts    *repo.PromptRepo
	categories *repo.CategoryRepo
	tags       *repo.TagRepo
	settings   *SettingsService
	session    *crypto.VaultSession
	host       DesktopHost
}

func NewPromptService(
	prompts *repo.PromptRepo,
	categories *repo.CategoryRepo,
	tags *repo.TagRepo,
	settings *SettingsService,
	session *crypto.VaultSession,
	host DesktopHost,
) *PromptService {
	return &PromptService{
		prompts:    prompts,
		categories: categories,
		tags:       tags,
		settings:   settings,
		session:    session,
		host:       normalizeHost(host),
	}
}

func (s *PromptService) List(ctx context.Context, filter model.PromptFilter, vaultToken string) (result []model.Prompt, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"PromptService.List",
		attribute.String("space", string(filter.Space)),
		attribute.String("sort_by", string(filter.SortBy)),
		attribute.Bool("filter.only_in_board", filter.OnlyInBoard),
		attribute.Bool("filter.only_trash", filter.OnlyTrash),
		attribute.Bool("filter.has_query", strings.TrimSpace(filter.Query) != ""),
		attribute.Bool("filter.has_tag", strings.TrimSpace(filter.Tag) != ""),
	)
	defer func() {
		end(err, attribute.Int("result.count", len(result)))
	}()

	if err := validateSpaceKind(filter.Space); err != nil {
		return nil, err
	}
	if err := validateSortBy(filter.SortBy); err != nil {
		return nil, err
	}

	if filter.Space == model.SpacePublic {
		rows, err := s.prompts.ListPublic(ctx, filter)
		if err != nil {
			return nil, err
		}
		out := make([]model.Prompt, 0, len(rows))
		for _, row := range rows {
			if row.Tags == nil {
				row.Tags = []string{}
			}
			out = append(out, row.Prompt)
		}
		return out, nil
	}

	out := make([]model.Prompt, 0)
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		rows, err := s.prompts.ListBySpaceRaw(ctx, model.SpaceVault)
		if err != nil {
			return err
		}

		decrypted := make([]model.Prompt, 0, len(rows))
		for _, row := range rows {
			prompt, decErr := decryptVaultPromptRow(dek, row)
			if decErr != nil {
				return decErr
			}
			if matchesVaultPromptFilter(prompt, filter) {
				decrypted = append(decrypted, prompt)
			}
		}

		sortVaultPrompts(decrypted, filter.SortBy)
		out = decrypted
		return nil
	}); err != nil {
		return nil, err
	}
	return out, nil
}

func (s *PromptService) Create(ctx context.Context, input model.CreatePromptInput, vaultToken string) (created model.Prompt, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"PromptService.Create",
		attribute.String("space", string(input.Space)),
		attribute.Bool("prompt.in_board", input.InBoard),
		attribute.Bool("prompt.has_category", input.CategoryID != nil && strings.TrimSpace(*input.CategoryID) != ""),
		attribute.Int("prompt.tag_count", len(input.Tags)),
	)
	defer func() { end(err) }()

	if err := validateSpaceKind(input.Space); err != nil {
		return model.Prompt{}, err
	}

	if input.Space == model.SpacePublic {
		title, err := validateTitleAndContent(input.Title, input.Content)
		if err != nil {
			return model.Prompt{}, err
		}
		catID, err := s.normalizeCategoryID(ctx, input.CategoryID, input.Space)
		if err != nil {
			return model.Prompt{}, err
		}
		id, err := repo.NewID()
		if err != nil {
			return model.Prompt{}, err
		}

		now := repo.NowRFC3339()
		row := repo.PromptRow{
			Prompt: model.Prompt{
				ID:         id,
				Space:      input.Space,
				CategoryID: catID,
				Title:      title,
				Content:    input.Content,
				Tags:       normalizeTags(input.Tags),
				InBoard:    input.InBoard,
				CopyCount:  0,
				CreatedAt:  now,
				UpdatedAt:  now,
			},
		}
		if err := s.prompts.Create(ctx, row); err != nil {
			return model.Prompt{}, err
		}
		if err := s.ensureSpaceTags(ctx, input.Space, nil, row.Tags); err != nil {
			return model.Prompt{}, err
		}
		return row.Prompt, nil
	}

	var out model.Prompt
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		title, err := validateTitleAndContent(input.Title, input.Content)
		if err != nil {
			return err
		}
		catID, err := s.normalizeCategoryID(ctx, input.CategoryID, input.Space)
		if err != nil {
			return err
		}
		id, err := repo.NewID()
		if err != nil {
			return err
		}

		tags := normalizeTags(input.Tags)
		ciphertext, nonce, err := sealVaultPromptPayload(dek, title, input.Content, tags)
		if err != nil {
			return err
		}

		now := repo.NowRFC3339()
		row := repo.PromptRow{
			Prompt: model.Prompt{
				ID:         id,
				Space:      model.SpaceVault,
				CategoryID: catID,
				Title:      "",
				Content:    "",
				Tags:       []string{},
				InBoard:    input.InBoard,
				CopyCount:  0,
				CreatedAt:  now,
				UpdatedAt:  now,
			},
			PayloadCiphertext: ciphertext,
			PayloadNonce:      nonce,
		}
		if err := s.prompts.Create(ctx, row); err != nil {
			return err
		}
		if err := s.ensureSpaceTags(ctx, model.SpaceVault, dek, tags); err != nil {
			return err
		}

		out = row.Prompt
		out.Title = title
		out.Content = input.Content
		out.Tags = tags
		return nil
	}); err != nil {
		return model.Prompt{}, err
	}
	return out, nil
}

func (s *PromptService) Update(ctx context.Context, id string, input model.UpdatePromptInput, vaultToken string) (updated model.Prompt, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"PromptService.Update",
		attribute.Bool("prompt.in_board", input.InBoard),
		attribute.Int("prompt.tag_count", len(input.Tags)),
	)
	defer func() {
		if updated.Space != "" {
			end(err, attribute.String("space", string(updated.Space)))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return model.Prompt{}, err
	}

	if existing.Space == model.SpacePublic {
		if existing.DeletedAt != nil {
			return model.Prompt{}, model.ErrPromptInTrash
		}
		title, err := validateTitleAndContent(input.Title, input.Content)
		if err != nil {
			return model.Prompt{}, err
		}
		catID, err := s.normalizeCategoryID(ctx, input.CategoryID, existing.Space)
		if err != nil {
			return model.Prompt{}, err
		}

		existing.CategoryID = catID
		existing.Title = title
		existing.Content = input.Content
		existing.Tags = normalizeTags(input.Tags)
		existing.InBoard = input.InBoard
		existing.UpdatedAt = repo.NowRFC3339()

		if err := s.prompts.Update(ctx, existing); err != nil {
			return model.Prompt{}, err
		}
		if err := s.ensureSpaceTags(ctx, existing.Space, nil, existing.Tags); err != nil {
			return model.Prompt{}, err
		}
		return existing.Prompt, nil
	}

	var out model.Prompt
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		if existing.DeletedAt != nil {
			return model.ErrPromptInTrash
		}
		title, err := validateTitleAndContent(input.Title, input.Content)
		if err != nil {
			return err
		}
		catID, err := s.normalizeCategoryID(ctx, input.CategoryID, existing.Space)
		if err != nil {
			return err
		}

		tags := normalizeTags(input.Tags)
		ciphertext, nonce, err := sealVaultPromptPayload(dek, title, input.Content, tags)
		if err != nil {
			return err
		}

		now := repo.NowRFC3339()
		existing.CategoryID = catID
		existing.Title = ""
		existing.Content = ""
		existing.Tags = []string{}
		existing.PayloadCiphertext = ciphertext
		existing.PayloadNonce = nonce
		existing.InBoard = input.InBoard
		existing.UpdatedAt = now

		if err := s.prompts.Update(ctx, existing); err != nil {
			return err
		}
		if err := s.ensureSpaceTags(ctx, existing.Space, dek, tags); err != nil {
			return err
		}

		out = existing.Prompt
		out.Title = title
		out.Content = input.Content
		out.Tags = tags
		return nil
	}); err != nil {
		return model.Prompt{}, err
	}
	return out, nil
}

func (s *PromptService) ToggleBoard(ctx context.Context, id string, vaultToken string) (updated model.Prompt, err error) {
	ctx, end := startServiceSpan(ctx, "PromptService.ToggleBoard")
	defer func() {
		if updated.Space != "" {
			end(err, attribute.String("space", string(updated.Space)), attribute.Bool("prompt.in_board", updated.InBoard))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return model.Prompt{}, err
	}

	if existing.Space == model.SpacePublic {
		if existing.DeletedAt != nil {
			return model.Prompt{}, model.ErrPromptInTrash
		}
		if err := s.prompts.ToggleBoard(ctx, id, repo.NowRFC3339()); err != nil {
			return model.Prompt{}, err
		}
		updated, err := s.prompts.GetByID(ctx, id)
		if err != nil {
			return model.Prompt{}, err
		}
		return updated.Prompt, nil
	}

	var out model.Prompt
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		if existing.DeletedAt != nil {
			return model.ErrPromptInTrash
		}
		if err := s.prompts.ToggleBoard(ctx, id, repo.NowRFC3339()); err != nil {
			return err
		}
		updated, err := s.prompts.GetByID(ctx, id)
		if err != nil {
			return err
		}
		dec, err := decryptVaultPromptRow(dek, updated)
		if err != nil {
			return err
		}
		out = dec
		return nil
	}); err != nil {
		return model.Prompt{}, err
	}
	return out, nil
}

func (s *PromptService) RecordCopy(ctx context.Context, id string, renderedText string, vaultToken string) (copied model.Prompt, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"PromptService.RecordCopy",
		attribute.Bool("copy.rendered", renderedText != ""),
	)
	defer func() {
		if copied.Space != "" {
			end(err, attribute.String("space", string(copied.Space)), attribute.Int("prompt.copy_count", copied.CopyCount))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return model.Prompt{}, err
	}

	if existing.Space == model.SpacePublic {
		if existing.DeletedAt != nil {
			return model.Prompt{}, model.ErrPromptInTrash
		}
		textToCopy := renderedText
		if textToCopy == "" {
			textToCopy = existing.Content
		}
		if err := s.applyCopySideEffects(ctx, id, textToCopy); err != nil {
			return model.Prompt{}, err
		}
		updated, err := s.prompts.GetByID(ctx, id)
		if err != nil {
			return model.Prompt{}, err
		}
		return updated.Prompt, nil
	}

	var out model.Prompt
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		if existing.DeletedAt != nil {
			return model.ErrPromptInTrash
		}
		decrypted, err := decryptVaultPromptRow(dek, existing)
		if err != nil {
			return err
		}
		textToCopy := renderedText
		if textToCopy == "" {
			textToCopy = decrypted.Content
		}
		if err := s.applyCopySideEffects(ctx, id, textToCopy); err != nil {
			return err
		}
		updated, err := s.prompts.GetByID(ctx, id)
		if err != nil {
			return err
		}
		dec, err := decryptVaultPromptRow(dek, updated)
		if err != nil {
			return err
		}
		out = dec
		return nil
	}); err != nil {
		return model.Prompt{}, err
	}
	return out, nil
}

func (s *PromptService) applyCopySideEffects(ctx context.Context, id string, textToCopy string) error {
	if err := s.host.SetClipboardText(textToCopy); err != nil {
		return fmt.Errorf("set clipboard text: %w", err)
	}
	if err := s.prompts.RecordCopy(ctx, id, repo.NowRFC3339()); err != nil {
		return err
	}
	if s.settings != nil {
		cfg, err := s.settings.Get(ctx)
		if err != nil {
			return err
		}
		if cfg.HideOnCopy {
			s.host.HideWindowAfterCopy()
		}
	}
	return nil
}

func (s *PromptService) SoftDelete(ctx context.Context, id string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "PromptService.SoftDelete")
	var space model.SpaceKind
	defer func() {
		if space != "" {
			end(err, attribute.String("space", string(space)))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return err
	}
	space = existing.Space
	if existing.Space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}
	if existing.DeletedAt != nil {
		return nil
	}
	return s.prompts.SoftDelete(ctx, id, repo.NowRFC3339())
}

func (s *PromptService) Restore(ctx context.Context, id string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "PromptService.Restore")
	var space model.SpaceKind
	defer func() {
		if space != "" {
			end(err, attribute.String("space", string(space)))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return err
	}
	space = existing.Space
	if existing.Space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}
	if existing.DeletedAt == nil {
		return nil
	}
	return s.prompts.Restore(ctx, id, repo.NowRFC3339())
}

func (s *PromptService) PermanentDelete(ctx context.Context, id string, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "PromptService.PermanentDelete")
	var space model.SpaceKind
	defer func() {
		if space != "" {
			end(err, attribute.String("space", string(space)))
		} else {
			end(err)
		}
	}()

	existing, err := s.getPromptByID(ctx, id)
	if err != nil {
		return err
	}
	space = existing.Space
	if existing.Space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}
	if existing.DeletedAt == nil {
		return fmt.Errorf("%w: prompt must be in trash before permanent deletion", model.ErrValidation)
	}
	return s.prompts.PermanentDelete(ctx, id)
}

func (s *PromptService) EmptyTrash(ctx context.Context, space model.SpaceKind, vaultToken string) (err error) {
	ctx, end := startServiceSpan(ctx, "PromptService.EmptyTrash", attribute.String("space", string(space)))
	defer func() { end(err) }()

	if err := validateSpaceKind(space); err != nil {
		return err
	}
	if space == model.SpaceVault {
		if err := requireSessionToken(s.session, vaultToken); err != nil {
			return err
		}
	}
	return s.prompts.EmptyTrash(ctx, space)
}

func (s *PromptService) MoveSpace(
	ctx context.Context,
	id string,
	targetSpace model.SpaceKind,
	targetCategoryID *string,
	vaultToken string,
) (moved model.Prompt, err error) {
	ctx, end := startServiceSpan(
		ctx,
		"PromptService.MoveSpace",
		attribute.String("target_space", string(targetSpace)),
	)
	defer func() { end(err) }()

	if err := validateSpaceKind(targetSpace); err != nil {
		return model.Prompt{}, err
	}
	if strings.TrimSpace(id) == "" {
		return model.Prompt{}, fmt.Errorf("%w: prompt id is required", model.ErrValidation)
	}

	var out model.Prompt
	if err := requireSessionWithDEK(s.session, vaultToken, func(dek []byte) error {
		existing, err := s.prompts.GetByID(ctx, id)
		if err != nil {
			return err
		}
		if existing.Space == targetSpace {
			return model.ErrSameSpace
		}
		if existing.DeletedAt != nil {
			return model.ErrPromptInTrash
		}

		catID, err := s.normalizeCategoryID(ctx, targetCategoryID, targetSpace)
		if err != nil {
			return err
		}

		now := repo.NowRFC3339()
		if targetSpace == model.SpaceVault {
			tags := normalizeTags(existing.Tags)
			ciphertext, nonce, sealErr := sealVaultPromptPayload(dek, existing.Title, existing.Content, tags)
			if sealErr != nil {
				return sealErr
			}

			movedRow := existing
			movedRow.Space = model.SpaceVault
			movedRow.CategoryID = catID
			movedRow.Title = ""
			movedRow.Content = ""
			movedRow.Tags = []string{}
			movedRow.PayloadCiphertext = ciphertext
			movedRow.PayloadNonce = nonce
			movedRow.UpdatedAt = now

			if err := s.prompts.MoveSpace(ctx, movedRow); err != nil {
				return err
			}
			if err := s.ensureSpaceTags(ctx, model.SpaceVault, dek, tags); err != nil {
				return err
			}

			out = movedRow.Prompt
			out.Title = existing.Title
			out.Content = existing.Content
			out.Tags = tags
			return nil
		}

		decrypted, err := decryptVaultPromptRow(dek, existing)
		if err != nil {
			return err
		}

		movedRow := existing
		movedRow.Space = model.SpacePublic
		movedRow.CategoryID = catID
		movedRow.Title = decrypted.Title
		movedRow.Content = decrypted.Content
		movedRow.Tags = decrypted.Tags
		movedRow.PayloadCiphertext = nil
		movedRow.PayloadNonce = nil
		movedRow.UpdatedAt = now

		if err := s.prompts.MoveSpace(ctx, movedRow); err != nil {
			return err
		}
		if err := s.ensureSpaceTags(ctx, model.SpacePublic, nil, movedRow.Tags); err != nil {
			return err
		}

		out = movedRow.Prompt
		return nil
	}); err != nil {
		return model.Prompt{}, err
	}
	return out, nil
}

func (s *PromptService) getPromptByID(ctx context.Context, id string) (repo.PromptRow, error) {
	if strings.TrimSpace(id) == "" {
		return repo.PromptRow{}, fmt.Errorf("%w: prompt id is required", model.ErrValidation)
	}
	return s.prompts.GetByID(ctx, id)
}

func (s *PromptService) normalizeCategoryID(
	ctx context.Context,
	categoryID *string,
	space model.SpaceKind,
) (*string, error) {
	if categoryID == nil {
		return nil, nil
	}
	trimmed := strings.TrimSpace(*categoryID)
	if trimmed == "" {
		return nil, nil
	}

	cat, err := s.categories.GetByID(ctx, trimmed)
	if err != nil {
		if errors.Is(err, model.ErrNotFound) {
			return nil, fmt.Errorf("%w: category %q does not exist", model.ErrValidation, trimmed)
		}
		return nil, err
	}
	if cat.Space != space {
		return nil, fmt.Errorf("%w: category %q does not belong to space %q", model.ErrValidation, trimmed, space)
	}
	return &trimmed, nil
}

func (s *PromptService) ensureSpaceTags(
	ctx context.Context,
	space model.SpaceKind,
	dek []byte,
	tagNames []string,
) error {
	if s.tags == nil || len(tagNames) == 0 {
		return nil
	}

	normalized := normalizeTags(tagNames)
	if len(normalized) == 0 {
		return nil
	}

	existingRows, err := s.tags.ListBySpace(ctx, space)
	if err != nil {
		return err
	}

	existingKeys := make(map[string]struct{}, len(existingRows))
	for _, row := range existingRows {
		name := row.Name
		if space == model.SpaceVault {
			plain, decErr := crypto.OpenStringBase64(dek, row.Name, row.NameNonce)
			if decErr != nil {
				return fmt.Errorf("decrypt vault tag %q: %w", row.ID, decErr)
			}
			name = plain
		}
		existingKeys[strings.ToLower(name)] = struct{}{}
	}

	for _, tagName := range normalized {
		key := strings.ToLower(tagName)
		if _, exists := existingKeys[key]; exists {
			continue
		}
		id, err := repo.NewID()
		if err != nil {
			return err
		}
		now := repo.NowRFC3339()
		storedName := tagName
		var nonce []byte
		if space == model.SpaceVault {
			cipherName, sealNonce, sealErr := crypto.SealStringBase64(dek, tagName)
			if sealErr != nil {
				return sealErr
			}
			storedName = cipherName
			nonce = sealNonce
		}
		if err := s.tags.Create(ctx, repo.TagRow{
			Tag: model.Tag{
				ID:        id,
				Space:     space,
				Name:      storedName,
				CreatedAt: now,
				UpdatedAt: now,
			},
			NameNonce: nonce,
		}); err != nil {
			return err
		}
		existingKeys[key] = struct{}{}
	}
	return nil
}

func sealVaultPromptPayload(dek []byte, title, content string, tags []string) ([]byte, []byte, error) {
	if tags == nil {
		tags = []string{}
	}
	payload := model.VaultPromptPayload{
		Title:   title,
		Content: content,
		Tags:    tags,
	}
	return crypto.SealJSON(dek, payload)
}

func decryptVaultPromptRow(dek []byte, row repo.PromptRow) (model.Prompt, error) {
	var payload model.VaultPromptPayload
	if err := crypto.OpenJSON(dek, row.PayloadCiphertext, row.PayloadNonce, &payload); err != nil {
		return model.Prompt{}, fmt.Errorf("decrypt vault prompt %q: %w", row.ID, err)
	}

	out := row.Prompt
	out.Title = payload.Title
	out.Content = payload.Content
	if payload.Tags == nil {
		out.Tags = []string{}
	} else {
		out.Tags = payload.Tags
	}
	return out, nil
}

func matchesVaultPromptFilter(prompt model.Prompt, filter model.PromptFilter) bool {
	if filter.OnlyTrash {
		if prompt.DeletedAt == nil {
			return false
		}
	} else if prompt.DeletedAt != nil {
		return false
	}

	cat := strings.TrimSpace(filter.CategoryID)
	switch cat {
	case "", "all":
	case "uncategorized":
		if prompt.CategoryID != nil {
			return false
		}
	default:
		if prompt.CategoryID == nil || *prompt.CategoryID != cat {
			return false
		}
	}

	if filter.OnlyInBoard && !prompt.InBoard {
		return false
	}

	if tag := strings.TrimSpace(filter.Tag); tag != "" {
		matchedTag := false
		for _, item := range prompt.Tags {
			if strings.EqualFold(item, tag) {
				matchedTag = true
				break
			}
		}
		if !matchedTag {
			return false
		}
	}

	if q := strings.TrimSpace(filter.Query); q != "" {
		qLower := strings.ToLower(q)
		if !strings.Contains(strings.ToLower(prompt.Title), qLower) &&
			!strings.Contains(strings.ToLower(prompt.Content), qLower) {
			matchedInTags := false
			for _, item := range prompt.Tags {
				if strings.Contains(strings.ToLower(item), qLower) {
					matchedInTags = true
					break
				}
			}
			if !matchedInTags {
				return false
			}
		}
	}

	return true
}

func sortVaultPrompts(prompts []model.Prompt, sortBy model.PromptSortBy) {
	slices.SortStableFunc(prompts, func(a, b model.Prompt) int {
		switch sortBy {
		case model.SortByCopyCount:
			if c := cmp.Compare(b.CopyCount, a.CopyCount); c != 0 {
				return c
			}
			return compareTimestampDesc(a.UpdatedAt, b.UpdatedAt)
		case model.SortByCreatedAt:
			return compareTimestampDesc(a.CreatedAt, b.CreatedAt)
		default:
			if c := compareTimestampDesc(a.UpdatedAt, b.UpdatedAt); c != 0 {
				return c
			}
			return compareTimestampDesc(a.CreatedAt, b.CreatedAt)
		}
	})
}

func compareTimestampDesc(a, b string) int {
	ta, errA := time.Parse(time.RFC3339Nano, a)
	tb, errB := time.Parse(time.RFC3339Nano, b)
	if errA == nil && errB == nil {
		return tb.Compare(ta)
	}
	return cmp.Compare(b, a)
}

func validateTitleAndContent(title string, content string) (string, error) {
	trimmedTitle := strings.TrimSpace(title)
	if trimmedTitle == "" {
		return "", fmt.Errorf("%w: prompt title is required", model.ErrValidation)
	}
	if strings.TrimSpace(content) == "" {
		return "", fmt.Errorf("%w: prompt content is required", model.ErrValidation)
	}
	return trimmedTitle, nil
}

func validateSortBy(sortBy model.PromptSortBy) error {
	switch sortBy {
	case "", model.SortByUpdatedAt, model.SortByCopyCount, model.SortByCreatedAt:
		return nil
	default:
		return fmt.Errorf("%w: invalid sortBy %q", model.ErrValidation, sortBy)
	}
}

func normalizeTags(tags []string) []string {
	out := []string{}
	seen := make(map[string]struct{}, len(tags))
	for _, raw := range tags {
		trimmed := strings.TrimSpace(raw)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, exists := seen[key]; exists {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}
