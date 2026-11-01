// Package muselogin は Muse Code へのサインインを AlSlime の裏で進める。
//
// 本体を AlSlime 専用フォルダー（XDG_CONFIG_HOME）を指して `login` で起動すると、
// 開くページと確認コードを標準出力に出して承認を待つ。承認されると資格情報が
// 専用フォルダーへ保存され、終了コード 0 で終わる。AlSlime はページとコードを画面に出し、
// 利用者はブラウザで承認するだけでよい。
//
// 承認待ちは HTTP リクエストの寿命より長いため、Manager が自分のコンテキストで本体を
// 動かし、取り消し・時間切れ・サーバー終了のいずれかで止める。
//
// 進行は 1 件だけ管理する。開始のたびに「試み」を 1 つ作って要求 ID を払い出し、進行中の試みは
// 止めてから始め直す。開始の応答・状態の更新・取り消しは、すべてその試み自身に結び付ける
// （別の試みの ID・ページ・コードが混ざらない。古い画面から遅れて届いた取り消しが新しい試みを止めない）。
package muselogin

import (
	"bufio"
	"context"
	"errors"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"

	"alslime/internal/i18n"
	"alslime/internal/process"
)

// 進み具合。
const (
	StatusIdle    = "idle"
	StatusWaiting = "waiting"
	StatusDone    = "done"
	StatusFailed  = "failed"
)

// State は画面へ返す進み具合。
type State struct {
	// ID は開始のたびに変わる要求 ID。取り消しはこの ID を添えて行う。
	ID     string `json:"id,omitempty"`
	Status string `json:"status"`
	// URL は開くページ、Code は確認コード（取れるまで空）。
	URL  string `json:"url,omitempty"`
	Code string `json:"code,omitempty"`
	// Message は失敗したときの本体の標準エラー（絶対パスは出さない）、または文言キー
	//（AlSlime 側で失敗したとき。画面が表示言語へ直す）。
	Message string `json:"message,omitempty"`
}

// attempt は 1 回の開始（1 つの要求 ID）に対応する試み。状態は Manager.mu で守る。
type attempt struct {
	state  State
	cancel context.CancelFunc
	done   chan struct{}
	// ready は URL とコードがそろったとき、または読み取りが終わったときに閉じる。
	ready chan struct{}
}

// Manager はサインインの進行を 1 件だけ管理する。
type Manager struct {
	// Resolve は本体の実行ファイルパス解決。
	Resolve func() (string, error)
	// Env は本体に渡す環境変数（専用フォルダーを指すもの）。
	Env func() []string
	// Prepare は起動前にフォルダーを用意する（nil 可）。
	Prepare func() error
	// AuthFile は本体が書く認証ファイルの場所。SignOut が消す。空なら SignOut は何もしない。
	AuthFile string
	// Timeout は承認を待つ上限。0 なら既定（10 分）。
	Timeout time.Duration
	// Start は起動の差し替え口（テスト用）。nil なら本体を exec で起動する。
	Start func(ctx context.Context, exe string, env []string, stdout io.Writer, stderr io.Writer) error
	// AfterSignIn はサインインが終わったときに呼ぶ（nil 可。本体のモデル一覧の取り直しに使う）。
	AfterSignIn func()
	// AfterSignOut はサインアウトしたときに呼ぶ（nil 可。保存したモデル一覧を消すのに使う）。
	AfterSignOut func()

	// beginMu は Begin 同士を直列にする（前の試みを止めて新しい試みを登録するまで）。
	beginMu sync.Mutex
	// mu は seq・current と各試みの状態を守る。終了待ちの間は持たない。
	mu      sync.Mutex
	seq     int
	current *attempt
}

const (
	defaultTimeout = 10 * time.Minute
	// readyWait は Begin がページとコードがそろうのを待つ上限。間に合わなければ画面が取り直す。
	readyWait = 15 * time.Second
)

// Begin はサインインを始め、ページとコードがそろうまで（上限 readyWait）待って、
// この Begin が作った試みの状態を返す。進行中の試みがあれば止めてから始め直す（要求 ID が変わる）。
// 返す状態は常に自分の試みのもの。待っている間に別の Begin に置き換えられたときは、自分の試みの
// 終了状態（failed）を返し、新しい試みの ID・ページ・コードは返さない。
func (m *Manager) Begin(ctx context.Context) State {
	a := m.startAttempt()
	select {
	case <-a.ready:
	case <-time.After(readyWait):
	case <-ctx.Done():
	}
	return m.snapshot(a)
}

// startAttempt は進行中の試みを止め、新しい試みを登録して本体を起動する。
func (m *Manager) startAttempt() *attempt {
	m.beginMu.Lock()
	defer m.beginMu.Unlock()

	m.mu.Lock()
	prev := m.current
	m.mu.Unlock()
	m.stopAttempt(prev)

	a := &attempt{done: make(chan struct{}), ready: make(chan struct{})}
	m.mu.Lock()
	m.seq++
	a.state = State{ID: strconv.Itoa(m.seq), Status: StatusWaiting}
	m.current = a
	m.mu.Unlock()

	exe, err := m.Resolve()
	if err != nil {
		m.finish(a, StatusFailed, i18n.KeyErrorMuseExecutableNotFound)
		return a
	}
	if m.Prepare != nil {
		if err := m.Prepare(); err != nil {
			m.finish(a, StatusFailed, err.Error())
			return a
		}
	}
	timeout := m.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	// HTTP リクエストの ctx は使わない（応答後も承認待ちを続けるため）。
	runCtx, cancel := context.WithTimeout(context.Background(), timeout)
	m.mu.Lock()
	a.cancel = cancel
	m.mu.Unlock()
	env := os.Environ()
	if m.Env != nil {
		env = m.Env()
	}
	go m.run(runCtx, a, exe, env)
	return a
}

