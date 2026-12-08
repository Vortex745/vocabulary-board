package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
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

	healthSvc := service.NewHealthService(cfg, session)

	app := application.New(application.Options{
		Name:        "Vocabulary Board",
		Description: "Local-first desktop prompt board with encrypted private vault",
		Services: []application.Service{
			application.NewService(healthSvc),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: false,
		},
	})

	mainWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:     "Vocabulary Board",
		Width:     1120,
		Height:    760,
		MinWidth:  840,
		MinHeight: 560,
		URL:       "/",
	})

	tray := app.SystemTray.New()
	tray.SetLabel("Vocabulary Board")

	trayMenu := app.Menu.New()
	trayMenu.Add("显示看板").OnClick(func(_ *application.Context) {
		mainWindow.Show()
		mainWindow.Focus()
	})
	trayMenu.Add("锁定私密空间").OnClick(func(_ *application.Context) {
		session.Lock()
	})
	trayMenu.AddSeparator()
	trayMenu.Add("彻底退出").OnClick(func(_ *application.Context) {
		session.Lock()
		app.Quit()
	})
	tray.SetMenu(trayMenu)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
