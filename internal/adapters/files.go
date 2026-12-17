package adapters

import (
	"context"
	"crypto/rand"
	"io"
	"io/fs"
	"os"
	"path"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

type Files struct{ Root *os.Root }

func (s Files) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	if !v1.ValidObjectKey(key) {
		return nil, fs.ErrInvalid
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return s.Root.Open(key)
}

// Create publishes a complete file atomically, without replacing an earlier result.
func (s Files) Create(ctx context.Context, key string, body io.ReadSeeker) error {
	if !v1.ValidObjectKey(key) {
		return fs.ErrInvalid
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	dir := path.Dir(key)
	if err := s.Root.MkdirAll(dir, 0700); err != nil {
		return err
	}
	tmp := path.Join(dir, ".pending-"+rand.Text())
	f, err := s.Root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer s.Root.Remove(tmp)
	_, err = io.Copy(f, body)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return s.Root.Link(tmp, key)
}
