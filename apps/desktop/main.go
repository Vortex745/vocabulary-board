package main

import (
	"context"
	"embed"
	"log"
	"log/slog"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"go.opentelemetry.io/otel/attribute"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
	"vocabulary-board/desktop/internal/service"
	"vocabulary-board/desktop/internal/telemetry"
)

//go:embed all:frontend/dist
var assets embed.FS

const singleInstanceUniqueID = "com.vocabulary-board.desktop"

func main() {
	if wakeExistingInstance(singleInstanceUniqueID) {
		return
	}

	cfg, err := config.Resolve()
	if err != nil {
		log.Fatalf("resolve config: %v", err)
	}

	tel, telErr := telemetry.Init(context.Background(), telemetry.Options{
		Enabled:        cfg.OTelEnabled,
		LogDir:         cfg.LogDir,
		ServiceName:    "vocabulary-board",
		ServiceVersion: "0.1.1",
	})
	if telErr != nil {
		log.Printf("init telemetry: %v", telErr)
	} else {
		slog.SetDefault(tel.Logger())
		defer func() {
			shutdownCtx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			_ = tel.Shutdown(shutdownCtx)
		}()
	}

	startupCtx, endStartup := telemetry.StartSpan(
		context.Background(),
		"app.startup",
		nil,
		attribute.Bool("otel.enabled", tel != nil && tel.Enabled()),
	)

	store, err := repo.Open(cfg.DBPath)
	if err != nil {
		endStartup(err)
		if tel != nil {
			shutdownCtx, cancel := context.WithTimeout(context.Background(), time.Second)
			_ = tel.Shutdown(shutdownCtx)
			cancel()
		}
		log.Fatalf("open sqlite store: %v", err)
	}
	defer func() {
		if closeErr := store.Close(); closeErr != nil {
			log.Printf("close sqlite store: %v", closeErr)
		}
	}()

	session, err := crypto.NewVaultSession()
	if err != nil {
		endStartup(err)
		if tel != nil {
			shutdownCtx, cancel := context.WithTimeout(context.Background(), time.Second)
			_ = tel.Shutdown(shutdownCtx)
			cancel()
		}
		log.Fatalf("init vault session: %v", err)
	}
	defer session.Lock()

	host := newWailsHost()
	categoryRepo := repo.NewCategoryRepo(store)
	tagRepo := repo.NewTagRepo(store)
	promptRepo := repo.NewPromptRepo(store)
	settingsRepo := repo.NewSettingsRepo(store)
	vaultRepo := repo.NewVaultRepo(store)
	todoRepo := repo.NewTodoRepo(store)

	settingsSvc := service.NewSettingsService(cfg, settingsRepo, host)
	categorySvc := service.NewCategoryService(categoryRepo, session)
	tagSvc := service.NewTagService(tagRepo, promptRepo, session)
	promptSvc := service.NewPromptService(promptRepo, categoryRepo, tagRepo, settingsSvc, session, host)
	vaultSvc := service.NewVaultService(vaultRepo, session, host)
	windowSvc := service.NewWindowService(host)
	todoSvc := service.NewTodoService(todoRepo)

	app := application.New(application.Options{
		Name:        "Vocabulary Board",
		Description: "Local-first desktop prompt board with encrypted private vault",
		Icon:        appIconPNG,
		Services: []application.Service{
			application.NewService(categorySvc),
			application.NewService(tagSvc),
			application.NewService(promptSvc),
			application.NewService(vaultSvc),
			application.NewService(settingsSvc),
			application.NewService(windowSvc),
			application.NewService(todoSvc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: singleInstanceUniqueID,
			OnSecondInstanceLaunch: func(_ application.SecondInstanceData) {
				telemetry.Logger().InfoContext(context.Background(), "second instance activation forwarded")
				host.ShowWindow()
			},
		},
	})

	initialWinTheme := application.SystemDefault
	initialBackground := application.NewRGB(252, 252, 252)
	if initialSettings, loadErr := settingsSvc.Get(startupCtx); loadErr == nil {
		switch model.ThemeMode(initialSettings.Theme) {
		case model.ThemeDark:
			initialWinTheme = application.Dark
			initialBackground = application.NewRGB(21, 21, 21)
		case model.ThemeLight:
			initialWinTheme = application.Light
		}
	}

	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:            "Vocabulary Board",
		Width:            service.NormalDefaultWidth,
		Height:           service.NormalDefaultHeight,
		MinWidth:         service.NormalMinWidth,
		MinHeight:        service.NormalMinHeight,
		Frameless:        true,
		BackgroundType:   application.BackgroundTypeSolid,
		BackgroundColour: initialBackground,
		URL:              "/",
		Windows: application.WindowsWindow{
			Theme:                             initialWinTheme,
			DisableFramelessWindowDecorations: false,
		},
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHiddenInset,
		},
	})

	trayWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:                       "tray-menu",
		Title:                      "Vocabulary Board Tray",
		Width:                      trayMenuWidth,
		Height:                     trayMenuHeight,
		MinWidth:                   trayMenuWidth,
		MinHeight:                  trayMenuHeight,
		MaxWidth:                   trayMenuWidth,
		MaxHeight:                  trayMenuHeight,
		Frameless:                  true,
		DisableResize:              true,
		AlwaysOnTop:                true,
		Hidden:                     true,
		HideOnEscape:               true,
		DefaultContextMenuDisabled: true,
		BackgroundType:             application.BackgroundTypeSolid,
		BackgroundColour:           initialBackground,
		URL:                        "/?view=tray-menu",
		Windows: application.WindowsWindow{
			Theme:                             initialWinTheme,
			DisableFramelessWindowDecorations: false,
			HiddenOnTaskbar:                   true,
			DisableIcon:                       true,
		},
		Mac: application.MacWindow{
			TitleBar: application.MacTitleBarHidden,
		},
	})

	host.Attach(app, mainWindow)

	var quitting atomic.Bool
	quitApp := func() {
		quitCtx, endQuit := telemetry.StartSpan(context.Background(), "app.quit", nil)
		quitting.Store(true)
		_ = vaultSvc.Lock(quitCtx)
		endQuit(nil)
		if tel != nil {
			flushCtx, cancel := context.WithTimeout(context.Background(), time.Second)
			_ = tel.ForceFlush(flushCtx)
			cancel()
		}
		app.Quit()
	}

	mainWindow.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if quitting.Load() {
			return
		}
		e.Cancel()
		telemetry.Logger().InfoContext(context.Background(), "window hidden to tray", slog.String("window", "main"))
		mainWindow.Hide()
	})
	trayWindow.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if quitting.Load() {
			return
		}
		e.Cancel()
		host.HideTrayMenu()
	})
	registerTrayDismissHook(trayWindow, host.hideTrayMenuExternal)

	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(_ *application.ApplicationEvent) {
		startedCtx, endStarted := telemetry.StartSpan(context.Background(), "app.started", nil)
		settings, loadErr := settingsSvc.Get(startedCtx)
		if loadErr != nil {
			endStarted(loadErr)
			log.Printf("load settings on startup: %v", loadErr)
			return
		}
		if regErr := host.UpdateHotkey("", settings.GlobalHotkey); regErr != nil {
			endStarted(regErr, attribute.String("hotkey", settings.GlobalHotkey))
			log.Printf("register startup hotkey %q: %v", settings.GlobalHotkey, regErr)
			settingsSvc.SetStartupHotkeyError(regErr.Error())
			app.Event.Emit("hotkey:conflict", map[string]string{
				"hotkey": settings.GlobalHotkey,
				"error":  regErr.Error(),
			})
			return
		}
		endStarted(nil, attribute.String("hotkey", settings.GlobalHotkey))
	})

	tray := app.SystemTray.New()
	tray.SetIcon(systrayLightPNG)
	tray.SetDarkModeIcon(systrayDarkPNG)
	tray.SetLabel("Vocabulary Board")
	tray.SetTooltip("Vocabulary Board")
	tray.OnClick(host.ShowWindow)
	tray.OnDoubleClick(host.ShowWindow)
	tray.OnRightClick(host.ToggleTrayMenu)

	host.AttachTray(tray, trayWindow, quitApp)
	endStartup(nil)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}

func backgroundColourForDark(isDark bool) application.RGBA {
	if isDark {
		return application.NewRGB(21, 21, 21)
	}
	return application.NewRGB(252, 252, 252)
}
