package aiusage

import (
	"context"
	"os"
	"regexp"
	"strconv"
	"time"

	"alslime/internal/logging"
)

// minVersions は `-p "/usage"` を命令として処理する下限。
//
//   - Antigravity 1.1.11：更新履歴に、このバージョンから会話を始めず利用枠も使わずに答える、とある。
//   - Claude 2.1.280：更新履歴に対応したバージョンの記載が無い。動作を確かめたバージョンを下限にする。
var minVersions = map[Provider][3]int{
	ProviderAntigravity: {1, 1, 11},
	ProviderClaude:      {2, 1, 280},
}

var versionPattern = regexp.MustCompile(`(\d+)\.(\d+)\.(\d+)`)

// versionEntry は実行ファイルごとの判定。更新日時と大きさが変わらない間はこれを使う。
type versionEntry struct {
	modTime   time.Time
	size      int64
	supported bool
}

// versionSupported は CLI が下限以上かを返す。
//
// 実行ファイルの更新日時と大きさが前回と同じなら、覚えている判定を使う。
// `--version` が数字として読めないときは、利用枠を使う恐れを避けるため対応外とする。
// `--version` の起動に失敗したときは覚えずに対応外とする（次の取得で確かめ直す）。
func (f *Fetcher) versionSupported(ctx context.Context, provider Provider, path, dir string) bool {
	info, statErr := f.stat(path)
	if statErr == nil {
		f.mu.Lock()
		entry, ok := f.versions[path]
		f.mu.Unlock()
		if ok && entry.modTime.Equal(info.ModTime()) && entry.size == info.Size() {
			return entry.supported
		}
	}

	stdout, err := f.run(ctx, Command{
		Name: path,
		Args: []string{"--version"},
		Dir:  dir,
		Env:  envWithNoBrowser(os.Environ()),
	})
	if err != nil {
		logging.Warn("[aiusage] %s: バージョンを確かめられない: %v", provider, err)
		return false
	}
	supported := false
	if version, ok := parseVersion(stdout); ok {
		supported = compareVersion(version, minVersions[provider]) >= 0
		if !supported {
			logging.Info("[aiusage] %s: CLI %d.%d.%d は利用状況の取得に対応していない", provider, version[0], version[1], version[2])
		}
	} else {
		logging.Warn("[aiusage] %s: バージョンを読めない: %q", provider, stdout)
	}
	if statErr == nil {
		f.mu.Lock()
		f.versions[path] = versionEntry{modTime: info.ModTime(), size: info.Size(), supported: supported}
		f.mu.Unlock()
	}
	return supported
}

// parseVersion は `1.4.0` や `2.1.280 (Claude Code)` から先頭の数字 3 組を取り出す。
func parseVersion(stdout string) ([3]int, bool) {
	m := versionPattern.FindStringSubmatch(stdout)
	if m == nil {
		return [3]int{}, false
	}
	var version [3]int
	for i := 0; i < 3; i++ {
		n, err := strconv.Atoi(m[i+1])
		if err != nil {
			return [3]int{}, false
		}
		version[i] = n
	}
	return version, true
}

func compareVersion(a, b [3]int) int {
	for i := 0; i < 3; i++ {
		if a[i] != b[i] {
			if a[i] < b[i] {
				return -1
			}
			return 1
		}
	}
	return 0
}
