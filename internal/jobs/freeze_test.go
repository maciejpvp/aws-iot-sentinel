package jobs_test

import (
	"context"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/maciejpvp/aws-iot-sentinel/configs"
	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
	"github.com/maciejpvp/aws-iot-sentinel/internal/jobs"
)

type mqttStore struct {
	adapters.Files
	objects []v1.RawObject
	active  string
	lists   int
}

func (s *mqttStore) Exists(_ context.Context, key string) (bool, error) {
	_, err := s.Root.Stat(key)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}
func (s *mqttStore) MQTT(context.Context) ([]v1.RawObject, error) {
	s.lists++
	return s.objects, nil
}
func (s *mqttStore) ActivePrefix(context.Context) (string, error) { return s.active, nil }

var morning = time.Date(2026, 3, 8, 6, 0, 0, 0, time.UTC)

func newMQTT(t *testing.T) *mqttStore {
	root, err := os.OpenRoot(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { root.Close() })
	return &mqttStore{Files: adapters.Files{Root: root}}
}

func (s *mqttStore) deliver(t *testing.T, minute int) {
	key := fmt.Sprintf("raw/positions/v1/ingest_date=2026-03-08/mqtt/%d", minute)
	at := morning.Add(time.Duration(minute) * time.Minute)
	const row = "{\"phone_id\":\"a\",\"measured_ms\":%d,\"lat_deg\":40.75,\"lon_deg\":-73.98,\"accuracy_m\":5}\n"
	data := fmt.Sprintf(row+row, morning.Add(-2*time.Hour).UnixMilli(), at.UnixMilli())
	if err := s.Create(t.Context(), key, strings.NewReader(data)); err != nil {
		t.Fatal(err)
	}
	s.objects = append(s.objects, v1.RawObject{Key: key, AvailableMS: at.UnixMilli()})
}

