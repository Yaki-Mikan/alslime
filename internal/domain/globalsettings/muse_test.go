package globalsettings

import (
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/config"
	"alslime/internal/storage/globalsettings"
	"alslime/internal/storage/paths"
)

func TestMuseContributorMode_既定はOFFで真偽値のtrueだけON(t *testing.T) {
	root := t.TempDir()
	svc := New(globalsettings.New(paths.NewResolver(root)))

	// 設定ファイルが無い。
	if svc.MuseContributorMode() {
		t.Fatal("no settings must be OFF")
	}
	for _, tc := range []struct {
		name  string
		value any
		want  bool
	}{
		{"true", true, true},
		{"false", false, false},
		{"文字列のtrue", "true", false},
		{"数値", 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := svc.Update(map[string]any{MuseContributorModeKey: tc.value}); err != nil {
				t.Fatal(err)
			}
			if got := svc.MuseContributorMode(); got != tc.want {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}
}

func TestMuseContributorMode_読めない設定ファイルはOFF(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, filepath.FromSlash(config.GlobalSettingsFile))
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"museContributorMode": true`), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New(globalsettings.New(paths.NewResolver(root)))
	if svc.MuseContributorMode() {
		t.Fatal("broken settings must be OFF")
	}
}

func TestMuseResponseViaFile_既定は標準出力でfileだけファイル出力(t *testing.T) {
	root := t.TempDir()
	svc := New(globalsettings.New(paths.NewResolver(root)))

	// 設定ファイルが無い。
	if svc.MuseResponseViaFile() {
		t.Fatal("no settings must be stdout")
	}
	for _, tc := range []struct {
		name  string
		value any
		want  bool
	}{
		{"file", "file", true},
		{"stdout", "stdout", false},
		{"知らない値", "pipe", false},
		{"真偽値", true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := svc.Update(map[string]any{MuseResponseModeKey: tc.value}); err != nil {
				t.Fatal(err)
			}
			if got := svc.MuseResponseViaFile(); got != tc.want {
				t.Fatalf("got %v want %v", got, tc.want)
			}
		})
	}
}

func TestMuseResponseViaFile_読めない設定ファイルは標準出力(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, filepath.FromSlash(config.GlobalSettingsFile))
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"museResponseMode": "file"`), 0o600); err != nil {
		t.Fatal(err)
	}
	svc := New(globalsettings.New(paths.NewResolver(root)))
	if svc.MuseResponseViaFile() {
		t.Fatal("broken settings must be stdout")
	}
}
