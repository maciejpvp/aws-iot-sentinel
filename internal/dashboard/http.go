package dashboard

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"log"
	"net/http"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

func Routes(load func(context.Context) (map[string]json.RawMessage, error)) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc(v1.Endpoints()["active"].Pattern(), func(w http.ResponseWriter, r *http.Request) {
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

func Protected(api http.Handler, password string) http.Handler {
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
