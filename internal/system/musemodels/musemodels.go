// Package musemodels は Muse Code 本体のモデル一覧（serve の model/list）を取得して保存し、
// models パッケージへ登録する。
//
// 一覧と各モデルで選べる推論の深さは、プランと本体の更新で変わる。そのため AlSlime には
// 書かず、サインイン済みの本体から取る。未サインインの本体は空の一覧を返すので、空のときは
// 保存しない。保存先は AlSlime 専用フォルダー（AuthDir 配下）で、画像生成サイドカーも
// 同じファイルを読む。
package musemodels

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"alslime/internal/domain/models"
	"alslime/internal/logging"
	"alslime/internal/system/museenv"
)

// Catalog は保存する一覧。
type Catalog struct {
	// FetchedAtMs は取得した時刻（UNIX ミリ秒）。
	FetchedAtMs int64 `json:"fetchedAtMs"`
	// Executable は取得したときの本体の実行ファイル。名前にバージョンが入るので、本体の更新を見分けられる。
	Executable string             `json:"executable"`
	Models     []models.MuseModel `json:"models"`
}

// Store は一覧の保存口。
type Store struct {
	path string
	mu   sync.Mutex
}

// NewStore は WORKSPACE_ROOT 配下の保存先を使う Store を返す。
func NewStore(workspaceRoot string) *Store {
	return &Store{path: museenv.ModelsFile(workspaceRoot)}
}

// Load は保存した一覧を返す。無い・読めない・空のときは ok=false。
func (s *Store) Load() (Catalog, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.path)
	if err != nil {
		return Catalog{}, false
	}
	var c Catalog
	if err := json.Unmarshal(data, &c); err != nil || len(c.Models) == 0 {
		return Catalog{}, false
	}
	return c, true
}

// Save は一覧を書く。本体と画像生成サイドカーは別プロセスなので、一意の一時ファイルへ書き終えてから置き換える。
func (s *Store) Save(c Catalog) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(s.path)+".*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

// Remove は保存した一覧を消す。無ければ何もしない。
func (s *Store) Remove() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.Remove(s.path); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

// EffortsFor は保存した一覧から、モデルで選べる推論の深さの段階を返す。
// 画像生成サイドカーは本体とは別プロセスで models の登録を共有しないため、送るたびにファイルから引く。
func (s *Store) EffortsFor(model string) []string {
	c, ok := s.Load()
	if !ok {
		return nil
	}
	return models.MuseEffortsIn(c.Models, model)
}

// Fetcher は本体からモデル一覧を取る関数（差し替え口）。
type Fetcher func(ctx context.Context, exe string, env []string, cwd string) ([]models.MuseModel, error)

const (
	defaultTimeout       = 30 * time.Second
	defaultRetryInterval = time.Minute
	defaultMaxAge        = 10 * time.Minute
)

// Manager は一覧の取得・保存・models への登録を受け持つ。取得は同時に 1 つだけ動かす。
type Manager struct {
	Store *Store
	// Resolve は本体の実行ファイルパス解決。
	Resolve func() (string, error)
	// Env は本体に渡す環境変数（専用フォルダーを指すもの）。
	Env func() []string
	// Cwd は本体の作業ディレクトリ（WORKSPACE_ROOT）。
	Cwd string
	// AuthFile は資格情報の場所。無ければ取得しない（未サインインの本体は空の一覧を返すため）。
	AuthFile string
	// Timeout は 1 回の取得の上限。0 なら既定（30 秒）。
	Timeout time.Duration
	// RetryInterval は EnsureFresh が取り直しを試みる間隔の下限。0 なら既定（1 分）。
	RetryInterval time.Duration
	// MaxAge は保存した一覧を新しいとみなす長さ。過ぎたら EnsureFresh が取り直す。0 なら既定（10 分）。
	MaxAge time.Duration
	// Fetch は取得の差し替え口（テスト用）。nil なら本体を serve で起動して取る。
	Fetch Fetcher
	// Now は時刻の差し替え口（テスト用）。
	Now func() time.Time

	mu      sync.Mutex
	running bool
	closed  bool
	lastTry time.Time
	cancel  context.CancelFunc
	done    chan struct{}
}

// Start は保存した一覧を登録し、裏で取り直す（サーバー起動時）。
func (m *Manager) Start() {
	if c, ok := m.Store.Load(); ok {
		models.SetMuseCatalog(c.Models)
	}
	m.RefreshAsync()
}

