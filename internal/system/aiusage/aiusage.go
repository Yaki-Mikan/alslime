// Package aiusage は Claude Code CLI と Antigravity CLI から利用制限の残りを取得する。
//
// 両 CLI とも `-p "/usage" --output-format json` を命令として処理し、AI へ送らず利用枠も
// 使わずに結果を返す。ただし古いバージョンは `/usage` をふつうの質問として AI へ送り
// 利用枠を使ってしまうため、命令として答える下限より古い CLI は起動しない。
// 取れなかった CLI は結果に含めない（画面には何も出さない）。理由はログにだけ残す。
package aiusage

import (
	"context"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"alslime/internal/coreapi"
	"alslime/internal/logging"
	"alslime/internal/process"
)

// Provider は利用状況を取る CLI の種類。
type Provider string

const (
	ProviderAntigravity Provider = "antigravity"
	ProviderClaude      Provider = "claude"
	// ProviderMuse は CLI を起動せず、直近の送信で保存された値を読む（MuseUsage）。
	ProviderMuse Provider = "muse"
)

// Window は利用制限の期間。
type Window string

const (
	WindowFiveHour Window = "5h"
	WindowWeekly   Window = "weekly"
)

// GroupKind は利用制限の組の種類。
type GroupKind string

const (
	// Antigravity の組（CLI が返す組の名前から振り分ける）。
	GroupGemini    GroupKind = "gemini"
	GroupClaudeGPT GroupKind = "claude_gpt"
	GroupArgon     GroupKind = "argon"
	GroupOther     GroupKind = "other"
	// Claude の組。all は全モデル共通、model は特定モデル専用（Label がモデル名）。
	GroupAll   GroupKind = "all"
	GroupModel GroupKind = "model"
)

// WindowUsage は 1 つの利用制限の残り。
type WindowUsage struct {
	Window Window `json:"window"`
	// Remaining は残りの割合（0〜1）。
	Remaining float64 `json:"remaining"`
	// ResetsAt は全部回復する日時（UTC の RFC3339）。読めなかったときは空。
	ResetsAt string `json:"resetsAt,omitempty"`
}

// Group は同じ利用制限を共有するモデルの組。
type Group struct {
	Kind    GroupKind     `json:"kind"`
	Label   string        `json:"label"`
	Windows []WindowUsage `json:"windows"`
}

// ProviderUsage は 1 つの CLI から取れた利用状況。
type ProviderUsage struct {
	Provider Provider `json:"provider"`
	Groups   []Group  `json:"groups"`
}

// Result は取得結果。取れた CLI の分だけを Antigravity、Claude の順に持つ。
type Result struct {
	Providers []ProviderUsage `json:"providers"`
}

// Command は起動する外部コマンド。
type Command struct {
	Name string
	Args []string
	Dir  string
	Env  []string
}

// Runner は外部コマンドを起動し、標準出力を返す。
type Runner func(ctx context.Context, cmd Command) (string, error)

const (
	defaultTimeout = 30 * time.Second
	workDirName    = "alslime-aiusage"
)

// Fetcher は両 CLI の利用状況を取得する。ゼロ値ではなく New で作る。
type Fetcher struct {
	resolve map[Provider]func() (string, error)

	// 以下はテスト用の差し替え口。nil / 0 なら既定を使う。
	Run     Runner
	Stat    func(string) (os.FileInfo, error)
	WorkDir func() (string, error)
	Timeout time.Duration
	// Now は現在時刻（枠が戻る時刻を過ぎた値の判定に使う）。nil なら time.Now。
	Now func() time.Time

	// MuseUsage は Muse Code の直近の利用状況の読み出し口（nil なら Muse は結果に含めない）。
	MuseUsage func() (coreapi.MuseUsage, bool)

	mu       sync.Mutex
	inflight map[Provider]*call
	versions map[string]versionEntry
}

// call は実行中の取得。同じ CLI への取得が重なったとき、後から来た取得はこれを待つ。
type call struct {
	done  chan struct{}
	usage ProviderUsage
	ok    bool
}

