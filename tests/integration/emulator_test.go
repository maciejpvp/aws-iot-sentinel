//go:build emulator

package integration_test

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"

	"github.com/maciejpvp/aws-iot-sentinel/internal/adapters"
)

func TestEmulator(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	dir := os.Getenv("SENTINEL_EMULATOR_DIR")
	endpoint := os.Getenv("SENTINEL_ENDPOINT")
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Hostname() != "127.0.0.1" || u.Port() == "" ||
		endpoint != "https://127.0.0.1:"+u.Port() || dir == "" {
		t.Fatal("missing or unsafe emulator configuration")
	}
	cert, err := os.ReadFile(filepath.Join(dir, "ca.pem"))
	roots := x509.NewCertPool()
	if err != nil || !roots.AppendCertsFromPEM(cert) {
		t.Fatal("missing emulator certificate")
	}
	profile, err := config.LoadSharedConfigProfile(ctx, "default", func(o *config.LoadSharedConfigOptions) {
		o.CredentialsFiles = []string{filepath.Join(dir, "credentials")}
		o.ConfigFiles = []string{}
	})
	if err != nil || !profile.Credentials.HasKeys() {
		t.Fatal("missing emulator credentials")
	}
	creds := profile.Credentials
	// No default credential chain, environment endpoints, redirects or proxies.
	client := s3.New(s3.Options{
		Region: "us-east-1", BaseEndpoint: &endpoint, UsePathStyle: true,
		Credentials: credentials.NewStaticCredentialsProvider(creds.AccessKeyID, creds.SecretAccessKey, creds.SessionToken),
		HTTPClient: &http.Client{
			Transport:     &http.Transport{TLSClientConfig: &tls.Config{RootCAs: roots}},
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	})
	bucket := "sentinel-" + strings.ToLower(rand.Text())
	if _, err := client.CreateBucket(ctx, &s3.CreateBucketInput{Bucket: aws.String(bucket)}); err != nil {
		t.Fatal(err)
	}
	store := adapters.S3{Client: client, Bucket: bucket}
	checkStorage(t, ctx, store, func(err error) bool { var missing *types.NoSuchKey; return errors.As(err, &missing) })
}