// finish は起動できなかった試みを終了状態にする（done・ready を閉じる）。
func (m *Manager) finish(a *attempt, status, message string) {
	m.mu.Lock()
	a.state.Status = status
	a.state.Message = message
	m.mu.Unlock()
	close(a.ready)
	close(a.done)
}

// stopAttempt は試み a を止めて終わるまで待つ。承認待ちでなければ何もしない。
// 止める対象は引数で受けた試みだけ（その間に current が替わっても別の試みには触らない）。
func (m *Manager) stopAttempt(a *attempt) {
	if a == nil {
		return
	}
	m.mu.Lock()
	cancel := a.cancel
	waiting := a.state.Status == StatusWaiting
	m.mu.Unlock()
	if !waiting || cancel == nil {
		return
	}
	cancel()
	<-a.done
}

// run は本体を動かし、標準出力からページとコードを拾い、終了で自分の試みの状態を確定する。
func (m *Manager) run(ctx context.Context, a *attempt, exe string, env []string) {
	defer a.cancel()
	defer close(a.done)
	pr, pw := io.Pipe()
	var stderr strings.Builder
	readDone := make(chan struct{})
	go func() {
		defer close(readDone)
		m.scan(pr, a)
	}()
	start := m.Start
	if start == nil {
		start = startLogin
	}
	err := start(ctx, exe, env, pw, &stderr)
	_ = pw.Close()
	<-readDone

	m.mu.Lock()
	// 承認前に取り消し・時間切れになったときは失敗にする。
	if err != nil || ctx.Err() != nil {
		a.state.Status = StatusFailed
		if msg := strings.TrimSpace(stderr.String()); msg != "" {
			a.state.Message = lastLine(msg)
		} else if ctx.Err() != nil {
			a.state.Message = ctx.Err().Error()
		} else {
			a.state.Message = err.Error()
		}
		m.mu.Unlock()
		return
	}
	a.state.Status = StatusDone
	a.state.Message = ""
	m.mu.Unlock()
	if m.AfterSignIn != nil {
		m.AfterSignIn()
	}
}

// scan は標準出力を行ごとに読み、開くページと確認コードを自分の試みに書く。
// 本体の出力は「Open this page to sign in:」「https://...」「confirm this code matches:」「XXXX-XXXX」の順。
func (m *Manager) scan(r io.Reader, a *attempt) {
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	expectCode := false
	signaled := false
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		m.mu.Lock()
		switch {
		case strings.HasPrefix(line, "https://"):
			a.state.URL = line
		case strings.Contains(strings.ToLower(line), "confirm this code"):
			expectCode = true
		case expectCode:
			a.state.Code = line
			expectCode = false
		}
		if !signaled && a.state.URL != "" && a.state.Code != "" {
			signaled = true
			close(a.ready)
		}
		m.mu.Unlock()
	}
	if !signaled {
		close(a.ready)
	}
}

// startLogin は本体を login で起動し、終了まで待つ（標準入力はつながない）。
func startLogin(ctx context.Context, exe string, env []string, stdout io.Writer, stderr io.Writer) error {
	command := exec.CommandContext(ctx, exe, "login")
	command.Env = env
	command.Stdout = stdout
	command.Stderr = stderr
	return process.RunCommandContext(ctx, command)
}

// snapshot は試み a の状態の写しを返す。
func (m *Manager) snapshot(a *attempt) State {
	m.mu.Lock()
	defer m.mu.Unlock()
	return a.state
}

// Status は今の試みの進み具合を返す。
func (m *Manager) Status() State {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.current == nil {
		return State{Status: StatusIdle}
	}
	return m.current.state
}

// Cancel は要求 ID が今の試みと一致するときだけ、その試みを止める。
// ID の照合と止める対象の取り出しを同じロック区間で行い、取り出した試みだけを止める
// （照合の後で試みが替わっても、新しい試みには触らない）。
// id が空なら今の試みを止める（画面が ID を持たない古い経路との互換）。
// 一致しない・進行中でないときは何もせず、今の状態を返す。
func (m *Manager) Cancel(id string) State {
	m.mu.Lock()
	target := m.current
	if target != nil && id != "" && target.state.ID != id {
		target = nil
	}
	m.mu.Unlock()
	m.stopAttempt(target)
	return m.Status()
}

// SignOut は進行中のサインインを止めてから認証ファイルを消す。ファイルが無ければ成功扱い。
func (m *Manager) SignOut() error {
	m.Close()
	if strings.TrimSpace(m.AuthFile) == "" {
		return nil
	}
	if err := os.Remove(m.AuthFile); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if m.AfterSignOut != nil {
		m.AfterSignOut()
	}
	return nil
}

// Close はサーバー終了時に進行中のサインインを止める。
func (m *Manager) Close() {
	m.mu.Lock()
	target := m.current
	m.mu.Unlock()
	m.stopAttempt(target)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}
