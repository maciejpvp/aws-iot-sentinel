// Command dashboard-api exposes verified local publications to the React client.
package main

import (
	"context"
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
	"github.com/maciejpvp/aws-iot-sentinel/internal/dashboard"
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
	var poi []byte
	if *synthetic {
		poi, err = os.ReadFile("testdata/nyc/poi.json")
		if err != nil {
			log.Fatal(err)
		}
	}
	api, err := dashboard.Workspace(files, *synthetic, store, os.Getenv("SENTINEL_SYNTHETIC_SHA256"), poi)
	if err != nil {
		log.Fatal(err)
	}
	mux := http.NewServeMux()
	if *synthetic {
		mux.Handle("/api/v1/releases/active", dashboard.Routes(func(context.Context) (map[string]json.RawMessage, error) { return files, nil }))
	} else {
		api = dashboard.Protected(api, password)
	}
	mux.Handle("/", api)
	srv := http.Server{Addr: "127.0.0.1:8080", Handler: mux, ReadHeaderTimeout: 5 * time.Second, WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
