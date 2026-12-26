// Package telemetry reads Raw telemetry independently of its storage adapter.
package telemetry

import (
	"bufio"
	"bytes"
	"errors"
	"fmt"
	"io"

	v1 "github.com/maciejpvp/aws-iot-sentinel/contracts/v1"
)

var ErrInvalid = errors.New("invalid NDJSON")

// Bound memory even if a damaged object contains no line breaks.
const maxRecordBytes = 128 * 1024

// ReadRaw streams a non-empty NDJSON object. Every record must end with LF.
func ReadRaw(r io.Reader, consume func(v1.Position) error) error {
	return ScanRaw(r, func(p v1.Position, _ int, err error) error {
		if err != nil {
			return err
		}
		return consume(p)
	})
}

// ScanRaw lets Clean quarantine individual decoding failures. Framing errors remain fatal.
func ScanRaw(r io.Reader, consume func(v1.Position, int, error) error) error {
	reader := bufio.NewReaderSize(r, maxRecordBytes+1)
	for n := 1; ; n++ {
		line, err := reader.ReadSlice('\n')
		if err == bufio.ErrBufferFull {
			return fmt.Errorf("%w: record %d: size limit exceeded", ErrInvalid, n)
		}
		if err == io.EOF {
			switch {
			case len(line) > 0:
				return fmt.Errorf("%w: record %d: missing final LF", ErrInvalid, n)
			case n == 1:
				return fmt.Errorf("%w: empty raw object", ErrInvalid)
			default:
				return nil
			}
		}
		if err != nil {
			return fmt.Errorf("read record %d: %w", n, err)
		}
		if bytes.ContainsRune(line, '\r') {
			return fmt.Errorf("%w: record %d: unexpected CR", ErrInvalid, n)
		}
		p, err := v1.DecodePosition(line)
		if err != nil {
			err = fmt.Errorf("%w: record %d: %w", ErrInvalid, n, err)
		}
		if err := consume(p, n, err); err != nil {
			return err
		}
	}
}
