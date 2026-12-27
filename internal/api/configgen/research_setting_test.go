package configgen

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/config"
	"alslime/internal/domain/configeditor"
	"alslime/internal/domain/configgenjobs"
	"alslime/internal/storage/paths"
)

func TestResearchList_生成と同じ保存先で状態を判定し削除も反映する(t *testing.T) {
	root := t.TempDir()
	category, _ := configeditor.FindCategory("character")
	write := func(rel string) string {
		t.Helper()
		abs := filepath.Join(root, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(abs), config.DirPerm); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(abs, []byte("内容"), config.FilePerm); err != nil {
			t.Fatal(err)
		}
		return abs
	}
	// メモは別フォルダ、設定はキャラクター名のフォルダに置く。
	write(configgenjobs.ResearchMemoRelPath(category.Dir, "調査資料", "作成済み"))
	write(configgenjobs.ResearchMemoRelPath(category.Dir, "調査資料", "未作成"))
	settingPath := write(configgenjobs.SettingRelPathFor(true, category.Dir, "作成済み"))
	handler := handleResearchList(Deps{Resolver: paths.NewResolver(root)})
	read := func() map[string]researchListEntry {
		t.Helper()
		req := httptest.NewRequest("GET", "/", nil)
		req.SetPathValue(pathParamCategoryID, category.ID)
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		var body struct {
			Files []researchListEntry `json:"files"`
		}
		if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		entries := map[string]researchListEntry{}
		for _, entry := range body.Files {
			entries[entry.CharacterName] = entry
		}
		return entries
	}
	entries := read()
	if len(entries) != 2 || entries["未作成"].SettingStatus != researchSettingMissing {
		t.Fatalf("未作成の判定が不正です: %#v", entries)
	}
	created := entries["作成済み"]
	if created.SettingStatus != researchSettingCreated || created.Setting == nil || created.Setting.DirName != "作成済み" {
		t.Fatalf("設定の所在が不正です: %#v", created)
	}
	if err := os.Remove(settingPath); err != nil {
		t.Fatal(err)
	}
	if read()["作成済み"].SettingStatus != researchSettingMissing {
		t.Fatal("削除が反映されません")
	}
	if err := os.Mkdir(settingPath, config.DirPerm); err != nil {
		t.Fatal(err)
	}
	if read()["作成済み"].SettingStatus != researchSettingUnknown {
		t.Fatal("ディレクトリを設定ファイルと誤判定しています")
	}
}
