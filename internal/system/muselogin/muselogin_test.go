package muselogin

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"alslime/internal/i18n"
)

const loginOutput = "Open this page to sign in:\nhttps://auth.meta.com/oauth/device/?code=ABCD-EFGH\nconfirm this code matches:\nABCD-EFGH\nWaiting for approval\n"

func newManager(start func(ctx context.Context, exe string, env []string, stdout io.Writer, stderr io.Writer) error) *Manager {
	return &Manager{
		Resolve: func() (string, error) { return "muse", nil },
		Env:     func() []string { return []string{"X=1"} },
		Start:   start,
	}
}

// waitStatus は status が waiting から変わるまで待つ。
func waitStatus(t *testing.T, m *Manager) State {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for m.Status().Status == StatusWaiting && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	return m.Status()
}

// blockingStart は出力を出してから ctx が止まるまで待つ起動を模す。
func blockingStart(ctx context.Context, _ string, _ []string, stdout io.Writer, _ io.Writer) error {
	_, _ = io.WriteString(stdout, loginOutput)
	<-ctx.Done()
	return ctx.Err()
}

func TestBegin_ページとコードを拾い承認で終わる(t *testing.T) {
	release := make(chan struct{})
	m := newManager(func(ctx context.Context, _ string, _ []string, stdout io.Writer, _ io.Writer) error {
		_, _ = io.WriteString(stdout, loginOutput)
		select {
		case <-release:
			return nil
		case <-ctx.Done():
			return ctx.Err()
		}
	})
	// HTTP リクエストの ctx を取り消しても承認待ちは続く。
	reqCtx, cancelReq := context.WithCancel(context.Background())
	state := m.Begin(reqCtx)
	cancelReq()
	if state.Status != StatusWaiting || state.ID == "" || state.URL != "https://auth.meta.com/oauth/device/?code=ABCD-EFGH" || state.Code != "ABCD-EFGH" {
		t.Fatalf("state=%#v", state)
	}
	close(release)
	if got := waitStatus(t, m); got.Status != StatusDone || got.ID != state.ID {
		t.Fatalf("status=%#v", got)
	}
}

func TestBegin_進行中なら止めて始め直し新しいIDになる(t *testing.T) {
	starts := 0
	m := newManager(func(ctx context.Context, exe string, env []string, stdout io.Writer, stderr io.Writer) error {
		starts++
		return blockingStart(ctx, exe, env, stdout, stderr)
	})
	first := m.Begin(context.Background())
	second := m.Begin(context.Background())
	if first.ID == second.ID || second.Status != StatusWaiting || second.Code != "ABCD-EFGH" {
		t.Fatalf("first=%#v second=%#v", first, second)
	}
	if starts != 2 {
		t.Fatalf("starts=%d", starts)
	}
	if got := m.Status(); got.ID != second.ID || got.Status != StatusWaiting {
		t.Fatalf("status=%#v", got)
	}
	m.Close()
}

func TestBegin_重なった開始はそれぞれ自分のIDと状態を返す(t *testing.T) {
	// 1 回目の起動は出力を出さずに止められるのを待つ（URL・コードが出ない＝Begin が待ち続ける）。
	// その間に 2 回目の Begin が 1 回目を止めて始め直す。1 回目の応答は自分の ID で failed、
	// 2 回目の応答は自分の ID で waiting になること。新しい試みの ID・コードが 1 回目に混ざらないこと。
	firstStarted := make(chan struct{})
	calls := 0
	var mu sync.Mutex
	m := newManager(func(ctx context.Context, exe string, env []string, stdout io.Writer, stderr io.Writer) error {
		mu.Lock()
		calls++
		n := calls
		mu.Unlock()
		if n == 1 {
			close(firstStarted)
			<-ctx.Done()
			return ctx.Err()
		}
		return blockingStart(ctx, exe, env, stdout, stderr)
	})
	firstResp := make(chan State, 1)
	go func() { firstResp <- m.Begin(context.Background()) }()
	<-firstStarted
	second := m.Begin(context.Background())
	first := <-firstResp

	if first.ID != "1" || first.Status != StatusFailed || first.Code != "" {
		t.Fatalf("first=%#v", first)
	}
	if second.ID != "2" || second.Status != StatusWaiting || second.Code != "ABCD-EFGH" {
		t.Fatalf("second=%#v", second)
	}
	if got := m.Status(); got.ID != "2" || got.Status != StatusWaiting {
		t.Fatalf("status=%#v", got)
	}
	m.Close()
}

func TestCancel_IDが一致するときだけ止める(t *testing.T) {
	m := newManager(blockingStart)
	state := m.Begin(context.Background())
	// 古い ID（別の表示から遅れて届いた取り消し）は何もしない。
	if got := m.Cancel("0"); got.Status != StatusWaiting || got.ID != state.ID {
		t.Fatalf("stale cancel changed state: %#v", got)
	}
	if got := m.Cancel(state.ID); got.Status != StatusFailed {
		t.Fatalf("after cancel=%#v", got)
	}
}