// New はチャットと同じ実行ファイル解決を使う Fetcher を返す。
func New(resolveClaude, resolveAntigravity func() (string, error)) *Fetcher {
	return &Fetcher{
		resolve: map[Provider]func() (string, error){
			ProviderClaude:      resolveClaude,
			ProviderAntigravity: resolveAntigravity,
		},
		inflight: map[Provider]*call{},
		versions: map[string]versionEntry{},
	}
}

// WithMuseUsage は Muse Code の直近の利用状況の読み出し口を設定する。
func (f *Fetcher) WithMuseUsage(load func() (coreapi.MuseUsage, bool)) *Fetcher {
	f.MuseUsage = load
	return f
}

// Fetch は両 CLI を同時に起動して利用状況を取得する。Muse は保存された値を読むだけ。
func (f *Fetcher) Fetch(ctx context.Context) Result {
	order := []Provider{ProviderAntigravity, ProviderClaude, ProviderMuse}
	usages := make([]ProviderUsage, len(order))
	oks := make([]bool, len(order))
	var wg sync.WaitGroup
	for i, provider := range order {
		if provider == ProviderMuse {
			usages[i], oks[i] = f.fetchMuse()
			continue
		}
		wg.Add(1)
		go func() {
			defer wg.Done()
			usages[i], oks[i] = f.fetchShared(ctx, provider)
		}()
	}
	wg.Wait()

	result := Result{Providers: []ProviderUsage{}}
	for i := range order {
		if oks[i] {
			result.Providers = append(result.Providers, usages[i])
		}
	}
	return result
}

// fetchShared は同じ CLI への取得が重なったとき、CLI を 1 回だけ起動して結果を分け合う。
func (f *Fetcher) fetchShared(ctx context.Context, provider Provider) (ProviderUsage, bool) {
	f.mu.Lock()
	if c, ok := f.inflight[provider]; ok {
		f.mu.Unlock()
		select {
		case <-c.done:
			return c.usage, c.ok
		case <-ctx.Done():
			return ProviderUsage{}, false
		}
	}
	c := &call{done: make(chan struct{})}
	f.inflight[provider] = c
	f.mu.Unlock()

	// 待っている側の取得を巻き込まないよう、最初の呼び出し元の取り消しでは止めない。
	// 止める上限は Timeout で決める。
	c.usage, c.ok = f.fetchProvider(context.WithoutCancel(ctx), provider)

	f.mu.Lock()
	delete(f.inflight, provider)
	f.mu.Unlock()
	close(c.done)
	return c.usage, c.ok
}

func (f *Fetcher) fetchProvider(ctx context.Context, provider Provider) (ProviderUsage, bool) {
	ctx, cancel := context.WithTimeout(ctx, f.timeout())
	defer cancel()

	resolve := f.resolve[provider]
	if resolve == nil {
		return ProviderUsage{}, false
	}
	path, err := resolve()
	if err != nil {
		logging.Info("[aiusage] %s: CLI が見つからないため利用状況を取得しない: %v", provider, err)
		return ProviderUsage{}, false
	}
	dir, err := f.workDir()
	if err != nil {
		logging.Warn("[aiusage] %s: 作業フォルダを用意できない: %v", provider, err)
		return ProviderUsage{}, false
	}
	if !f.versionSupported(ctx, provider, path, dir) {
		return ProviderUsage{}, false
	}

	stdout, err := f.run(ctx, Command{
		Name: path,
		Args: usageArgs(provider),
		Dir:  dir,
		Env:  envWithNoBrowser(os.Environ()),
	})
	if err != nil {
		logging.Warn("[aiusage] %s: 利用状況の取得に失敗: %v", provider, err)
		return ProviderUsage{}, false
	}

	var groups []Group
	switch provider {
	case ProviderAntigravity:
		groups, err = parseAntigravity(stdout)
	case ProviderClaude:
		groups, err = parseClaude(stdout)
	}
	if err != nil {
		logging.Warn("[aiusage] %s: 利用状況の出力を読めない: %v", provider, err)
		return ProviderUsage{}, false
	}
	return ProviderUsage{Provider: provider, Groups: groups}, true
}

