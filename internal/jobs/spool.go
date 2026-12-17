package jobs

import (
	"encoding/gob"
	"hash/fnv"
	"os"
	"time"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type sample struct {
	v1.Position
	v1.RecordRef
	AvailableMS int64
}

type fragment struct {
	day   int64
	shard uint32
}

func group(p v1.Position, shards int) fragment {
	h := fnv.New32a()
	h.Write([]byte(p.PhoneID))
	return fragment{p.MeasuredMS / (24 * time.Hour).Milliseconds(), h.Sum32() % uint32(shards)}
}

// Flush bounded batches rather than holding all days or an open file per shard.
// gob is private scratch data, never an interchange format.
type spool struct {
	dir     string
	pending map[fragment][]sample
	count   int
	chunks  map[fragment][]string
}

func (s *spool) add(f fragment, p sample) error {
	s.pending[f] = append(s.pending[f], p)
	s.count++
	if s.count >= 65536 {
		return s.flush()
	}
	return nil
}

func (s *spool) flush() error {
	for id, rows := range s.pending {
		f, err := os.CreateTemp(s.dir, "raw-*")
		if err != nil {
			return err
		}
		err = gob.NewEncoder(f).Encode(rows)
		closeErr := f.Close()
		if err != nil {
			return err
		}
		if closeErr != nil {
			return closeErr
		}
		s.chunks[id] = append(s.chunks[id], f.Name())
	}
	clear(s.pending)
	s.count = 0
	return nil
}

func (s *spool) read(id fragment) ([]sample, error) {
	var rows []sample
	for _, name := range s.chunks[id] {
		f, err := os.Open(name)
		if err != nil {
			return nil, err
		}
		var batch []sample
		err = gob.NewDecoder(f).Decode(&batch)
		f.Close()
		if err != nil {
			return nil, err
		}
		rows = append(rows, batch...)
		if err := os.Remove(name); err != nil {
			return nil, err
		}
	}
	return rows, nil
}
