// Command dashboard packages a verified release into one portable offline file.
package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"html"
	"os"
	"path/filepath"
	"strings"

	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

//go:embed index.html
var page string

//go:embed LICENSE-Laytrace
var notice string

func main() {
	if err := build(); err != nil {
		fmt.Fprintln(os.Stderr, "dashboard:", err)
		os.Exit(1)
	}
}

func build() error {
	active, err := os.ReadFile("out/active")
	if err != nil {
		return err
	}
	path := strings.TrimSpace(string(active))
	if !filepath.IsLocal(path) || filepath.Dir(path) != "releases" {
		return fmt.Errorf("invalid release location")
	}
	root, err := os.OpenRoot(filepath.Join("out", path))
	if err != nil {
		return err
	}
	defer root.Close()
	files, err := release.Load(context.Background(), adapters.Files{Root: root})
	if err != nil {
		return err
	}
	script, err := os.ReadFile("dashboard/dist/viewer.js")
	if err != nil {
		return err
	}
	style, err := os.ReadFile("dashboard/dist/viewer.css")
	if err != nil {
		return err
	}
	licenses, err := os.ReadFile("dashboard/dist/licenses.md")
	if err != nil {
		return err
	}
	html, err := render(files, script, style, string(licenses))
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp("out", ".dashboard-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(html)
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err = os.Rename(tmp.Name(), "out/sentinel.html"); err != nil {
		return err
	}
	fmt.Printf("Verified %d release files. Open out/sentinel.html\n", len(files))
	return nil
}

func render(files map[string]json.RawMessage, script, style []byte, licenses string) ([]byte, error) {
	// Marshal escapes HTML-sensitive characters, including script terminators.
	payload, err := json.Marshal(files)
	if err != nil {
		return nil, err
	}
	// Replace template slots in a single pass so assets cannot introduce new slots.
	rendered := strings.NewReplacer(
		"/*LICENSES*/", html.EscapeString(notice+"\n"+licenses),
		"/*STYLE*/", string(style),
		"/*SCRIPT*/", string(script),
		"/*DATA*/", string(payload),
	).Replace(page)
	return []byte(rendered), nil
}
