package cliexecutable

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"alslime/internal/system/cliresolve"
)

// writeMuseInstall は Muse Code のインストール先フォルダーを模す（版の記録と本体）。
func writeMuseInstall(t *testing.T, dir, version string) string {
	t.Helper()
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, museVersionFileName), []byte(version+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	name := museBinaryPrefix + version
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, []byte("bin"), 0o700); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestResolveMuse_フォルダーの版の記録から本体を引く(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "muse")
	want := writeMuseInstall(t, dir, "1.4.13-R6996.1")
	got, err := Resolve(CLIMuse, dir)
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}

func TestResolveMuse_版の記録や本体が無ければ設定不備(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "muse")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	if _, err := Resolve(CLIMuse, dir); !errors.Is(err, cliresolve.ErrConfiguredPathInvalid) {
		t.Fatalf("err=%v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, museVersionFileName), []byte("9.9.9"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := Resolve(CLIMuse, dir); !errors.Is(err, cliresolve.ErrConfiguredPathInvalid) {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveMuse_設定が空なら既定のフォルダーを探す(t *testing.T) {
	base := t.TempDir()
	var installDir string
	if runtime.GOOS == "windows" {
		t.Setenv("LOCALAPPDATA", base)
		installDir = filepath.Join(base, "Programs", "muse")
	} else {
		t.Setenv("HOME", base)
		installDir = filepath.Join(base, ".local", "bin")
	}
	if _, err := Resolve(CLIMuse, ""); !errors.Is(err, cliresolve.ErrNotFound) {
		t.Fatalf("err=%v", err)
	}
	want := writeMuseInstall(t, installDir, "1.4.13-R6996.1")
	got, err := Resolve(CLIMuse, "")
	if err != nil {
		t.Fatalf("resolve: %v", err)
	}
	if got != want {
		t.Fatalf("got %q want %q", got, want)
	}
}