// fetchMuse は保存された Muse Code の利用状況を画面用の形にする。
// 全モデル共通の 1 組（GroupAll）に 5 時間枠と週間枠を載せる。
// 直近の送信で返った使用率と回復時刻を、Claude・Antigravity と同じくそのまま変換する。
func (f *Fetcher) fetchMuse() (ProviderUsage, bool) {
	if f.MuseUsage == nil {
		return ProviderUsage{}, false
	}
	usage, ok := f.MuseUsage()
	if !ok {
		return ProviderUsage{}, false
	}
	windows := []WindowUsage{
		museWindow(WindowFiveHour, usage.WindowUsedPercent, usage.WindowResetsAtMs),
		museWindow(WindowWeekly, usage.WeeklyUsedPercent, usage.WeeklyResetsAtMs),
	}
	return ProviderUsage{Provider: ProviderMuse, Groups: []Group{{Kind: GroupAll, Windows: windows}}}, true
}

func museWindow(window Window, usedPercent float64, resetsAtMs int64) WindowUsage {
	out := WindowUsage{Window: window}
	if resetsAtMs > 0 {
		out.ResetsAt = time.UnixMilli(resetsAtMs).UTC().Format(time.RFC3339)
	}
	// 百分率から割合へ。浮動小数の誤差を小数第 4 位で丸める。
	remaining := math.Round((1-usedPercent/100)*10000) / 10000
	if remaining < 0 {
		remaining = 0
	}
	if remaining > 1 {
		remaining = 1
	}
	out.Remaining = remaining
	return out
}

// usageArgs は利用状況を取る引数を返す。命令は引数で渡す（標準入力で渡すと、
// 経路によって先頭に BOM が付き、命令として扱われず AI へ送られることがある）。
func usageArgs(provider Provider) []string {
	args := []string{"-p", "/usage", "--output-format", "json"}
	if provider == ProviderClaude {
		// 会話を残さない。残量は途中経過の側に入るため、利用者の設定に関わらず詳細表示で受け取る。
		args = append(args, "--no-session-persistence", "--verbose")
	}
	return args
}

func (f *Fetcher) timeout() time.Duration {
	if f.Timeout > 0 {
		return f.Timeout
	}
	return defaultTimeout
}

func (f *Fetcher) run(ctx context.Context, cmd Command) (string, error) {
	if f.Run != nil {
		return f.Run(ctx, cmd)
	}
	return runLocal(ctx, cmd)
}

func (f *Fetcher) stat(path string) (os.FileInfo, error) {
	if f.Stat != nil {
		return f.Stat(path)
	}
	return os.Stat(path)
}

// workDir は CLI を起動するフォルダを返す。利用者のワークスペースの設定ファイルを
// CLI に読ませないよう、OS の一時フォルダ配下の専用フォルダを使う。
func (f *Fetcher) workDir() (string, error) {
	if f.WorkDir != nil {
		return f.WorkDir()
	}
	dir := filepath.Join(os.TempDir(), workDirName)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	return dir, nil
}

func runLocal(ctx context.Context, cmd Command) (string, error) {
	command := exec.CommandContext(ctx, cmd.Name, cmd.Args...)
	command.Dir = cmd.Dir
	command.Env = cmd.Env
	var stdout, stderr strings.Builder
	command.Stdout = &stdout
	command.Stderr = &stderr
	if err := process.RunCommandContext(ctx, command); err != nil {
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			return stdout.String(), &runError{err: err, stderr: msg}
		}
		return stdout.String(), err
	}
	return stdout.String(), nil
}

type runError struct {
	err    error
	stderr string
}

func (e *runError) Error() string { return e.err.Error() + ": " + e.stderr }
func (e *runError) Unwrap() error { return e.err }

func envWithNoBrowser(env []string) []string {
	out := make([]string, 0, len(env)+1)
	out = append(out, "NO_BROWSER=1")
	for _, item := range env {
		if strings.HasPrefix(item, "NO_BROWSER=") {
			continue
		}
		out = append(out, item)
	}
	return out
}