// RefreshAsync は裏で取り直す。取得中・終了後は何もしない。
func (m *Manager) RefreshAsync() {
	ctx, done, ok := m.begin()
	if !ok {
		return
	}
	go func() {
		if err := m.refresh(ctx, done); err != nil {
			logging.Error("musemodels: failed to fetch the Muse Code model list: %v", err)
		}
	}()
}

// Refresh は取り直して、終わるまで待つ。取得中・終了後は何もしない。
func (m *Manager) Refresh() error {
	ctx, done, ok := m.begin()
	if !ok {
		return nil
	}
	return m.refresh(ctx, done)
}

// EnsureFresh は、保存した一覧が無いか、本体の実行ファイルが保存したときと違うか、
// 保存から MaxAge が過ぎていれば、裏で取り直す。使えるモデルはプランの変更でも変わり、
// それは本体の実行ファイルからは見分けられないため、時間でも取り直す。
// 一覧を求められるたびに本体を起動しないよう、試みは RetryInterval ごとに 1 回までにする。
func (m *Manager) EnsureFresh() {
	if c, ok := m.Store.Load(); ok {
		exe, err := m.Resolve()
		if err != nil {
			return
		}
		fresh := m.now().Sub(time.UnixMilli(c.FetchedAtMs)) < m.maxAge()
		if fresh && filepath.Clean(exe) == filepath.Clean(c.Executable) {
			return
		}
	}
	m.mu.Lock()
	recent := !m.lastTry.IsZero() && m.now().Sub(m.lastTry) < m.retryInterval()
	m.mu.Unlock()
	if recent {
		return
	}
	m.RefreshAsync()
}

// Clear は保存した一覧を消し、登録も外す（サインアウトしたとき）。
func (m *Manager) Clear() {
	if err := m.Store.Remove(); err != nil {
		logging.Error("musemodels: failed to remove the saved Muse Code model list: %v", err)
	}
	models.SetMuseCatalog(nil)
}

// Close はサーバー終了時に取得を止め、終わるまで待つ。以後は取得しない。
func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	cancel, done := m.cancel, m.done
	m.mu.Unlock()
	if cancel != nil {
		cancel()
		<-done
	}
}

// begin は取得を 1 つ始める印を付ける。取得中・終了後は ok=false。
func (m *Manager) begin() (context.Context, chan struct{}, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.running || m.closed {
		return nil, nil, false
	}
	timeout := m.Timeout
	if timeout <= 0 {
		timeout = defaultTimeout
	}
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	done := make(chan struct{})
	m.running = true
	m.lastTry = m.now()
	m.cancel = cancel
	m.done = done
	return ctx, done, true
}

func (m *Manager) end(done chan struct{}) {
	m.mu.Lock()
	cancel := m.cancel
	m.running = false
	m.cancel = nil
	m.done = nil
	m.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	close(done)
}

// refresh は本体から一覧を取り、空でなければ保存して登録する。
func (m *Manager) refresh(ctx context.Context, done chan struct{}) error {
	defer m.end(done)
	if !m.signedIn() {
		return nil
	}
	exe, err := m.Resolve()
	if err != nil {
		// 本体が無いのは異常ではない（Muse Code を使っていない）。
		return nil
	}
	env := os.Environ()
	if m.Env != nil {
		env = m.Env()
	}
	fetch := m.Fetch
	if fetch == nil {
		fetch = FetchModelList
	}
	list, err := fetch(ctx, exe, env, m.Cwd)
	if err != nil {
		return err
	}
	// 取得の間にサインアウトしていたら保存しない（消した一覧を戻さない）。
	if len(list) == 0 || !m.signedIn() {
		return nil
	}
	if err := m.Store.Save(Catalog{FetchedAtMs: m.now().UnixMilli(), Executable: exe, Models: list}); err != nil {
		return err
	}
	models.SetMuseCatalog(list)
	return nil
}

func (m *Manager) signedIn() bool {
	if strings.TrimSpace(m.AuthFile) == "" {
		return true
	}
	_, err := os.Stat(m.AuthFile)
	return err == nil
}

func (m *Manager) now() time.Time {
	if m.Now != nil {
		return m.Now()
	}
	return time.Now()
}

func (m *Manager) retryInterval() time.Duration {
	if m.RetryInterval > 0 {
		return m.RetryInterval
	}
	return defaultRetryInterval
}

func (m *Manager) maxAge() time.Duration {
	if m.MaxAge > 0 {
		return m.MaxAge
	}
	return defaultMaxAge
}
