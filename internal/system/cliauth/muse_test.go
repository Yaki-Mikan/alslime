package cliauth

import (
	"path/filepath"
	"testing"

	"alslime/internal/config"
)

func TestMuse_専用フォルダーの資格情報があれば認証済み(t *testing.T) {
	ws := t.TempDir()
	authFile := filepath.Join(ws, filepath.FromSlash(config.AuthWorkspaceMuseFile))
	writeFile(t, authFile)
	got := Checker{HomeDir: t.TempDir(), GOOS: "windows", WorkspaceAuthPaths: WorkspacePaths{Muse: authFile}}.Muse()
	if got != AuthOK {
		t.Fatalf("AuthOK を期待: got=%q", got)
	}
}

func TestMuse_無ければ未認証でホーム配下は見ない(t *testing.T) {
	home := t.TempDir()
	// 利用者がふだん使う Muse Code の資格情報（ホーム配下）があっても、AlSlime はそれを使わない。
	writeFile(t, filepath.Join(home, ".config", "muse", "auth.json"))
	ws := t.TempDir()
	got := Checker{HomeDir: home, GOOS: "linux", WorkspaceAuthPaths: WorkspacePaths{Muse: filepath.Join(ws, "roleplay", "auth", "muse", "muse", "auth.json")}}.Muse()
	if got != AuthMissing {
		t.Fatalf("AuthMissing を期待: got=%q", got)
	}
	if got := (Checker{HomeDir: home, GOOS: "linux"}).Muse(); got != AuthMissing {
		t.Fatalf("パス未設定は AuthMissing を期待: got=%q", got)
	}
}
