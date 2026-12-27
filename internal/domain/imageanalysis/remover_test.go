package imageanalysis

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/config"
	"alslime/internal/storage/paths"
)

func TestRemover_DeleteSession(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, filepath.FromSlash(config.ImageAnalysisDir))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	target := filepath.Join(dir, "session-1.json")
	other := filepath.Join(dir, "session-2.json")
	for _, path := range []string{target, other} {
		if err := os.WriteFile(path, []byte(`{}`), 0o644); err != nil {
			t.Fatalf("WriteFile failed: %v", err)
		}
	}
	remover := New(paths.NewResolver(root))

	if err := remover.DeleteSession("session-1"); err != nil {
		t.Fatalf("DeleteSession failed: %v", err)
	}
	if _, err := os.Stat(target); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("保持ファイルが残っている: %v", err)
	}
	if _, err := os.Stat(other); err != nil {
		t.Fatalf("別セッションの保持ファイルまで消えた: %v", err)
	}
	// ファイルが無くても成功する。
	if err := remover.DeleteSession("session-1"); err != nil {
		t.Fatalf("DeleteSession (absent) failed: %v", err)
	}
	// 不正なセッションIDは受け付けない。
	if err := remover.DeleteSession("../x"); err == nil {
		t.Fatalf("不正なセッションIDを受け付けた")
	}
}

func TestRemover_DeleteSession_呼び方のファイルも消す(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, filepath.FromSlash(config.ImageCastDir))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"session-1.json", "session-2.json"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(`{}`), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if err := New(paths.NewResolver(root)).DeleteSession("session-1"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "session-1.json")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("呼び方のファイルが残っている: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "session-2.json")); err != nil {
		t.Fatalf("別セッションの呼び方まで消えた: %v", err)
	}
}
