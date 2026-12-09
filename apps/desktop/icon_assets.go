package main

import _ "embed"

//go:embed build/appicon.png
var appIconPNG []byte

//go:embed build/systray-light.png
var systrayLightPNG []byte

//go:embed build/systray-dark.png
var systrayDarkPNG []byte
