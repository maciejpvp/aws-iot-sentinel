package dashboard

import (
	"bytes"
	"context"
	"encoding/gob"
	"encoding/json"
	"io"
	"slices"

	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
	"github.com/maciejpvp/aws-iot-sentinel/internal/population"
	"github.com/maciejpvp/aws-iot-sentinel/internal/release"
)

func (doc Snapshot) aggregate() Snapshot {
	var m struct {
		Timezone string `json:"timezone"`
	}
	json.Unmarshal(doc.Files["manifest.json"], &m)
	manifest, _ := json.Marshal(map[string]any{"timezone": m.Timezone, "days": []any{struct{}{}}})
	doc.Files = map[string]json.RawMessage{"district.geojson": doc.Files["district.geojson"], "manifest.json": manifest}
	doc.Devices = nil
	doc.Discovery = nil
	doc.View.Tracks = nil
	doc.View.Index = nil
	doc.View.Groups = slices.DeleteFunc(slices.Clone(doc.View.Groups), func(g population.PopulationGroup) bool { return g.Count < population.Minimum })
	for i := range doc.View.Groups {
		g := &doc.View.Groups[i]
		g.Members = nil
		g.DX = 0
		g.DY = 0
	}
	return doc
}

// Materialize keeps the large JSON decode and manifest walk off the request path.
// Gob is a private cache tied to this worker and Lambda build.
func Materialize(ctx context.Context, store interface {
	jobs.Source
	jobs.Destination
}) error {
	files, err := release.Load(ctx, store)
	if err != nil {
		return err
	}
	doc, err := Decode(files)
	if err != nil {
		return err
	}
	return doc.save(ctx, store)
}

func (doc Snapshot) save(ctx context.Context, dst jobs.Destination) error {
	write := func(key string, value Snapshot) error {
		var b bytes.Buffer
		if err := gob.NewEncoder(&b).Encode(value); err != nil {
			return err
		}
		if b.Len() > 512<<20 {
			return jobs.ErrInvalid
		}
		return dst.Create(ctx, key, bytes.NewReader(b.Bytes()))
	}
	if len(doc.View.Tracks) > 0 {
		if err := write("devices.v1.gob", doc); err != nil {
			return err
		}
	}
	return write("aggregate.v1.gob", doc.aggregate())
}

func Read(ctx context.Context, src jobs.Source, details bool) (Snapshot, error) {
	key := "aggregate.v1.gob"
	if details {
		key = "devices.v1.gob"
	}
	var doc Snapshot
	f, err := src.Open(ctx, key)
	if err != nil {
		return doc, err
	}
	defer f.Close()
	err = gob.NewDecoder(io.LimitReader(f, 512<<20)).Decode(&doc)
	return doc, err
}
