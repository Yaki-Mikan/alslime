package sessions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"

	"alslime/internal/config"
	"alslime/internal/logging"
	"alslime/internal/storage/jsonstore"
)

// listIndexVersion は一覧の控えの形式番号。
// listIndexEntry・ListItem の項目や作り方を変えたら上げる（番号が違う控えは捨てて作り直す）。
const listIndexVersion = 2

// listIndexEntry は会話ファイル 1 件分の控え。
type listIndexEntry struct {
	// ModTime（UnixNano）と Size が今のファイルと一致する間だけ Item と Bindings を使う。
	ModTime int64 `json:"modTime"`
	Size    int64 `json:"size"`
	// Valid が偽なら会話として正しい形ではなく、一覧に出さない。
	Valid bool     `json:"valid"`
	Item  ListItem `json:"item"`
	// Bindings は会話が参照する各 CLI の履歴の ID。使われていない履歴の掃除で使う。
	Bindings Bindings `json:"bindings"`
}

// listIndexFile は控えの保存形式。Entries のキーは会話ファイルの名前。
type listIndexFile struct {
	Version int                       `json:"version"`
	Entries map[string]listIndexEntry `json:"entries"`
}

// listItems は一覧の要素を返す（順不同）。
func (s *Service) listItems(dir string, files []os.DirEntry) []ListItem {
	entries := s.syncListIndex(dir, files)
	items := make([]ListItem, 0, len(entries))
	for _, entry := range entries {
		if entry.Valid {
			items = append(items, entry.Item)
		}
	}
	return items
}

// syncListIndex は会話フォルダーの今の状態に控えを合わせ、その控えを返す。
// 返した控えは次に合わせるときも書き換えず、新しいものへ差し替える（呼び出し側は読むだけ）。
//
// 保存・削除の処理から控えを更新せず、毎回フォルダーの状態と見比べる。
// 会話ファイルは本プロセスの外（同期・削除のスクリプト等）からも変わるため。
func (s *Service) syncListIndex(dir string, files []os.DirEntry) map[string]listIndexEntry {
	s.listMu.Lock()
	defer s.listMu.Unlock()

	if s.listIndex == nil {
		s.listIndex = s.loadListIndex()
	}
	next := make(map[string]listIndexEntry, len(files))
	changed := false
	for _, file := range files {
		name := file.Name()
		// jsonstore の一時ファイルは ".tmp-*.json"（接頭辞 .tmp-）。
		// クラッシュで残った一時ファイルをセッションとして列挙しない。
		if file.IsDir() || !strings.HasSuffix(name, ".json") || strings.HasPrefix(name, ".tmp") {
			continue
		}
		path := filepath.Join(dir, name)
		// 本文より先に調べる。読む間に保存されても、次回に差が出て読み直せる。
		info, err := os.Stat(path)
		if err != nil {
			continue
		}
		modTime, size := info.ModTime().UnixNano(), info.Size()
		entry, ok := s.listIndex[name]
		if !ok || entry.ModTime != modTime || entry.Size != size {
			entry, err = s.readListEntry(path)
			if err != nil {
				// 読めなかったファイルは控えず、次の機会に読み直す。
				continue
			}
			entry.ModTime, entry.Size = modTime, size
			changed = true
		}
		next[name] = entry
	}
	// 数が違えば、消えたファイルの控えが残っている。
	if len(next) != len(s.listIndex) {
		changed = true
	}
	s.listIndex = next
	if changed {
		if err := s.saveListIndex(next); err != nil {
			logging.Warn("会話一覧の控えの保存に失敗: %v", err)
		}
	}
	return next
}

// readListEntry は会話ファイルを読み、控えの中身を作る（更新時刻と大きさは呼び出し側が入れる）。
// 会話として正しい形でなければ Valid が偽になる。
func (s *Service) readListEntry(path string) (listIndexEntry, error) {
	if s.onListRead != nil {
		s.onListRead(filepath.Base(path))
	}
	var session sessionMeta
	if err := jsonstore.ReadJSON(path, &session); err != nil {
		return listIndexEntry{}, err
	}
	if !validSessionMeta(session) {
		return listIndexEntry{}, nil
	}
	var ssrp ssrpMetaInfo
	if len(session.SSRPSettings) > 0 {
		// 抜粋のデコード失敗はツールチップ情報なしとして一覧表示を続行する。
		_ = json.Unmarshal(session.SSRPSettings, &ssrp)
	}
	return listIndexEntry{Valid: true, Bindings: session.Bindings, Item: ListItem{
		Title:      session.Title,
		ID:         session.SessionID,
		Timestamp:  parseTimeMs(session.LastUpdated),
		IsSSRP:     session.IsSSRP,
		ModelType:  session.Bindings.ActiveModelType,
		PresetName: strings.TrimSpace(ssrp.PresetName),
		Characters: characterDisplayNames(ssrp.Characters),
		Situations: fileDisplayNames(ssrp.Situations),
	}}, nil
}

// loadListIndex は保存済みの控えを読む。無い・壊れている・形式番号が違うなら空を返す。
func (s *Service) loadListIndex() map[string]listIndexEntry {
	empty := map[string]listIndexEntry{}
	path, err := s.resolver.ResolveExisting(config.SessionListIndexFile)
	if err != nil {
		return empty
	}
	var file listIndexFile
	if err := jsonstore.ReadJSON(path, &file); err != nil || file.Version != listIndexVersion || file.Entries == nil {
		return empty
	}
	return file.Entries
}

func (s *Service) saveListIndex(entries map[string]listIndexEntry) error {
	path, err := s.resolver.ResolveForCreateMkdirAll(config.SessionListIndexFile, config.DirPerm)
	if err != nil {
		return err
	}
	return jsonstore.WriteJSON(path, listIndexFile{Version: listIndexVersion, Entries: entries})
}
