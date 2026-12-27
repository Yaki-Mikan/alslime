package aiusage

import (
	"context"
	"errors"
	"os"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

const antigravityUsageJSON = `{"conversation_id":"","status":"SUCCESS","response":"...","command":{"name":"usage","data":{"groups":[` +
	`{"name":"Gemini Models","description":"Models within this group: Gemini Flash, Gemini Pro","buckets":[` +
	`{"id":"gemini-weekly","window":"weekly","remaining_fraction":0.994,"reset_time":"2026-10-23T01:40:03Z"},` +
	`{"id":"gemini-5h","window":"5h","remaining_fraction":1,"reset_time":"2026-10-17T01:39:33Z"}]},` +
	`{"name":"Claude and GPT models","buckets":[` +
	`{"id":"3p-weekly","window":"weekly","remaining_fraction":1,"reset_time":"2026-10-23T20:39:33Z"},` +
	`{"id":"3p-5h","window":"5h","remaining_fraction":0.5,"reset_time":"2026-10-17T01:39:33Z"}]},` +
	`{"name":"Gemini 4 Argon","buckets":[` +
	`{"id":"gemini-argon-wtu-weekly","window":"weekly","remaining_fraction":0.947,"reset_time":"2026-10-23T03:50:50Z"}]}]}}}`

const claudeUsageJSON = `[{"type":"system","subtype":"init","claude_code_version":"2.1.280"},` +
	`{"type":"assistant","usage_report":{"rate_limits":{"limits":[` +
	`{"kind":"session","group":"session","percent":2,"resets_at":"2026-10-17T01:20:00.404411+00:00","scope":null},` +
	`{"kind":"weekly_all","group":"weekly","percent":0,"resets_at":"2026-10-23T10:00:00.404483+00:00","scope":null},` +
	`{"kind":"weekly_scoped","group":"weekly","percent":0,"resets_at":"2026-10-23T10:00:00+00:00","scope":{"model":{"display_name":"Fable"},"surface":null}}]}},` +
	`"local_command_run":{"command":"usage","args":""}},` +
	`{"type":"result","subtype":"success","local_command":"usage","total_cost_usd":0,"num_turns":0}]`

func TestParseAntigravity(t *testing.T) {
	groups, err := parseAntigravity(antigravityUsageJSON)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	want := []Group{
		{Kind: GroupGemini, Label: "Gemini Models", Windows: []WindowUsage{
			{Window: WindowWeekly, Remaining: 0.994, ResetsAt: "2026-10-23T01:40:03Z"},
			{Window: WindowFiveHour, Remaining: 1, ResetsAt: "2026-10-17T01:39:33Z"},
		}},
		{Kind: GroupClaudeGPT, Label: "Claude and GPT models", Windows: []WindowUsage{
			{Window: WindowWeekly, Remaining: 1, ResetsAt: "2026-10-23T20:39:33Z"},
			{Window: WindowFiveHour, Remaining: 0.5, ResetsAt: "2026-10-17T01:39:33Z"},
		}},
		{Kind: GroupArgon, Label: "Gemini 4 Argon", Windows: []WindowUsage{
			{Window: WindowWeekly, Remaining: 0.947, ResetsAt: "2026-10-23T03:50:50Z"},
		}},
	}
	assertGroups(t, groups, want)
}

func TestParseAntigravity_読み飛ばす制限(t *testing.T) {
	stdout := `{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[` +
		`{"name":"Gemini Models","buckets":[` +
		`{"window":"daily","remaining_fraction":0.1,"reset_time":"2026-10-17T01:39:33Z"},` +
		`{"window":"weekly","reset_time":"2026-10-23T01:40:03Z"},` +
		`{"window":"5h","remaining_fraction":1.5,"reset_time":"bad"}]},` +
		`{"name":"Something New","buckets":[{"window":"weekly","remaining_fraction":-0.2}]},` +
		`{"name":"Empty","buckets":[]}]}}}`
	groups, err := parseAntigravity("Fetching...\n" + stdout)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	want := []Group{
		{Kind: GroupGemini, Label: "Gemini Models", Windows: []WindowUsage{{Window: WindowFiveHour, Remaining: 1}}},
		{Kind: GroupOther, Label: "Something New", Windows: []WindowUsage{{Window: WindowWeekly, Remaining: 0}}},
	}
	assertGroups(t, groups, want)
}

func TestParseAntigravity_失敗(t *testing.T) {
	cases := map[string]string{
		"status が SUCCESS でない": `{"status":"ERROR","command":{"name":"usage"}}`,
		"命令として処理されていない":        `{"status":"SUCCESS","command":{"name":""}}`,
		"制限が無い":                `{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[]}}}`,
		"JSON が無い":             `Your AI credits balance is too low to continue.`,
	}
	for name, stdout := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := parseAntigravity(stdout); err == nil {
				t.Fatalf("error expected")
			}
		})
	}
}

