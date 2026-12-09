package service

import (
	"context"
	"errors"

	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/telemetry"
)

func classifyServiceError(err error) string {
	switch {
	case err == nil:
		return ""
	case errors.Is(err, model.ErrValidation):
		return "validation"
	case errors.Is(err, model.ErrNotFound):
		return "not_found"
	case errors.Is(err, model.ErrVaultNotInitialized):
		return "vault_not_initialized"
	case errors.Is(err, model.ErrVaultAlreadyInitialized):
		return "vault_already_initialized"
	case errors.Is(err, model.ErrInvalidPassword):
		return "invalid_password"
	case errors.Is(err, model.ErrInvalidConfirmPhrase):
		return "invalid_confirm_phrase"
	case errors.Is(err, model.ErrSameSpace):
		return "same_space"
	case errors.Is(err, model.ErrPromptInTrash):
		return "prompt_in_trash"
	case errors.Is(err, crypto.ErrVaultLocked):
		return "vault_locked"
	case errors.Is(err, crypto.ErrInvalidToken):
		return "invalid_token"
	default:
		return "internal_error"
	}
}

func startServiceSpan(
	ctx context.Context,
	operation string,
	attrs ...attribute.KeyValue,
) (context.Context, func(err error, extraAttrs ...attribute.KeyValue)) {
	return telemetry.StartSpan(ctx, operation, classifyServiceError, attrs...)
}
