package main

import (
	"context"
	"embed"
	"log"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/icons"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
	"vocabulary-board/desktop/internal/service"
)

//go:embed all:frontend/dist
var assets embed.FS

func main() {
	cfg, err := config.Resolve()
	if err != nil {
		log.Fatalf("resolve config: %v", err)
	}

	store, err := repo.Open(cfg.DBPath)
	if err != nil {
		log.Fatalf("open sqlite store: %v", err)
	}
	defer func() {
		if closeErr := store.Close(); closeErr != nil {
			log.Printf("close sqlite store: %v", closeErr)
		}
	}()

	session, err := crypto.NewVaultSession()
	if err != nil {
		log.Fatalf("init vault session: %v", err)
	}
	defer session.Lock()

	host := newWailsHost()
	categoryRepo := repo.NewCategoryRepo(store)
	tagRepo := repo.NewTagRepo(store)
	promptRepo := repo.NewPromptRepo(store)
	settingsRepo := repo.NewSettingsRepo(store)
	vaultRepo := repo.NewVaultRepo(store)

	settingsSvc := service.NewSettingsService(cfg, settingsRepo, host)
	categorySvc := service.NewCategoryService(categoryRepo, session)
	tagSvc := service.NewTagService(tagRepo, promptRepo, session)
	promptSvc := service.NewPromptService(promptRepo, categoryRepo, tagRepo, settingsSvc, session, host)
	vaultSvc := service.NewVaultService(vaultRepo, session, host)
	windowSvc := service.NewWindowService(host)

	app := application.New(application.Options{
		Name:        "Vocabulary Board",
		Description: "Local-first desktop prompt board with encrypted private vault",
		Icon:        icons.ApplicationLightMode256,
		Services: []application.Service{
			application.NewService(categorySvc),
			application.NewService(tagSvc),
			application.NewService(promptSvc),
			application.NewService(vaultSvc),
			application.NewService(settingsSvc),
			application.NewService(windowSvc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
	})

	initialWinTheme := application.SystemDefault
	initialBackground := application.NewRGB(252, 252, 252)
	if initialSettings, loadErr := settingsSvc.Get(context.Background()); loadErr == nil {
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

	host.Attach(app, mainWindow)

	var quitting atomic.Bool
	mainWindow.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if quitting.Load() {
			return
		}
		e.Cancel()
		mainWindow.Hide()
	})

	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(_ *application.ApplicationEvent) {
		settings, loadErr := settingsSvc.Get(context.Background())
		if loadErr != nil {
			log.Printf("load settings on startup: %v", loadErr)
			return
		}
		if regErr := host.UpdateHotkey("", settings.GlobalHotkey); regErr != nil {
			log.Printf("register startup hotkey %q: %v", settings.GlobalHotkey, regErr)
			settingsSvc.SetStartupHotkeyError(regErr.Error())
			app.Event.Emit("hotkey:conflict", map[string]string{
				"hotkey": settings.GlobalHotkey,
				"error":  regErr.Error(),
			})
		}
	})

	tray := app.SystemTray.New()
	tray.SetIcon(icons.SystrayLight)
	tray.SetDarkModeIcon(icons.SystrayDark)
	tray.SetLabel("Vocabulary Board")
	tray.SetTooltip("Vocabulary Board")
	tray.OnClick(host.ShowWindow)
	tray.OnDoubleClick(host.ShowWindow)

	trayMenu := app.Menu.New()
	trayMenu.Add("显示看板").OnClick(func(_ *application.Context) {
		host.ShowWindow()
	})
	trayMenu.Add("切换看板模式").OnClick(func(_ *application.Context) {
		host.EmitToggleBoardMode()
	})
	trayMenu.Add("锁定私密空间").OnClick(func(_ *application.Context) {
		_ = vaultSvc.Lock(context.Background())
	})
	trayMenu.AddSeparator()
	trayMenu.Add("彻底退出").OnClick(func(_ *application.Context) {
		quitting.Store(true)
		_ = vaultSvc.Lock(context.Background())
		app.Quit()
	})
	tray.SetMenu(trayMenu)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