func TestAntigravityGroupKind(t *testing.T) {
	cases := map[string]GroupKind{
		"Gemini Models":         GroupGemini,
		"Claude and GPT models": GroupClaudeGPT,
		"Gemini 4 Argon":        GroupArgon,
		"Other":                 GroupOther,
	}
	for name, want := range cases {
		if got := antigravityGroupKind(name); got != want {
			t.Fatalf("%q: got %q want %q", name, got, want)
		}
	}
}

func TestParseClaude(t *testing.T) {
	groups, err := parseClaude(claudeUsageJSON)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	want := []Group{
		{Kind: GroupAll, Windows: []WindowUsage{
			{Window: WindowFiveHour, Remaining: 0.98, ResetsAt: "2026-10-17T01:20:00Z"},
			{Window: WindowWeekly, Remaining: 1, ResetsAt: "2026-10-23T10:00:00Z"},
		}},
		{Kind: GroupModel, Label: "Fable", Windows: []WindowUsage{
			{Window: WindowWeekly, Remaining: 1, ResetsAt: "2026-10-23T10:00:00Z"},
		}},
	}
	assertGroups(t, groups, want)
}

func TestParseClaude_失敗(t *testing.T) {
	cases := map[string]string{
		"AI へ送られた":     `[{"type":"assistant","message":{"content":[]}},{"type":"result","subtype":"success","num_turns":1}]`,
		"別の命令として処理された": `[{"type":"result","local_command":"cost"}]`,
		"result が無い":   `[{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":1}]}}}]`,
		"制限の情報が無い":     `[{"type":"assistant","usage_report":{}},{"type":"result","local_command":"usage"}]`,
		"読める制限が無い":     `[{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"weekly_scoped","percent":1,"scope":null}]}}},{"type":"result","local_command":"usage"}]`,
		"JSON が無い":     `error: unknown option`,
	}
	for name, stdout := range cases {
		t.Run(name, func(t *testing.T) {
			if _, err := parseClaude(stdout); err == nil {
				t.Fatalf("error expected")
			}
		})
	}
}

func TestParseVersion(t *testing.T) {
	cases := []struct {
		in   string
		want [3]int
		ok   bool
	}{
		{"1.4.0\n", [3]int{1, 4, 0}, true},
		{"2.1.280 (Claude Code)\n", [3]int{2, 1, 280}, true},
		{"unknown", [3]int{}, false},
	}
	for _, c := range cases {
		got, ok := parseVersion(c.in)
		if ok != c.ok || got != c.want {
			t.Fatalf("%q: got %v %v want %v %v", c.in, got, ok, c.want, c.ok)
		}
	}
}

// fakeInfo は更新日時と大きさだけを持つ os.FileInfo。
type fakeInfo struct {
	os.FileInfo
	mod  time.Time
	size int64
}

func (f fakeInfo) ModTime() time.Time { return f.mod }
func (f fakeInfo) Size() int64        { return f.size }

// fakeCLI は CLI ごとの --version と /usage の応答を返す Runner を作る。
type fakeCLI struct {
	mu       sync.Mutex
	version  map[string]string
	usage    map[string]string
	runErr   map[string]error
	calls    []Command
	block    chan struct{}
	usageRun atomic.Int32
}

