package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json/v2"
	"fmt"
	"slices"
	"strings"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type FreezeStore interface {
	Source
	Destination
	Exists(context.Context, string) (bool, error)
	MQTT(context.Context) ([]v1.RawObject, error)
	ActivePrefix(context.Context) (string, error)
}

type snapshot struct {
	Window                     v1.FreezeWindow
	Execution, Expected, Rules string
	Manifest                   v1.InputManifest
}

const frozen = "control/mqtt/frozen/"

// Prepare keeps the first successful snapshot even if Lambda loses its response.
func Prepare(ctx context.Context, store FreezeStore, in v1.WorkflowInput, execution, bucket, db, id string) (Plan, error) {
	if in.Freeze == nil {
		return PlanRelease(ctx, store, in, bucket, db, id)
	}
	if in.Job != "" || in.Expected != "" {
		return Plan{}, ErrInvalid
	}
	snap, err := freeze(ctx, store, *in.Freeze, in.Activate, execution, configs.Baseline())
	if err != nil {
		return Plan{}, err
	}
	w := snap.Window
	if snap.Execution != execution || len(snap.Manifest.Objects) == 0 {
		return Plan{Skip: true}, nil
	}
	data, err := json.Marshal(snap.Manifest)
	if err != nil {
		return Plan{}, err
	}
	if _, err = v1.DecodeManifest(data); err != nil {
		return Plan{}, ErrInvalid
	}
	release := fmt.Sprintf("%x", sha256.Sum256(append(data, []byte(w.From+"/"+w.Until+"/"+snap.Rules)...)))
	if strings.HasSuffix(snap.Expected, "/published/mqtt/"+release+"/") {
		return Plan{Skip: true}, nil
	}
	base := frozen + release + "/"
	req := v1.CleanRequest{
		SchemaVersion: 1, RunID: "mqtt", ReleaseID: release, AttemptID: "prepare",
		InputManifest: base + "input.json", RulesVersion: snap.Rules,
		FromLocalDate: w.From, UntilLocalDate: w.Until,
	}
	in.Job, in.Expected, in.Freeze = base+"job.json", snap.Expected, nil
	if err = writeFrozen(ctx, store, req.InputManifest, data); err != nil {
		return Plan{}, err
	}
	job, err := json.Marshal(req)
	if err != nil {
		return Plan{}, err
	}
	if err = writeFrozen(ctx, store, in.Job, job); err != nil {
		return Plan{}, err
	}
	return PlanRelease(ctx, store, in, bucket, db, id)
}

func freeze(ctx context.Context, store FreezeStore, w v1.FreezeWindow, activate bool, execution string, rules configs.CleanRules) (snapshot, error) {
	cutoff, err := time.Parse(time.RFC3339, w.Cutoff)
	if err != nil || cutoff.UnixMilli() < 1e12 || cutoff.UnixMilli() >= 1e13 || execution == "" {
		return snapshot{}, ErrInvalid
	}
	loc, err := time.LoadLocation(rules.Timezone)
	if err != nil {
		return snapshot{}, err
	}
	w.Cutoff = cutoff.UTC().Format(time.RFC3339Nano)
	day := cutoff.In(loc)
	maxUntil := day.AddDate(0, 0, 1).Format(time.DateOnly)
	if w.From == "" && w.Until == "" {
		w.From = day.AddDate(0, 0, -28).Format(time.DateOnly)
		w.Until = maxUntil
	}
	start, e1 := time.ParseInLocation(time.DateOnly, w.From, loc)
	end, e2 := time.ParseInLocation(time.DateOnly, w.Until, loc)
	if e1 != nil || e2 != nil || !start.Before(end) || w.Until > maxUntil {
		return snapshot{}, ErrInvalid
	}
	trigger := fmt.Sprintf("%s/%s/%s/%t", w.Cutoff, w.From, w.Until, activate)
	key := fmt.Sprintf("%striggers/%x.json", frozen, sha256.Sum256([]byte(trigger)))
	exists, err := store.Exists(ctx, key)
	if err != nil {
		return snapshot{}, err
	}
	if !exists {
		snap := snapshot{
			Window: w, Execution: execution, Rules: rules.Version,
			Manifest: v1.InputManifest{SchemaVersion: 1, RunID: "mqtt", Source: "mqtt", Timezone: rules.Timezone},
		}
		snap.Expected, err = store.ActivePrefix(ctx)
		if err != nil {
			return snapshot{}, err
		}
		// shortcut: rescan small dev inputs, index immutable objects before exceeding the Lambda timeout.
		objects, err := store.MQTT(ctx)
		if err != nil {
			return snapshot{}, err
		}
		slices.SortFunc(objects, func(a, b v1.RawObject) int { return strings.Compare(a.Key, b.Key) })
		window := rawWindow{start.UnixMilli(), end.UnixMilli(), true}
		for _, obj := range objects {
			if obj.AvailableMS < window.start || obj.AvailableMS > cutoff.UnixMilli() {
				continue
			}
			included := false
			obj.SHA256, err = window.scan(ctx, store, obj, func(v1.Position, int, bool) error { included = true; return nil })
			if err != nil {
				return snapshot{}, err
			}
			if included {
				snap.Manifest.Objects = append(snap.Manifest.Objects, obj)
			}
		}
		data, err := json.Marshal(snap)
		if err != nil {
			return snapshot{}, err
		}
		if len(data) > 16<<20 {
			return snapshot{}, ErrInvalid
		}
		if err = store.Create(ctx, key, bytes.NewReader(data)); err == nil {
			return snap, nil
		}
	}
	// A concurrent execution may have won the conditional write.
	data, err := readControl(ctx, store, key)
	if err != nil {
		return snapshot{}, err
	}
	var snap snapshot
	if json.Unmarshal(data, &snap, json.RejectUnknownMembers(true)) != nil || snap.Window != w || snap.Execution == "" || snap.Rules != rules.Version || snap.Manifest.Source != "mqtt" || snap.Manifest.RunID != "mqtt" || snap.Manifest.Timezone != rules.Timezone {
		return snapshot{}, ErrConflict
	}
	return snap, nil
}

func writeFrozen(ctx context.Context, store FreezeStore, key string, data []byte) error {
	if err := store.Create(ctx, key, bytes.NewReader(data)); err != nil {
		saved, e := readControl(ctx, store, key)
		if e != nil {
			return err
		}
		if !bytes.Equal(saved, data) {
			return ErrConflict
		}
	}
	return nil
}
