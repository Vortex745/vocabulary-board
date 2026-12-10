//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"github.com/wailsapp/wails/v3/pkg/w32"
)

const singleInstanceTestHelperEnv = "VOCABULARY_BOARD_TEST_WAKE_ID"

func TestSingleInstanceHelperProcess(t *testing.T) {
	id := os.Getenv(singleInstanceTestHelperEnv)
	if id == "" {
		return
	}
	if !wakeExistingInstance(id) {
		t.Fatalf("wakeExistingInstance(%q) = false, want true", id)
	}
}

func TestWakeExistingInstanceCrossProcess(t *testing.T) {
	if wakeExistingInstance("") {
		t.Fatal("wakeExistingInstance(\"\") = true, want false")
	}

	uniqueID := fmt.Sprintf("vb-test-si-%d-%d", os.Getpid(), time.Now().UnixNano())
	if wakeExistingInstance(uniqueID) {
		t.Fatalf("wakeExistingInstance(%q) = true before host window exists", uniqueID)
	}

	received := make(chan string, 1)
	ready := make(chan w32.HWND, 1)
	done := make(chan struct{})

	go func() {
		runtime.LockOSThread()
		defer runtime.UnlockOSThread()
		defer close(done)

		id := "wails-app-" + uniqueID
		className := w32.MustStringToUTF16Ptr(id + "-sic")
		windowName := w32.MustStringToUTF16Ptr(id + "-siw")

		cb := syscall.NewCallback(func(hwnd w32.HWND, msg uint32, wParam, lParam uintptr) uintptr {
			if msg == w32.WM_COPYDATA && lParam != 0 {
				cds := (*w32.COPYDATASTRUCT)(*(*unsafe.Pointer)(unsafe.Pointer(&lParam)))
				if cds.DwData == w32.WMCOPYDATA_SINGLE_INSTANCE_DATA && cds.LpData != 0 {
					payload := w32.UTF16PtrToString((*uint16)(*(*unsafe.Pointer)(unsafe.Pointer(&cds.LpData))))
					select {
					case received <- payload:
					default:
					}
					w32.PostQuitMessage(0)
				}
				return 0
			}
			return w32.DefWindowProc(hwnd, msg, wParam, lParam)
		})

		var wc w32.WNDCLASSEX
		wc.Size = uint32(unsafe.Sizeof(wc))
		wc.WndProc = cb
		wc.Instance = w32.GetModuleHandle("")
		wc.ClassName = className
		w32.RegisterClassEx(&wc)

		hwnd := w32.CreateWindowEx(
			0, className, windowName, 0,
			0, 0, 0, 0,
			w32.HWND_MESSAGE, 0, wc.Instance, nil,
		)
		ready <- hwnd
		if hwnd == 0 {
			return
		}
		defer w32.DestroyWindow(hwnd)

		var msg w32.MSG
		for w32.GetMessage(&msg, 0, 0, 0) > 0 {
			w32.TranslateMessage(&msg)
			w32.DispatchMessage(&msg)
		}
	}()

	hwnd := <-ready
	if hwnd == 0 {
		t.Fatal("failed to create test single-instance message window")
	}

	cmd := exec.Command(os.Args[0], "-test.run=^TestSingleInstanceHelperProcess$")
	cmd.Env = append(os.Environ(), singleInstanceTestHelperEnv+"="+uniqueID)
	if out, err := cmd.CombinedOutput(); err != nil {
		w32.PostMessage(hwnd, w32.WM_QUIT, 0, 0)
		<-done
		t.Fatalf("child wake process failed: %v\n%s", err, out)
	}

	select {
	case payload := <-received:
		if payload != "{}" {
			t.Fatalf("received WM_COPYDATA payload = %q, want %q", payload, "{}")
		}
	case <-time.After(3 * time.Second):
		w32.PostMessage(hwnd, w32.WM_QUIT, 0, 0)
		<-done
		t.Fatal("timed out waiting for cross-process WM_COPYDATA wake signal")
	}
	<-done
}
