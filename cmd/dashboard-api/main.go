// Command dashboard-api exposes verified local publications to the React client.
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"flag"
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

func active() (*os.Root, error) {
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
	return root, nil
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

func protected(api http.Handler, password string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		user, pass, ok := r.BasicAuth()
		if !ok || password == "" || user != "sentinel" || subtle.ConstantTimeCompare([]byte(password), []byte(pass)) != 1 {
			w.Header().Set("WWW-Authenticate", `Basic realm="Sentinel"`)
			http.Error(w, "authentication required", http.StatusUnauthorized)
			return
		}
		api.ServeHTTP(w, r)
	})
}

func main() {
	synthetic := flag.Bool("synthetic", false, "enable details only for the pinned local fixture")
	flag.Parse()
	password := os.Getenv("SENTINEL_PASSWORD")
	if !*synthetic && password == "" {
		log.Fatal("aggregate access requires SENTINEL_PASSWORD")
	}
	root, err := active()
	if err != nil {
		log.Fatal(err)
	}
	defer root.Close()
	store := adapters.Files{Root: root}
	files, err := release.Load(context.Background(), store)
	if err != nil {
		log.Fatal(err)
	}
	api, err := workspace(files, *synthetic, store)
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	if *synthetic {
		mux.Handle("/api/v1/releases/active", routes(func(context.Context) (map[string]json.RawMessage, error) { return files, nil }))
	} else {
		api = protected(api, password)
	}
	mux.Handle("/", api)
	srv := http.Server{Addr: "127.0.0.1:8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
