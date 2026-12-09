package test

import (
	"bufio"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/service"
	"vocabulary-board/desktop/internal/telemetry"
)

func TestTelemetryTracesLogsCorrelationAndRedaction(t *testing.T) {
	ctx := t.Context()
	logDir := filepath.Join(t.TempDir(), "logs")

	tel, err := telemetry.Init(ctx, telemetry.Options{
		Enabled:        true,
		LogDir:         logDir,
		ServiceName:    "vocabulary-board-test",
		ServiceVersion: "0.1.0",
		SyncExport:     true,
	})
	if err != nil {
		t.Fatalf("init telemetry: %v", err)
	}
	t.Cleanup(func() {
		_ = tel.Shutdown(ctx)
	})

	h := newPhase2Harness(t)
	windowSvc := service.NewWindowService(h.host)

	const (
		secretPassword = "SENTINEL-VAULT-PASS-99"
		wrongPassword  = "SENTINEL-WRONG-PASS-00"
		secretCatName  = "SENTINEL-CAT-NAME"
		secretTagA     = "SENTINEL-TAG-ALPHA"
		secretTagB     = "SENTINEL-TAG-BETA"
		secretTitle    = "SENTINEL-PROMPT-TITLE"
		secretContent  = "SENTINEL-SECRET-BODY-PAYLOAD"
		secretQuery    = "SENTINEL-SEARCH-QUERY"
	)

	auth, err := h.vaultSvc.Setup(ctx, secretPassword)
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	if _, err := h.vaultSvc.Unlock(ctx, wrongPassword); !errors.Is(err, model.ErrInvalidPassword) {
		t.Fatalf("expected invalid password error, got %v", err)
	}
	if _, err := h.vaultSvc.Unlock(ctx, secretPassword); err != nil {
		t.Fatalf("unlock vault: %v", err)
	}
	// Re-issue active token from unlock.
	auth, err = h.vaultSvc.Unlock(ctx, secretPassword)
	if err != nil {
		t.Fatalf("re-unlock vault: %v", err)
	}

	cat, err := h.catSvc.Create(ctx, model.SpaceVault, secretCatName, auth.Token)
	if err != nil {
		t.Fatalf("create vault category: %v", err)
	}
	tagA, err := h.tagSvc.Create(ctx, model.SpaceVault, secretTagA, auth.Token)
	if err != nil {
		t.Fatalf("create vault tag A: %v", err)
	}
	if _, err := h.tagSvc.Create(ctx, model.SpaceVault, secretTagB, auth.Token); err != nil {
		t.Fatalf("create vault tag B: %v", err)
	}
	// Trigger duplicate vault tag error whose internal fmt.Errorf includes the tag name;
	// verify telemetry never leaks it.
	if _, err := h.tagSvc.Rename(ctx, tagA.ID, secretTagB, auth.Token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected validation error on duplicate tag rename, got %v", err)
	}

	prompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: &cat.ID,
		Title:      secretTitle,
		Content:    secretContent,
		Tags:       []string{secretTagA},
		InBoard:    true,
	}, auth.Token)
	if err != nil {
		t.Fatalf("create vault prompt: %v", err)
	}

	if _, err := h.prmSvc.List(ctx, model.PromptFilter{
		Space: model.SpaceVault,
		Query: secretQuery,
	}, auth.Token); err != nil {
		t.Fatalf("list vault prompts: %v", err)
	}

	if _, err := h.prmSvc.RecordCopy(ctx, prompt.ID, secretContent, auth.Token); err != nil {
		t.Fatalf("record copy: %v", err)
	}

	theme := model.ThemeDark
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{Theme: &theme}); err != nil {
		t.Fatalf("update theme: %v", err)
	}

	windowSvc.EnterBoardMode(ctx)
	windowSvc.ExitBoardMode(ctx)

	if err := h.vaultSvc.Lock(ctx); err != nil {
		t.Fatalf("lock vault: %v", err)
	}

	if err := tel.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown telemetry: %v", err)
	}

	tracesRaw, err := os.ReadFile(filepath.Join(logDir, telemetry.TracesFileName))
	if err != nil {
		t.Fatalf("read traces.jsonl: %v", err)
	}
	logsRaw, err := os.ReadFile(filepath.Join(logDir, telemetry.LogsFileName))
	if err != nil {
		t.Fatalf("read logs.jsonl: %v", err)
	}

	// 1. Strict redaction check across both JSONL files.
	combined := string(tracesRaw) + "\n" + string(logsRaw)
	for _, secret := range []string{
		secretPassword,
		wrongPassword,
		secretCatName,
		secretTagA,
		secretTagB,
		secretTitle,
		secretContent,
		secretQuery,
		auth.Token,
	} {
		if strings.Contains(combined, secret) {
			t.Fatalf("telemetry output leaked sensitive value %q", secret)
		}
	}

	// 2. Parse traces.jsonl and collect span IDs + names.
	type spanContextJSON struct {
		TraceID string `json:"TraceID"`
		SpanID  string `json:"SpanID"`
	}
	type statusJSON struct {
		Code        string `json:"Code"`
		Description string `json:"Description"`
	}
	type traceLine struct {
		Name        string          `json:"Name"`
		SpanContext spanContextJSON `json:"SpanContext"`
		Status      statusJSON      `json:"Status"`
	}

	spanNames := map[string]int{}
	traceSpanPairs := map[string]bool{}
	errorStatusSeen := map[string]bool{}

	traceScanner := bufio.NewScanner(strings.NewReader(string(tracesRaw)))
	traceScanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for traceScanner.Scan() {
		line := strings.TrimSpace(traceScanner.Text())
		if line == "" {
			continue
		}
		var rec traceLine
		if unmarshalErr := json.Unmarshal([]byte(line), &rec); unmarshalErr != nil {
			t.Fatalf("invalid JSON line in traces.jsonl: %v\nline: %s", unmarshalErr, line)
		}
		spanNames[rec.Name]++
		if rec.SpanContext.TraceID != "" && rec.SpanContext.SpanID != "" {
			traceSpanPairs[rec.SpanContext.TraceID+":"+rec.SpanContext.SpanID] = true
		}
		if rec.Status.Code == "Error" {
			errorStatusSeen[rec.Status.Description] = true
		}
	}
	if scanErr := traceScanner.Err(); scanErr != nil {
		t.Fatalf("scan traces.jsonl: %v", scanErr)
	}

	for _, wantSpan := range []string{
		"VaultService.Setup",
		"VaultService.Unlock",
		"VaultService.Lock",
		"CategoryService.Create",
		"TagService.Create",
		"TagService.Rename",
		"PromptService.Create",
		"PromptService.List",
		"PromptService.RecordCopy",
		"SettingsService.Update",
		"WindowService.EnterBoardMode",
		"WindowService.ExitBoardMode",
	} {
		if spanNames[wantSpan] == 0 {
			t.Fatalf("expected span %q in traces.jsonl, got spans=%v", wantSpan, spanNames)
		}
	}
	if !errorStatusSeen["invalid_password"] || !errorStatusSeen["validation"] {
		t.Fatalf("expected classified error statuses invalid_password and validation, got %v", errorStatusSeen)
	}

	// 3. Parse logs.jsonl and verify trace_id / span_id correlation.
	type logLine struct {
		SeverityText string `json:"SeverityText"`
		TraceID      string `json:"TraceID"`
		SpanID       string `json:"SpanID"`
	}
	matchedCorrelatedLogs := 0
	warnLogs := 0

	logScanner := bufio.NewScanner(strings.NewReader(string(logsRaw)))
	logScanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for logScanner.Scan() {
		line := strings.TrimSpace(logScanner.Text())
		if line == "" {
			continue
		}
		var rec logLine
		if unmarshalErr := json.Unmarshal([]byte(line), &rec); unmarshalErr != nil {
			t.Fatalf("invalid JSON line in logs.jsonl: %v\nline: %s", unmarshalErr, line)
		}
		if rec.TraceID == "" || rec.SpanID == "" {
			t.Fatalf("expected trace-correlated log record with TraceID/SpanID, got %+v", rec)
		}
		if traceSpanPairs[rec.TraceID+":"+rec.SpanID] {
			matchedCorrelatedLogs++
		}
		if strings.EqualFold(rec.SeverityText, "WARN") {
			warnLogs++
		}
	}
	if scanErr := logScanner.Err(); scanErr != nil {
		t.Fatalf("scan logs.jsonl: %v", scanErr)
	}
	if matchedCorrelatedLogs < 10 {
		t.Fatalf("expected >=10 trace-correlated logs matching spans, got %d", matchedCorrelatedLogs)
	}
	if warnLogs < 2 {
		t.Fatalf("expected >=2 WARN logs for failed operations, got %d", warnLogs)
	}
}

