// Command dashboard-api exposes verified local publications to the React client.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

func active(ctx context.Context) (map[string]json.RawMessage, error) {
	data, err := os.ReadFile("out/active")
	if err != nil {
		return nil, err
	}
	path := strings.TrimSpace(string(data))
	if !filepath.IsLocal(path) || filepath.Dir(path) != "releases" || filepath.Clean(path) != path {
		return nil, fmt.Errorf("invalid release location")
	}
	root, err := os.OpenRoot(filepath.Join("out", path))
	if err != nil {
		return nil, err
	}
	defer root.Close()
	return release.Load(ctx, adapters.Files{Root: root})
}

func routes(load func(context.Context) (map[string]json.RawMessage, error)) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/releases/active", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		files, err := load(r.Context())
		if err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			fmt.Fprint(w, `{"error":"release_unavailable"}`)
			return
		}
		if err := json.NewEncoder(w).Encode(files); err != nil {
			log.Print("release response interrupted")
		}
	})
	return mux
}

func main() {
	srv := http.Server{Addr: "127.0.0.1:8080", Handler: routes(active), ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