func (c *fakeCLI) run(ctx context.Context, cmd Command) (string, error) {
	c.mu.Lock()
	c.calls = append(c.calls, cmd)
	c.mu.Unlock()
	if slices.Contains(cmd.Args, "--version") {
		if err := c.runErr[cmd.Name+" --version"]; err != nil {
			return "", err
		}
		return c.version[cmd.Name], nil
	}
	c.usageRun.Add(1)
	if c.block != nil {
		select {
		case <-c.block:
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	if err := c.runErr[cmd.Name]; err != nil {
		return "", err
	}
	return c.usage[cmd.Name], nil
}

func (c *fakeCLI) usageCalls(name string) []Command {
	c.mu.Lock()
	defer c.mu.Unlock()
	var out []Command
	for _, cmd := range c.calls {
		if cmd.Name == name && !slices.Contains(cmd.Args, "--version") {
			out = append(out, cmd)
		}
	}
	return out
}

func (c *fakeCLI) versionCalls(name string) int {
	c.mu.Lock()
	defer c.mu.Unlock()
	n := 0
	for _, cmd := range c.calls {
		if cmd.Name == name && slices.Contains(cmd.Args, "--version") {
			n++
		}
	}
	return n
}

func newTestFetcher(cli *fakeCLI, resolveClaude, resolveAgy func() (string, error)) *Fetcher {
	f := New(resolveClaude, resolveAgy)
	f.Run = cli.run
	f.Stat = func(string) (os.FileInfo, error) {
		return fakeInfo{mod: time.Unix(100, 0), size: 10}, nil
	}
	f.WorkDir = func() (string, error) { return "work", nil }
	return f
}

func found(path string) func() (string, error) {
	return func() (string, error) { return path, nil }
}

func notFound() (string, error) { return "", errors.New("not found") }

func standardCLI() *fakeCLI {
	return &fakeCLI{
		version: map[string]string{"claude": "2.1.280 (Claude Code)\n", "agy": "1.4.0\n"},
		usage:   map[string]string{"claude": claudeUsageJSON, "agy": antigravityUsageJSON},
		runErr:  map[string]error{},
	}
}

func TestFetch_両方取れる(t *testing.T) {
	cli := standardCLI()
	f := newTestFetcher(cli, found("claude"), found("agy"))

	got := f.Fetch(context.Background())

	if len(got.Providers) != 2 || got.Providers[0].Provider != ProviderAntigravity || got.Providers[1].Provider != ProviderClaude {
		t.Fatalf("providers unexpected: %#v", got.Providers)
	}
	agy := cli.usageCalls("agy")
	if len(agy) != 1 || !slices.Equal(agy[0].Args, []string{"-p", "/usage", "--output-format", "json"}) {
		t.Fatalf("agy args unexpected: %#v", agy)
	}
	claude := cli.usageCalls("claude")
	if len(claude) != 1 || !slices.Equal(claude[0].Args, []string{"-p", "/usage", "--output-format", "json", "--no-session-persistence", "--verbose"}) {
		t.Fatalf("claude args unexpected: %#v", claude)
	}
	if claude[0].Dir != "work" || !slices.Contains(claude[0].Env, "NO_BROWSER=1") {
		t.Fatalf("claude command unexpected: %#v", claude[0])
	}
}

func TestFetch_取れないCLIは結果に入らない(t *testing.T) {
	cli := standardCLI()
	cli.runErr["agy"] = errors.New("exit status 1")
	f := newTestFetcher(cli, notFound, found("agy"))

	got := f.Fetch(context.Background())

	if len(got.Providers) != 0 {
		t.Fatalf("providers should be empty: %#v", got.Providers)
	}
	if got.Providers == nil {
		t.Fatalf("providers should be an empty slice, not nil")
	}
}

func TestFetch_下限より古いと起動しない(t *testing.T) {
	cases := map[string]string{
		"claude": "2.1.279 (Claude Code)",
		"agy":    "1.1.10",
	}
	for name, version := range cases {
		t.Run(name, func(t *testing.T) {
			cli := standardCLI()
			cli.version[name] = version
			f := newTestFetcher(cli, found("claude"), found("agy"))

			got := f.Fetch(context.Background())

			if len(cli.usageCalls(name)) != 0 {
				t.Fatalf("%s should not be started", name)
			}
			if len(got.Providers) != 1 {
				t.Fatalf("only the other provider should remain: %#v", got.Providers)
			}
		})
	}
}

func TestFetch_下限ちょうどは起動する(t *testing.T) {
	cli := standardCLI()
	cli.version["agy"] = "1.1.11"
	f := newTestFetcher(cli, notFound, found("agy"))

	got := f.Fetch(context.Background())

	if len(got.Providers) != 1 || got.Providers[0].Provider != ProviderAntigravity {
		t.Fatalf("antigravity should be fetched: %#v", got.Providers)
	}
}

func TestFetch_バージョンが読めないと起動しない(t *testing.T) {
	cli := standardCLI()
	cli.version["agy"] = "dev build"
	f := newTestFetcher(cli, notFound, found("agy"))

	f.Fetch(context.Background())

	if len(cli.usageCalls("agy")) != 0 {
		t.Fatalf("agy should not be started")
	}
}

func TestFetch_バージョン判定は実行ファイルが変わったときだけ取り直す(t *testing.T) {
	cli := standardCLI()
	f := newTestFetcher(cli, notFound, found("agy"))
	mod := time.Unix(100, 0)
	f.Stat = func(string) (os.FileInfo, error) { return fakeInfo{mod: mod, size: 10}, nil }

	f.Fetch(context.Background())
	f.Fetch(context.Background())
	if n := cli.versionCalls("agy"); n != 1 {
		t.Fatalf("version should be checked once, got %d", n)
	}

	mod = time.Unix(200, 0)
	cli.version["agy"] = "1.1.10"
	got := f.Fetch(context.Background())
	if n := cli.versionCalls("agy"); n != 2 {
		t.Fatalf("version should be checked again, got %d", n)
	}
	if len(got.Providers) != 0 {
		t.Fatalf("updated old CLI should not be fetched: %#v", got.Providers)
	}
}

func TestFetch_バージョンの起動に失敗したら覚えない(t *testing.T) {
	cli := standardCLI()
	cli.runErr["agy --version"] = errors.New("start failed")
	f := newTestFetcher(cli, notFound, found("agy"))

	f.Fetch(context.Background())
	delete(cli.runErr, "agy --version")
	got := f.Fetch(context.Background())

	if n := cli.versionCalls("agy"); n != 2 {
		t.Fatalf("version should be checked again, got %d", n)
	}
	if len(got.Providers) != 1 {
		t.Fatalf("antigravity should be fetched after recovery: %#v", got.Providers)
	}
}

func TestFetch_重なった取得は1回だけ起動する(t *testing.T) {
	cli := standardCLI()
	cli.block = make(chan struct{})
	f := newTestFetcher(cli, notFound, found("agy"))

	var wg sync.WaitGroup
	results := make([]Result, 3)
	for i := range results {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i] = f.Fetch(context.Background())
		}()
	}
	// 1 回目の起動が始まり、残りが待ちに入るまで待つ。
	deadline := time.Now().Add(2 * time.Second)
	for cli.usageRun.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	time.Sleep(50 * time.Millisecond)
	close(cli.block)
	wg.Wait()

	if n := cli.usageRun.Load(); n != 1 {
		t.Fatalf("usage should be run once, got %d", n)
	}
	for i, r := range results {
		if len(r.Providers) != 1 {
			t.Fatalf("result %d unexpected: %#v", i, r.Providers)
		}
	}
}

func TestFetch_時間切れは取れない扱い(t *testing.T) {
	cli := standardCLI()
	cli.block = make(chan struct{})
	defer close(cli.block)
	f := newTestFetcher(cli, notFound, found("agy"))
	f.Timeout = 20 * time.Millisecond

	got := f.Fetch(context.Background())

	if len(got.Providers) != 0 {
		t.Fatalf("timed out provider should not be included: %#v", got.Providers)
	}
}

func assertGroups(t *testing.T, got, want []Group) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("groups len=%d want %d: %#v", len(got), len(want), got)
	}
	for i := range want {
		if got[i].Kind != want[i].Kind || got[i].Label != want[i].Label || !slices.Equal(got[i].Windows, want[i].Windows) {
			t.Fatalf("group %d: got %#v want %#v", i, got[i], want[i])
		}
	}
}