func TestTelemetryLogRotationBoundsDiskUsage(t *testing.T) {
	ctx := t.Context()
	logDir := filepath.Join(t.TempDir(), "logs")

	tel, err := telemetry.Init(ctx, telemetry.Options{
		Enabled:      true,
		LogDir:       logDir,
		MaxFileBytes: 1024,
		MaxBackups:   2,
		SyncExport:   true,
	})
	if err != nil {
		t.Fatalf("init rotating telemetry: %v", err)
	}
	t.Cleanup(func() {
		_ = tel.Shutdown(ctx)
	})

	windowSvc := service.NewWindowService(nil)
	for range 25 {
		windowSvc.GetState(ctx)
	}

	if err := tel.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown rotating telemetry: %v", err)
	}

	for _, base := range []string{telemetry.TracesFileName, telemetry.LogsFileName} {
		activePath := filepath.Join(logDir, base)
		if _, err := os.Stat(activePath); err != nil {
			t.Fatalf("expected active %s to exist: %v", base, err)
		}
		if _, err := os.Stat(activePath + ".1"); err != nil {
			t.Fatalf("expected rotated backup %s.1 to exist: %v", base, err)
		}
		if _, err := os.Stat(activePath + ".3"); !os.IsNotExist(err) {
			t.Fatalf("expected %s.3 to stay pruned within MaxBackups=2, stat err=%v", base, err)
		}
	}
}

