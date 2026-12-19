package v1

import (
	_ "embed"
	"encoding/json"
	"fmt"
)

//go:embed endpoints.json
var definitions []byte

type Endpoint struct {
	Endpoint, Method, Handler string
	Scopes                    []string
	Memory, Timeout           int
}

func Endpoints() map[string]Endpoint {
	var routes map[string]Endpoint
	if err := json.Unmarshal(definitions, &routes); err != nil {
		panic(err)
	}
	return routes
}
func (e Endpoint) Pattern() string { return fmt.Sprintf("%s %s", e.Method, e.Endpoint) }
