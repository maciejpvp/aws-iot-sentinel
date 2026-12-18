package main

import (
	"bytes"
	"encoding/json"
	"testing"
)

func TestRenderKeepsReleaseDataInert(t *testing.T) {
	const label = "</script><script>alert(1)</script> /*STYLE*/"
	raw := json.RawMessage(`"` + label + `"`)
	page, err := render(map[string]json.RawMessage{"label": raw})
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Count(page, []byte("</script>")) != 2 || !bytes.Contains(page, script) || !bytes.Contains(page, style) {
		t.Fatal("unexpected script boundary or missing asset")
	}
	_, data, _ := bytes.Cut(page, []byte(`id="data">`))
	data, _, _ = bytes.Cut(data, []byte("</script>"))
	var got map[string]string
	if err := json.Unmarshal(data, &got); err != nil || got["label"] != label {
		t.Fatalf("release did not round trip: %v", err)
	}
}