func TestTelemetryDisabledCreatesNoFilesAndRespectsEnv(t *testing.T) {
	ctx := t.Context()
	logDir := filepath.Join(t.TempDir(), "logs-disabled")

	tel, err := telemetry.Init(ctx, telemetry.Options{
		Enabled: false,
		LogDir:  logDir,
	})
	if err != nil {
		t.Fatalf("init disabled telemetry: %v", err)
	}
	if tel.Enabled() {
		t.Fatal("expected tel.Enabled() == false")
	}

	windowSvc := service.NewWindowService(nil)
	windowSvc.GetState(ctx)
	if err := tel.Shutdown(ctx); err != nil {
		t.Fatalf("shutdown disabled telemetry: %v", err)
	}

	if _, err := os.Stat(logDir); !os.IsNotExist(err) {
		t.Fatalf("expected disabled telemetry not to create %s, stat err=%v", logDir, err)
	}

	t.Setenv(config.DataDirEnv, t.TempDir())
	t.Setenv(config.OTelEnabledEnv, "false")
	cfg, err := config.Resolve()
	if err != nil {
		t.Fatalf("resolve config with OTel disabled: %v", err)
	}
	if cfg.OTelEnabled {
		t.Fatal("expected cfg.OTelEnabled == false when VOCABULARY_BOARD_OTEL_ENABLED=false")
	}
	if filepath.Base(cfg.LogDir) != config.LogDirName {
		t.Fatalf("expected LogDir base %q, got %q", config.LogDirName, cfg.LogDir)
	}
}
