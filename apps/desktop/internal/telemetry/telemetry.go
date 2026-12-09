package telemetry

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"

	"go.opentelemetry.io/contrib/bridges/otelslog"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/exporters/stdout/stdoutlog"
	"go.opentelemetry.io/otel/exporters/stdout/stdouttrace"
	nooplog "go.opentelemetry.io/otel/log/noop"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	"go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
	nooptrace "go.opentelemetry.io/otel/trace/noop"
)

const (
	InstrumentationScope = "vocabulary-board/desktop"
	TracesFileName       = "traces.jsonl"
	LogsFileName         = "logs.jsonl"
)

type Options struct {
	Enabled        bool
	LogDir         string
	ServiceName    string
	ServiceVersion string
	MaxFileBytes   int64
	MaxBackups     int
	// SyncExport exports each span/log synchronously instead of batching.
	// Useful for deterministic tests.
	SyncExport bool
}

type Runtime struct {
	enabled        bool
	logDir         string
	tracerProvider *sdktrace.TracerProvider
	loggerProvider *sdklog.LoggerProvider
	logger         *slog.Logger
	closers        []io.Closer
	shutdownOnce   sync.Once
}

var (
	discardLogger = slog.New(slog.DiscardHandler)
	activeLogger  atomic.Pointer[slog.Logger]
)

func init() {
	activeLogger.Store(discardLogger)
}

func Logger() *slog.Logger {
	if l := activeLogger.Load(); l != nil {
		return l
	}
	return discardLogger
}

func Tracer() trace.Tracer {
	return otel.Tracer(InstrumentationScope)
}

func Init(_ context.Context, opts Options) (*Runtime, error) {
	if !opts.Enabled || strings.TrimSpace(opts.LogDir) == "" {
		otel.SetTracerProvider(nooptrace.NewTracerProvider())
		otel.SetLoggerProvider(nooplog.NewLoggerProvider())
		activeLogger.Store(discardLogger)
		return &Runtime{
			enabled: false,
			logger:  discardLogger,
		}, nil
	}

	logDir := filepath.Clean(strings.TrimSpace(opts.LogDir))
	if err := os.MkdirAll(logDir, 0o700); err != nil {
		return nil, fmt.Errorf("ensure telemetry log dir %s: %w", logDir, err)
	}

	maxBytes := opts.MaxFileBytes
	if maxBytes <= 0 {
		maxBytes = DefaultMaxFileBytes
	}
	maxBackups := opts.MaxBackups
	if maxBackups <= 0 && opts.MaxFileBytes == 0 {
		maxBackups = DefaultMaxBackups
	}

	serviceName := strings.TrimSpace(opts.ServiceName)
	if serviceName == "" {
		serviceName = "vocabulary-board"
	}
	serviceVersion := strings.TrimSpace(opts.ServiceVersion)
	if serviceVersion == "" {
		serviceVersion = "0.1.0"
	}

	traceWriter, err := newRotatingFileWriter(filepath.Join(logDir, TracesFileName), maxBytes, maxBackups)
	if err != nil {
		return nil, err
	}
	logWriter, err := newRotatingFileWriter(filepath.Join(logDir, LogsFileName), maxBytes, maxBackups)
	if err != nil {
		_ = traceWriter.Close()
		return nil, err
	}

	traceExporter, err := stdouttrace.New(stdouttrace.WithWriter(traceWriter))
	if err != nil {
		_ = traceWriter.Close()
		_ = logWriter.Close()
		return nil, fmt.Errorf("create stdout trace exporter: %w", err)
	}

	logExporter, err := stdoutlog.New(stdoutlog.WithWriter(logWriter))
	if err != nil {
		_ = traceWriter.Close()
		_ = logWriter.Close()
		return nil, fmt.Errorf("create stdout log exporter: %w", err)
	}

	res := resource.NewSchemaless(
		attribute.String("service.name", serviceName),
		attribute.String("service.version", serviceVersion),
		attribute.String("os.type", runtime.GOOS),
		attribute.String("host.arch", runtime.GOARCH),
	)

	var traceProcOpt sdktrace.TracerProviderOption
	if opts.SyncExport {
		traceProcOpt = sdktrace.WithSyncer(traceExporter)
	} else {
		traceProcOpt = sdktrace.WithBatcher(traceExporter)
	}
	tp := sdktrace.NewTracerProvider(
		sdktrace.WithResource(res),
		traceProcOpt,
	)

	var logProc sdklog.Processor
	if opts.SyncExport {
		logProc = sdklog.NewSimpleProcessor(logExporter)
	} else {
		logProc = sdklog.NewBatchProcessor(logExporter)
	}
	lp := sdklog.NewLoggerProvider(
		sdklog.WithResource(res),
		sdklog.WithProcessor(logProc),
	)

	otel.SetTracerProvider(tp)
	otel.SetLoggerProvider(lp)

	logger := otelslog.NewLogger(InstrumentationScope, otelslog.WithLoggerProvider(lp))
	activeLogger.Store(logger)

	return &Runtime{
		enabled:        true,
		logDir:         logDir,
		tracerProvider: tp,
		loggerProvider: lp,
		logger:         logger,
		closers:        []io.Closer{traceWriter, logWriter},
	}, nil
}

func (r *Runtime) Enabled() bool {
	return r != nil && r.enabled
}

func (r *Runtime) LogDir() string {
	if r == nil {
		return ""
	}
	return r.logDir
}

func (r *Runtime) Logger() *slog.Logger {
	if r == nil || r.logger == nil {
		return discardLogger
	}
	return r.logger
}

func (r *Runtime) ForceFlush(ctx context.Context) error {
	if r == nil || !r.enabled {
		return nil
	}
	var errs []error
	if r.tracerProvider != nil {
		if err := r.tracerProvider.ForceFlush(ctx); err != nil {
			errs = append(errs, err)
		}
	}
	if r.loggerProvider != nil {
		if err := r.loggerProvider.ForceFlush(ctx); err != nil {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

func (r *Runtime) Shutdown(ctx context.Context) error {
	if r == nil {
		return nil
	}
	var shutdownErr error
	r.shutdownOnce.Do(func() {
		var errs []error
		if r.tracerProvider != nil {
			if err := r.tracerProvider.Shutdown(ctx); err != nil {
				errs = append(errs, err)
			}
		}
		if r.loggerProvider != nil {
			if err := r.loggerProvider.Shutdown(ctx); err != nil {
				errs = append(errs, err)
			}
		}

		otel.SetTracerProvider(nooptrace.NewTracerProvider())
		otel.SetLoggerProvider(nooplog.NewLoggerProvider())
		activeLogger.Store(discardLogger)

		for _, c := range r.closers {
			if err := c.Close(); err != nil {
				errs = append(errs, err)
			}
		}
		shutdownErr = errors.Join(errs...)
	})
	return shutdownErr
}
