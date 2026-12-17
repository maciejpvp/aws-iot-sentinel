package adapters

import (
	"errors"
	"io/fs"
	"os"
	"strings"
	"testing"
)

func TestRootIsolation(t *testing.T) {
	dir := t.TempDir()
	root, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	if err := root.Symlink(t.TempDir(), "outside"); err != nil {
		t.Fatal(err)
	}
	store := Files{Root: root}
	for _, key := range []string{"../escape", "/absolute", "outside/escape", `a\b`} {
		if err := store.Create(t.Context(), key, strings.NewReader("data")); err == nil {
			t.Fatal("escaped file root")
		}
	}
}

func TestConditionalCreate(t *testing.T) {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer root.Close()
	store := Files{Root: root}
	results := make(chan error, 2)
	ctx := t.Context()
	for _, value := range []string{"first", "second"} {
		go func() { results <- store.Create(ctx, "control/clean.json", strings.NewReader(value)) }()
	}
	a, b := <-results, <-results
	if !(a == nil && errors.Is(b, fs.ErrExist) || b == nil && errors.Is(a, fs.ErrExist)) {
		t.Fatalf("expected one winner, got %v and %v", a, b)
	}
	data, err := root.ReadFile("control/clean.json")
	if err != nil || (string(data) != "first" && string(data) != "second") {
		t.Fatal("incomplete result")
	}
}
