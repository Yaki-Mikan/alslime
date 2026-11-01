package cliexecutable

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"

	"alslime/internal/system/cliresolve"
)

// Muse Code のインストール先フォルダーの中身。
//
// ランチャー（muse.cmd / muse）は引数の二重引用符を剥がすため使わず、本体を直接起動する。
// 本体の名前は muse-bin-<バージョン> で、バージョンはフォルダー内の .muse-version に書かれている。
// 本体は更新で入れ替わり名前が変わるため、起動のたびにここから引く。
const (
	museVersionFileName = ".muse-version"
	museBinaryPrefix    = "muse-bin-"
)

// resolveMuse はインストール先フォルダーから Muse Code 本体の絶対パスを解決する。
//
//   - configuredDir が入っていれば、そのフォルダーだけを見る。バージョンの記録や本体が無ければ
//     cliresolve.ErrConfiguredPathInvalid（他の候補へ切り替えない。既存の規則と同じ）。
//   - 空なら OS 別の既定フォルダーを見る。無ければ cliresolve.ErrNotFound。
//   - 見つけた本体は cliresolve の検証（存在・通常ファイル・実行可否）を通す。
func resolveMuse(configuredDir string) (string, error) {
	if dir := strings.TrimSpace(configuredDir); dir != "" {
		path, ok := museBinaryIn(dir)
		if !ok {
			return "", cliresolve.ErrConfiguredPathInvalid
		}
		if _, err := (cliresolve.Resolver{ConfiguredPath: path}).Resolve(); err != nil {
			return "", cliresolve.ErrConfiguredPathInvalid
		}
		return path, nil
	}
	for _, dir := range museFallbackDirs() {
		path, ok := museBinaryIn(dir)
		if !ok {
			continue
		}
		if _, err := (cliresolve.Resolver{ConfiguredPath: path}).Resolve(); err != nil {
			continue
		}
		return path, nil
	}
	return "", cliresolve.ErrNotFound
}

// museBinaryIn は dir の .muse-version から本体のパスを組み立てる。
// バージョンの記録が読めない・空のときは ok=false。
func museBinaryIn(dir string) (string, bool) {
	data, err := os.ReadFile(filepath.Join(dir, museVersionFileName))
	if err != nil {
		return "", false
	}
	version := strings.TrimSpace(string(data))
	if version == "" || strings.ContainsAny(version, `/\`) {
		return "", false
	}
	name := museBinaryPrefix + version
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return filepath.Join(dir, name), true
}

// museFallbackDirs は設定未指定時の Muse Code のインストール先候補。
// Windows は %LOCALAPPDATA%\Programs\muse、それ以外はホーム配下の .local/bin。
// 基準のフォルダーが取れないときは候補を並べない（相対パスで作業ディレクトリを探さないため）。
func museFallbackDirs() []string {
	if runtime.GOOS == "windows" {
		base := strings.TrimSpace(os.Getenv("LOCALAPPDATA"))
		if base == "" {
			if home, _ := os.UserHomeDir(); home != "" {
				base = filepath.Join(home, "AppData", "Local")
			}
		}
		if base == "" {
			return nil
		}
		return []string{filepath.Join(base, "Programs", "muse")}
	}
	home, _ := os.UserHomeDir()
	if home == "" {
		return nil
	}
	return []string{filepath.Join(home, ".local", "bin")}
}
