// Package museenv は Muse Code 本体を起動するときの環境変数と、AlSlime 専用フォルダーの
// 場所を一か所で決める。
//
// Muse Code は環境変数 XDG_CONFIG_HOME で設定と資格情報の置き場所を、XDG_DATA_HOME で
// 会話ログの置き場所を変えられる。AlSlime はどちらも WORKSPACE_ROOT 配下の専用フォルダーへ
// 向け、利用者がふだん使う Muse Code のホーム配下の設定・記録に触らない。
//
// 会話（core 側）・サインイン・認証判定・利用状況（公開側）のすべてが同じ場所を見る必要が
// あるため、場所の計算は本パッケージだけに置く。基準は常に WORKSPACE_ROOT で、CLI の作業
// ディレクトリ（設定自動生成の専用ワークスペースなど）を基準にしてはならない。
package museenv

import (
	"os"
	"path/filepath"
	"strings"

	"alslime/internal/config"
)

const (
	envConfigHome = "XDG_CONFIG_HOME"
	envDataHome   = "XDG_DATA_HOME"
)

// ConfigHome は XDG_CONFIG_HOME に渡す絶対パス。
func ConfigHome(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.MuseConfigHomeDir))
}

// DataHome は XDG_DATA_HOME に渡す絶対パス。
func DataHome(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.MuseDataHomeDir))
}

// AuthFile は Muse Code の資格情報の絶対パス（認証判定の対象）。
func AuthFile(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.AuthWorkspaceMuseFile))
}

// SettingsFile は Muse Code の設定ファイル（プリセットの書き込み先）の絶対パス。
func SettingsFile(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.MuseSettingsFile))
}

// UsageFile は直近の利用状況の保存先の絶対パス。
func UsageFile(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.MuseUsageFile))
}

// ModelsFile は本体から取得したモデル一覧の保存先の絶対パス。
func ModelsFile(workspaceRoot string) string {
	return filepath.Join(workspaceRoot, filepath.FromSlash(config.MuseModelsFile))
}

// SessionsDir は会話ログのルート（<DataHome>/muse/sessions）の絶対パス。
// 会話ログは <SessionsDir>/<年>/<月>/<日>/<セッションID>/ と
// <SessionsDir>/.msp-view-g6/<セッションID>/ にできる。
func SessionsDir(workspaceRoot string) string {
	return filepath.Join(DataHome(workspaceRoot), "muse", "sessions")
}

// Env は base（通常は os.Environ()）に AlSlime 専用フォルダーを指す環境変数を足して返す。
// 同名の変数が既にあれば置き換える。echo でのセッション作成・本番の送信・サインイン・
// バージョンの確認のすべてでこれを使う（片方だけ違うと、作ったセッションが見つからない）。
func Env(workspaceRoot string, base []string) []string {
	out := make([]string, 0, len(base)+2)
	for _, kv := range base {
		key := kv
		if i := strings.IndexByte(kv, '='); i >= 0 {
			key = kv[:i]
		}
		if strings.EqualFold(key, envConfigHome) || strings.EqualFold(key, envDataHome) {
			continue
		}
		out = append(out, kv)
	}
	out = append(out,
		envConfigHome+"="+ConfigHome(workspaceRoot),
		envDataHome+"="+DataHome(workspaceRoot),
	)
	return out
}

// EnsureDirs は専用フォルダーを作る（存在すれば何もしない）。
// Muse Code 自身も作れるが、資格情報の親フォルダーを AlSlime が先に用意しておく。
func EnsureDirs(workspaceRoot string) error {
	for _, dir := range []string{ConfigHome(workspaceRoot), DataHome(workspaceRoot)} {
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return err
		}
	}
	return nil
}
