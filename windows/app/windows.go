package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

var (
	user32      = syscall.NewLazyDLL("user32.dll")
	kernel32    = syscall.NewLazyDLL("kernel32.dll")
	messageBox  = user32.NewProc("MessageBoxW")
	createEvent = kernel32.NewProc("CreateEventW")
	setEvent    = kernel32.NewProc("SetEvent")
)

const (
	okOnly, yesNo, retryCancel = 0x0, 0x4, 0x5
	warning, question          = 0x30, 0x20
	inFront                    = 0x10000 | 0x40000 // MB_SETFOREGROUND | MB_TOPMOST
	answerRetry, answerNo      = 4, 7
	noConsole                  = 0x08000000 // CREATE_NO_WINDOW
)

func ask(text string, kind uintptr) uintptr {
	t, err := syscall.UTF16PtrFromString(text)
	if err != nil {
		t, _ = syscall.UTF16PtrFromString("Fast Fleet could not start.")
	}
	title, _ := syscall.UTF16PtrFromString("Fast Fleet")
	answer, _, _ := messageBox.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(title)), kind|inFront)
	return answer
}
func say(text string)           { ask(text, okOnly|warning) }
func tryAgain(text string) bool { return ask(text, retryCancel|warning) == answerRetry }
func keepRunning() bool {
	return ask("Keep reading fuel while the window is closed?", yesNo|question) != answerNo
}

func hide(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: noConsole}
}

// onlyOne says whether this is the only copy running. A second one wakes the first through `again`, and should end.
func onlyOne() (again chan struct{}, first bool) {
	name, _ := syscall.UTF16PtrFromString(`Local\FastFleetShowWindow`)
	event, _, err := createEvent.Call(0, 0, 0, uintptr(unsafe.Pointer(name)))
	again = make(chan struct{})
	if event == 0 {
		return again, true
	}
	if err == syscall.ERROR_ALREADY_EXISTS {
		setEvent.Call(event)
		return again, false
	}
	go func() {
		for {
			if got, _ := syscall.WaitForSingleObject(syscall.Handle(event), syscall.INFINITE); got != syscall.WAIT_OBJECT_0 {
				return
			}
			again <- struct{}{}
		}
	}()
	return again, true
}

// openWindow shows the page in a window without tabs or an address bar, drawn by Edge, which every Windows has, or else Chrome.
// Its own profile folder keeps it apart from the owner's browsing. The result waits until the window closes; nil if that cannot be known.
func openWindow(url, profile string) func() {
	for _, browser := range []string{`Microsoft\Edge\Application\msedge.exe`, `Google\Chrome\Application\chrome.exe`} {
		for _, base := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
			path := filepath.Join(os.Getenv(base), browser)
			if _, err := os.Stat(path); os.Getenv(base) == "" || err != nil {
				continue
			}
			cmd := exec.Command(path, "--app="+url, "--user-data-dir="+profile, "--window-size=1180,820",
				"--no-first-run", "--no-default-browser-check", "--disable-background-mode")
			if cmd.Start() == nil {
				return func() { cmd.Wait() }
			}
		}
	}
	if exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start() != nil {
		say("Open " + url + " in a browser.")
	}
	return nil
}