func (s *mqttStore) prepare(t *testing.T, minute int, execution string) jobs.Plan {
	w := v1.FreezeWindow{Cutoff: morning.Add(time.Duration(minute) * time.Minute).Format(time.RFC3339), From: "2026-03-08", Until: "2026-03-09"}
	p, err := jobs.Prepare(t.Context(), s, v1.WorkflowInput{Freeze: &w, Activate: true}, execution, "bucket", "lake", strings.Repeat("a", 32))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func TestFreeze(t *testing.T) {
	s := newMQTT(t)
	s.deliver(t, 15)
	if p := s.prepare(t, 14, "empty"); !p.Skip || len(p.SQL) != 0 {
		t.Fatal("empty window started work")
	}
	p := s.prepare(t, 15, "first")
	if p.Skip || p.Date != "2026-03-08" || len(p.SQL) == 0 || !p.Activate {
		t.Fatal("missing release")
	}
	s.deliver(t, 16)
	if retry := s.prepare(t, 15, "first"); retry.Job != p.Job || retry.Skip {
		t.Fatal("lost response changed input")
	}
	if !s.prepare(t, 15, "duplicate").Skip || s.lists != 2 {
		t.Fatal("duplicate relisted or started work")
	}
	clean := jobs.CleanJob{Input: s, Output: s, Rules: configs.Baseline(), Shards: 1}
	result, err := clean.Run(t.Context(), p.Job)
	if err != nil || result.RawRows != 1 || result.CleanRows != 1 {
		t.Fatal(result.RawRows, err)
	}
	s.active = p.Release
	next := s.prepare(t, 30, "correction")
	if next.Skip || next.Expected != p.Release || next.IDs.Release == p.IDs.Release {
		t.Fatal("missed correction")
	}
	result, err = clean.Run(t.Context(), next.Job)
	if err != nil || result.CleanRows != 2 {
		t.Fatal(result.CleanRows, err)
	}
	s.active = next.Release
	if !s.prepare(t, 45, "unchanged").Skip {
		t.Fatal("repeated active input")
	}
}

func TestFreezeActivationAfterPreview(t *testing.T) {
	s := newMQTT(t)
	s.deliver(t, 1)
	w := v1.FreezeWindow{Cutoff: morning.Add(15 * time.Minute).Format(time.RFC3339), From: "2026-03-08", Until: "2026-03-09"}
	preview, err := jobs.Prepare(t.Context(), s, v1.WorkflowInput{Freeze: &w}, "preview", "bucket", "lake", strings.Repeat("b", 32))
	if err != nil || preview.Skip || preview.Activate {
		t.Fatal("invalid preview", err)
	}
	p := s.prepare(t, 15, "publish")
	if p.Skip || !p.Activate || p.Job != preview.Job || !s.prepare(t, 15, "duplicate").Skip {
		t.Fatal("expected exactly one activation plan for the same frozen input")
	}
}

func TestScheduleIntervals(t *testing.T) {
	for _, interval := range []int{15, 60} {
		s := newMQTT(t)
		for _, minute := range []int{5, 17, 18, 55} {
			s.deliver(t, minute)
		}
		runs, delay := 0, 0
		for minute := interval; minute <= 60; minute += interval {
			cutoff := morning.Add(time.Duration(minute) * time.Minute).Format(time.RFC3339)
			in := v1.WorkflowInput{Freeze: &v1.FreezeWindow{Cutoff: cutoff}, Activate: true}
			p, err := jobs.Prepare(t.Context(), s, in, fmt.Sprint(minute), "bucket", "lake", strings.Repeat("b", 32))
			if err != nil {
				t.Fatal(err)
			}
			if !p.Skip {
				runs++
				s.active = p.Release
			}
			for _, o := range s.objects {
				received := int(time.UnixMilli(o.AvailableMS).Sub(morning) / time.Minute)
				if received <= minute && received > minute-interval {
					delay += minute - received
				}
			}
		}
		t.Logf("%d min: %d triggers, %d analyses, mean wait %.2f min", interval, s.lists, runs, float64(delay)/float64(len(s.objects)))
		if interval == 15 && (runs != 3 || delay != 40) || interval == 60 && (runs != 1 || delay != 145) {
			t.Fatal("unexpected schedule cost or delay")
		}
	}
}

func TestFreezeGuards(t *testing.T) {
	s := newMQTT(t)
	w := v1.FreezeWindow{Cutoff: morning.Format(time.RFC3339)}
	for _, in := range []v1.WorkflowInput{
		{Freeze: &v1.FreezeWindow{Cutoff: "invalid"}},
		{Freeze: &v1.FreezeWindow{Cutoff: w.Cutoff, From: "2026-03-08"}},
		{Freeze: &v1.FreezeWindow{Cutoff: "2026-03-09T03:59:59Z", From: "2026-03-08", Until: "2026-03-10"}},
		{Freeze: &w, Job: "control/r01/duplicate-job.json"},
		{Freeze: &w, Expected: "untrusted"},
	} {
		if _, err := jobs.Prepare(t.Context(), s, in, "test", "bucket", "lake", strings.Repeat("c", 32)); !errors.Is(err, jobs.ErrInvalid) {
			t.Fatal(err)
		}
	}
	if s.lists != 0 {
		t.Fatal("listed before validation")
	}
	s.deliver(t, 1)
	p := s.prepare(t, 15, "first")
	key := s.objects[0].Key
	data, err := s.Root.ReadFile(key)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Root.WriteFile(key, append(data, data...), 0600); err != nil {
		t.Fatal(err)
	}
	clean := jobs.CleanJob{Input: s, Output: s, Rules: configs.Baseline(), Shards: 1}
	if _, err = clean.Run(t.Context(), p.Job); !errors.Is(err, jobs.ErrInvalid) {
		t.Fatal("accepted changed raw", err)
	}
}

func TestFreezePreservesRejections(t *testing.T) {
	s := newMQTT(t)
	s.deliver(t, 1)
	key := s.objects[0].Key
	data, err := s.Root.ReadFile(key)
	if err != nil {
		t.Fatal(err)
	}
	if err = s.Root.WriteFile(key, append(data, "bad\n"...), 0600); err != nil {
		t.Fatal(err)
	}
	p := s.prepare(t, 15, "partial")
	clean := jobs.CleanJob{Input: s, Output: s, Rules: configs.Baseline(), Shards: 1}
	m, err := clean.Run(t.Context(), p.Job)
	if err != nil || m.RawRows != 2 || m.CleanRows != 1 || m.Rejected != 1 {
		t.Fatal("unexpected clipped balance", err)
	}
	report, err := s.Root.ReadFile("control/mqtt/" + p.IDs.Release + "/prepare/validation/0-3/quarantine.json")
	var q v1.Quarantine
	if err != nil || json.Unmarshal(report, &q) != nil || len(q.Records) != 1 || q.Records[0].Line != 3 {
		t.Fatal("lost original line number", err)
	}
}
