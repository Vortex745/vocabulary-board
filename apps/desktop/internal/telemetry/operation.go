package telemetry

import (
	"context"
	"log/slog"
	"time"

	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/trace"
)

// ErrorClassifier maps an error to a safe, non-sensitive symbolic code.
type ErrorClassifier func(err error) string

// StartSpan starts a traced operation and returns the derived span context
// along with a finish callback that closes the span and emits one trace-correlated
// structured log record without recording raw sensitive payloads.
func StartSpan(
	ctx context.Context,
	operation string,
	classifier ErrorClassifier,
	attrs ...attribute.KeyValue,
) (context.Context, func(err error, extraAttrs ...attribute.KeyValue)) {
	if ctx == nil {
		ctx = context.Background()
	}

	start := time.Now()
	spanCtx, span := Tracer().Start(ctx, operation, trace.WithAttributes(attrs...))

	return spanCtx, func(err error, extraAttrs ...attribute.KeyValue) {
		if len(extraAttrs) > 0 {
			span.SetAttributes(extraAttrs...)
		}

		durationMs := float64(time.Since(start).Microseconds()) / 1000.0
		logAttrs := make([]any, 0, 2+len(attrs)+len(extraAttrs)+1)
		logAttrs = append(logAttrs,
			slog.String("op", operation),
			slog.Float64("duration_ms", durationMs),
		)
		for _, kv := range attrs {
			logAttrs = append(logAttrs, toSlogAttr(kv))
		}
		for _, kv := range extraAttrs {
			logAttrs = append(logAttrs, toSlogAttr(kv))
		}

		if err != nil {
			errCode := "internal_error"
			if classifier != nil {
				if classified := classifier(err); classified != "" {
					errCode = classified
				}
			}
			span.SetAttributes(attribute.String("error.type", errCode))
			span.SetStatus(codes.Error, errCode)
			logAttrs = append(logAttrs, slog.String("error.type", errCode))
			Logger().WarnContext(spanCtx, "operation failed", logAttrs...)
		} else {
			span.SetStatus(codes.Ok, "")
			Logger().InfoContext(spanCtx, "operation completed", logAttrs...)
		}

		span.End()
	}
}

func toSlogAttr(kv attribute.KeyValue) slog.Attr {
	key := string(kv.Key)
	switch kv.Value.Type() {
	case attribute.BOOL:
		return slog.Bool(key, kv.Value.AsBool())
	case attribute.INT64:
		return slog.Int64(key, kv.Value.AsInt64())
	case attribute.FLOAT64:
		return slog.Float64(key, kv.Value.AsFloat64())
	case attribute.STRING:
		return slog.String(key, kv.Value.AsString())
	default:
		return slog.String(key, kv.Value.String())
	}
}
