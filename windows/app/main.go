// Fast Fleet as a Windows app: runs the server out of sight and shows its pages in a window. See "The Windows app" in README.md.
// What only Windows can do is in windows.go.
package main

import (
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

const (
	port = "4320"
	home = "http://localhost:" + port + "/"
)

// server is one run of server.ts. It stops, after saving, when its input closes: also when this app crashes.
type server struct {
	cmd     *exec.Cmd
	input   io.Closer
	started time.Time
	done    chan struct{}
}

func (s *server) running() bool {
	select {
	case <-s.done:
		return false
	default:
		return true
	}
}

func (s *server) stop() {
	s.input.Close()
	select {
	case <-s.done:
	case <-time.After(30 * time.Second):
		s.cmd.Process.Kill()
		<-s.done
	}
}

func startServer(files, records, logPath string) (*server, error) {
	if err := os.MkdirAll(filepath.Dir(records), 0o700); err != nil {
		return nil, err
	}
	log, err := os.Create(logPath) // only the last run is kept
	if err != nil {
		return nil, err
	}
	defer log.Close() // the server has its own hold on it
	cmd := exec.Command(filepath.Join(files, "node.exe"), filepath.Join(files, "app", "server.ts"))
	cmd.Env = append(os.Environ(), "PORT="+port, "FAST_FLEET_DATA="+records, "FAST_FLEET_SETUP=1", "FAST_FLEET_WINDOW=1")
	cmd.Stdout, cmd.Stderr = log, log
	hide(cmd)
	input, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	s := &server{cmd, input, time.Now(), make(chan struct{})}
	go func() { cmd.Wait(); close(s.done) }()
	return s, nil
}

func portTaken() bool {
	c, err := net.DialTimeout("tcp", "127.0.0.1:"+port, time.Second)
	if err != nil {
		return false
	}
	c.Close()
	return true
}

// answers waits until the server says anything. Until the records are open it says "Starting", and that page reloads itself.
func (s *server) answers() bool {
	client := http.Client{Timeout: 5 * time.Second}
	for s.running() {
		if res, err := client.Get("http://127.0.0.1:" + port + "/login"); err == nil {
			res.Body.Close()
			return true
		}
		time.Sleep(200 * time.Millisecond)
	}
	return false
}

// lastWords is the end of what the server said, for the message when it cannot start.
func lastWords(logPath string) string {
	b, _ := os.ReadFile(logPath)
	text := []rune(strings.TrimSpace(string(b)))
	if len(text) > 900 {
		text = text[len(text)-900:]
	}
	return string(text)
}

func main() {
	again, first := onlyOne()
	if !first {
		return // the one already running shows its window
	}
	exe, err := os.Executable()
	if err != nil {
		say(err.Error())
		return
	}
	files, local := filepath.Join(filepath.Dir(exe), "files"), os.Getenv("LOCALAPPDATA")
	if _, err := os.Stat(filepath.Join(files, "node.exe")); err != nil {
		say("Extract the zip file first: right-click it and choose \"Extract All\". Then open Fast Fleet from the new folder.")
		return
	}
	if local == "" {
		say("Windows did not say where to keep the records.")
		return
	}
	place := filepath.Join(local, "Fast Fleet")
	records, logPath := filepath.Join(place, "db"), filepath.Join(place, "log.txt")

	start := func() *server {
		for {
			why := ""
			if portTaken() {
				why = "An older Fast Fleet may still be open. Close its black window, or restart the computer."
			} else if s, err := startServer(files, records, logPath); err != nil {
				why = err.Error()
			} else if s.answers() {
				return s
			} else {
				why = lastWords(logPath)
			}
			if !tryAgain("Fast Fleet could not start.\n\n" + why) {
				return nil
			}
		}
	}
	s := start()
	if s == nil {
		return
	}
	closed := make(chan struct{})
	show := func() {
		wait := openWindow(home, filepath.Join(place, "window"))
		if wait == nil {
			return
		}
		go func() {
			opened := time.Now()
			wait()
			// One that ends at once only passed the page to a window already open.
			if time.Since(opened) > 3*time.Second {
				closed <- struct{}{}
			}
		}()
	}
	show()
	for {
		select {
		case <-again:
			show()
		case <-closed:
			if !keepRunning() {
				s.stop()
				return
			}
		case <-s.done:
			// One that ran for a while is started again, so the readings go on. One that cannot start would only fail again.
			if time.Since(s.started) < time.Minute && !tryAgain("Fast Fleet could not start.\n\n"+lastWords(logPath)) {
				return
			}
			if s = start(); s == nil {
				return
			}
		}
	}
}