func TestCancel_古いIDの取り消しと開始が重なっても新しい試みは生きる(t *testing.T) {
	// 取り消し（古い ID）と開始を何度も重ね、最後の開始の試みが承認待ちのまま残ること。
	m := newManager(blockingStart)
	first := m.Begin(context.Background())
	prevID := first.ID
	for i := 0; i < 30; i++ {
		var wg sync.WaitGroup
		var next State
		wg.Add(2)
		go func() { defer wg.Done(); m.Cancel(prevID) }()
		go func() { defer wg.Done(); next = m.Begin(context.Background()) }()
		wg.Wait()
		if next.Status != StatusWaiting || next.ID == prevID {
			t.Fatalf("round %d: next=%#v prev=%s", i, next, prevID)
		}
		if got := m.Status(); got.ID != next.ID || got.Status != StatusWaiting {
			t.Fatalf("round %d: status=%#v next=%#v", i, got, next)
		}
		prevID = next.ID
	}
	m.Close()
}

func TestCancel_IDが空なら今の進行を止める(t *testing.T) {
	m := newManager(blockingStart)
	m.Begin(context.Background())
	if got := m.Cancel(""); got.Status != StatusFailed {
		t.Fatalf("after cancel=%#v", got)
	}
}

func TestBegin_失敗は標準エラーの最後の行を返す(t *testing.T) {
	m := newManager(func(_ context.Context, _ string, _ []string, _ io.Writer, stderr io.Writer) error {
		_, _ = io.WriteString(stderr, "first\nlogin failed: network\n")
		return errors.New("exit status 1")
	})
	m.Begin(context.Background())
	if got := waitStatus(t, m); got.Status != StatusFailed || got.Message != "login failed: network" {
		t.Fatalf("status=%#v", got)
	}
}

func TestBegin_本体が見つからなければ失敗を返す(t *testing.T) {
	m := newManager(nil)
	m.Resolve = func() (string, error) { return "", errors.New("not found") }
	// 文は文言キーで返し、画面が表示言語へ直す。
	if got := m.Begin(context.Background()); got.Status != StatusFailed || got.ID == "" || got.Message != i18n.KeyErrorMuseExecutableNotFound {
		t.Fatalf("state=%#v", got)
	}
}

func TestAfterSignInとAfterSignOut_承認とサインアウトのときだけ呼ぶ(t *testing.T) {
	var mu sync.Mutex
	signedIn, signedOut := 0, 0
	release := make(chan error, 1)
	m := newManager(func(ctx context.Context, _ string, _ []string, stdout io.Writer, _ io.Writer) error {
		_, _ = io.WriteString(stdout, loginOutput)
		return <-release
	})
	m.AfterSignIn = func() { mu.Lock(); signedIn++; mu.Unlock() }
	m.AfterSignOut = func() { mu.Lock(); signedOut++; mu.Unlock() }
	m.AuthFile = filepath.Join(t.TempDir(), "auth.json")

	// 失敗では呼ばない。
	release <- errors.New("denied")
	m.Begin(context.Background())
	if got := waitStatus(t, m); got.Status != StatusFailed {
		t.Fatalf("status=%#v", got)
	}
	// 承認で終わったら呼ぶ。
	release <- nil
	m.Begin(context.Background())
	if got := waitStatus(t, m); got.Status != StatusDone {
		t.Fatalf("status=%#v", got)
	}
	if err := m.SignOut(); err != nil {
		t.Fatal(err)
	}
	mu.Lock()
	defer mu.Unlock()
	if signedIn != 1 || signedOut != 1 {
		t.Fatalf("signedIn=%d signedOut=%d", signedIn, signedOut)
	}
}

func TestBegin_時間切れで止まる(t *testing.T) {
	m := newManager(blockingStart)
	m.Timeout = 50 * time.Millisecond
	m.Begin(context.Background())
	if got := waitStatus(t, m); got.Status != StatusFailed {
		t.Fatalf("status=%#v", got)
	}
}

func TestClose_進行中を止める(t *testing.T) {
	m := newManager(blockingStart)
	m.Begin(context.Background())
	m.Close()
	if got := m.Status(); got.Status != StatusFailed {
		t.Fatalf("status=%#v", got)
	}
}

func TestStatus_何もしていなければidle(t *testing.T) {
	m := newManager(nil)
	if got := m.Status(); got.Status != StatusIdle {
		t.Fatalf("status=%#v", got)
	}
	if got := m.Cancel(""); got.Status != StatusIdle {
		t.Fatalf("cancel idle=%#v", got)
	}
}

func TestSignOut_進行中を止めて認証ファイルを消す(t *testing.T) {
	authFile := filepath.Join(t.TempDir(), "muse", "auth.json")
	if err := os.MkdirAll(filepath.Dir(authFile), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(authFile, []byte("{}"), 0o600); err != nil {
		t.Fatal(err)
	}
	m := newManager(blockingStart)
	m.AuthFile = authFile
	if got := m.Begin(context.Background()); got.Status != StatusWaiting {
		t.Fatalf("begin status=%q", got.Status)
	}
	if err := m.SignOut(); err != nil {
		t.Fatalf("SignOut: %v", err)
	}
	if _, err := os.Stat(authFile); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("auth file should be removed, stat err=%v", err)
	}
	if got := waitStatus(t, m); got.Status == StatusWaiting {
		t.Fatalf("attempt should be stopped, status=%q", got.Status)
	}
	// もう一度呼んでもファイルが無いだけで失敗しない。
	if err := m.SignOut(); err != nil {
		t.Fatalf("second SignOut: %v", err)
	}
}

func TestSignOut_認証ファイル未設定なら何もしない(t *testing.T) {
	m := newManager(blockingStart)
	if err := m.SignOut(); err != nil {
		t.Fatalf("SignOut: %v", err)
	}
}
