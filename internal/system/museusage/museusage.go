// Package museusage は Muse Code の直近の利用状況を保存・読み出す。
//
// Muse Code には利用状況だけを問い合わせる手段が無い（起動したばかりの常駐ホストの
// 問い合わせは空を返す）。そのため、送信のたびに本体が返す使用率（5 時間枠・週間枠）を
// core 側のエンジンがここへ渡し、画面はその直近の値を出す。
// 保存先は AlSlime 専用フォルダー（AuthDir 配下）で、バックアップ・設定パックの対象外。
//
// 本体と画像生成サイドカーは別プロセスから同じファイルへ書く。Mutex では排他できないため、
// 保存ごとに一意の一時ファイルへ書き終えてから置き換える（置き換えは原子的）。
package museusage

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"

	"alslime/internal/coreapi"
	"alslime/internal/system/museenv"
)

// Store は利用状況の保存口。
type Store struct {
	path string
	mu   sync.Mutex
}

// NewStore は WORKSPACE_ROOT 配下の保存先を使う Store を返す。
func NewStore(workspaceRoot string) *Store {
	return &Store{path: museenv.UsageFile(workspaceRoot)}
}

// Record は利用状況を書く。失敗は呼び出し側へ返さない（送信の成否に影響させないため）。
func (s *Store) Record(usage coreapi.MuseUsage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = writeAtomic(s.path, usage)
}

// writeAtomic は同じフォルダーに一意の一時ファイルを作って書き、閉じてから置き換える。
// 失敗時に消すのは自分が作った一時ファイルだけ。
func writeAtomic(path string, usage coreapi.MuseUsage) error {
	data, err := json.Marshal(usage)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, filepath.Base(path)+".*.tmp")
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
	if err := os.Chmod(tmpName, 0o600); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

// Load は保存された利用状況を返す。無い・読めないときは ok=false。
func (s *Store) Load() (coreapi.MuseUsage, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.path)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return coreapi.MuseUsage{}, false
		}
		return coreapi.MuseUsage{}, false
	}
	var usage coreapi.MuseUsage
	if err := json.Unmarshal(data, &usage); err != nil {
		return coreapi.MuseUsage{}, false
	}
	if usage.ObservedAtMs == 0 {
		return coreapi.MuseUsage{}, false
	}
	return usage, true
}
