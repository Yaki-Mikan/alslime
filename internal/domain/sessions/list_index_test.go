package sessions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"testing"

	"alslime/internal/config"
	"alslime/internal/storage/jsonstore"
	"alslime/internal/storage/paths"
)

// newListService は一覧作成で本文を読んだファイル名を記録する Service を作る。
func newListService(root string) (*Service, *[]string) {
	reads := &[]string{}
	service := New(paths.NewResolver(root))
	service.onListRead = func(name string) { *reads = append(*reads, name) }
	return service, reads
}

func writeListSession(t *testing.T, root, id, title, updated string) string {
	t.Helper()
	session := testSession(id)
	session.Title = title
	session.LastUpdated = updated
	session.IsSSRP = true
	session.SSRPSettings = map[string]any{
		"presetName": "プリセット",
		"characters": []string{"roleplay/characters/雪/settings/雪_v2.md"},
	}
	dir := filepath.Join(root, filepath.FromSlash(config.UnifiedSessionsDir))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, id+".json")
	if err := jsonstore.WriteJSON(path, session); err != nil {
		t.Fatal(err)
	}
	return path
}

func mustList(t *testing.T, service *Service) []ListItem {
	t.Helper()
	items, err := service.List()
	if err != nil {
		t.Fatalf("List() error = %v", err)
	}
	return items
}

// listJSON は画面へ送る形にそろえる（空の配列と nil はどちらも省かれる）。
func listJSON(t *testing.T, items []ListItem) string {
	t.Helper()
	data, err := json.Marshal(items)
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func titles(items []ListItem) []string {
	out := []string{}
	for _, item := range items {
		out = append(out, item.Title)
	}
	return out
}

func wantReads(t *testing.T, reads *[]string, want ...string) {
	t.Helper()
	got := append([]string{}, *reads...)
	sort.Strings(got)
	if len(got) != len(want) || (len(want) > 0 && !reflect.DeepEqual(got, want)) {
		t.Fatalf("読んだファイル = %v, want %v", got, want)
	}
	*reads = nil
}

func TestList_変わった会話だけを読み直す(t *testing.T) {
	t.Parallel()
	root := testRoot(t)
	writeListSession(t, root, "a", "古い", "2026-01-01T00:00:00Z")
	pathB := writeListSession(t, root, "b", "新しい", "2026-02-01T00:00:00Z")
	service, reads := newListService(root)

	first := mustList(t, service)
	if got := titles(first); !reflect.DeepEqual(got, []string{"新しい", "古い"}) {
		t.Fatalf("並び = %v", got)
	}
	if !reflect.DeepEqual(first[0].Characters, []string{"雪"}) || first[0].PresetName != "プリセット" {
		t.Fatalf("内容 = %+v", first[0])
	}
	wantReads(t, reads, "a.json", "b.json")

	if again := mustList(t, service); listJSON(t, again) != listJSON(t, first) {
		t.Fatalf("控えからの一覧が違う: %+v", again)
	}
	wantReads(t, reads)

	// 起動し直しても、保存した控えから同じ一覧を返す。
	restarted, restartedReads := newListService(root)
	if again := mustList(t, restarted); listJSON(t, again) != listJSON(t, first) {
		t.Fatalf("起動し直した後の一覧が違う: %+v", again)
	}
	wantReads(t, restartedReads)

	// Service を通さない変更・追加・削除も反映する。
	writeListSession(t, root, "a", "書き換えた題", "2026-03-01T00:00:00Z")
	writeListSession(t, root, "c", "追加", "2026-04-01T00:00:00Z")
	if err := os.Remove(pathB); err != nil {
		t.Fatal(err)
	}
	if got := titles(mustList(t, service)); !reflect.DeepEqual(got, []string{"追加", "書き換えた題"}) {
		t.Fatalf("変更後 = %v", got)
	}
	wantReads(t, reads, "a.json", "c.json")

	if _, err := service.UpdateTitle("a", "Serviceで変更"); err != nil {
		t.Fatal(err)
	}
	if got := titles(mustList(t, service)); !reflect.DeepEqual(got, []string{"Serviceで変更", "追加"}) {
		t.Fatalf("題の変更後 = %v", got)
	}
	wantReads(t, reads, "a.json")
}

func TestList_使えない控えは作り直す(t *testing.T) {
	t.Parallel()
	for name, content := range map[string]string{
		"壊れている":  `{"version":`,
		"形式番号違い": `{"version":-1,"entries":{}}`,
		"中身なし":   `{"version":1}`,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			root := testRoot(t)
			writeListSession(t, root, "a", "題", "2026-01-01T00:00:00Z")
			index := filepath.Join(root, filepath.FromSlash(config.SessionListIndexFile))
			if err := os.MkdirAll(filepath.Dir(index), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(index, []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}
			service, reads := newListService(root)
			if got := titles(mustList(t, service)); !reflect.DeepEqual(got, []string{"題"}) {
				t.Fatalf("一覧 = %v", got)
			}
			wantReads(t, reads, "a.json")
		})
	}
}

func TestList_控えを保存できなくても返す(t *testing.T) {
	t.Parallel()
	root := testRoot(t)
	writeListSession(t, root, "a", "題", "2026-01-01T00:00:00Z")
	// 保存先と同じ名前のフォルダーを置き、書き込みを失敗させる。
	if err := os.MkdirAll(filepath.Join(root, filepath.FromSlash(config.SessionListIndexFile), "x"), 0o755); err != nil {
		t.Fatal(err)
	}
	service, _ := newListService(root)
	if got := titles(mustList(t, service)); !reflect.DeepEqual(got, []string{"題"}) {
		t.Fatalf("一覧 = %v", got)
	}
}

func TestList_会話でないファイルは出さず読めないファイルは読み直す(t *testing.T) {
	t.Parallel()
	root := testRoot(t)
	path := writeListSession(t, root, "a", "題", "2026-01-01T00:00:00Z")
	dir := filepath.Dir(path)
	for name, content := range map[string]string{"other.json": `{"x":1}`, "broken.json": `{`, ".tmp-1.json": `{}`} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	service, reads := newListService(root)
	if got := titles(mustList(t, service)); !reflect.DeepEqual(got, []string{"題"}) {
		t.Fatalf("一覧 = %v", got)
	}
	wantReads(t, reads, "a.json", "broken.json", "other.json")
	mustList(t, service)
	wantReads(t, reads, "broken.json")
}

func TestLiveNativeSessionIDs_変わった会話だけを読み直す(t *testing.T) {
	t.Parallel()
	root := testRoot(t)
	service, reads := newListService(root)
	save := func(service *Service, id string, bindings Bindings) {
		t.Helper()
		session := testSession(id)
		session.Bindings = bindings
		if err := service.Save(session); err != nil {
			t.Fatal(err)
		}
	}
	want := func(service *Service, model ModelType, ids ...string) {
		t.Helper()
		live, err := service.LiveNativeSessionIDs()
		if err != nil {
			t.Fatal(err)
		}
		got := []string{}
		for id := range live[model] {
			got = append(got, id)
		}
		sort.Strings(got)
		if len(got) != len(ids) || (len(ids) > 0 && !reflect.DeepEqual(got, ids)) {
			t.Fatalf("%s の ID = %v, want %v", model, got, ids)
		}
	}
	save(service, "a", Bindings{ActiveModelType: ModelClaude, Claude: &Binding{NativeSessionID: "claude-1"}, Gemini: &Binding{NativeSessionID: "gemini-1"}})
	save(service, "b", Bindings{ActiveModelType: ModelAntigravity, Antigravity: &Binding{NativeSessionID: "anti-1"}, Muse: &Binding{NativeSessionID: "muse-1"}})

	// 一覧を作った後の掃除は、本文を読まずに同じ控えを使う。
	mustList(t, service)
	wantReads(t, reads, "a.json", "b.json")
	want(service, ModelClaude, "claude-1")
	want(service, ModelGemini, "gemini-1")
	want(service, ModelAntigravity, "anti-1")
	want(service, ModelMuse, "muse-1")
	wantReads(t, reads)

	// 起動し直しても、保存した控えから同じ ID を返す。
	restarted, restartedReads := newListService(root)
	want(restarted, ModelClaude, "claude-1")
	want(restarted, ModelMuse, "muse-1")
	wantReads(t, restartedReads)

	// 別のところから ID が変わっても、必ず新しい ID を返す。
	save(New(paths.NewResolver(root)), "a", Bindings{ActiveModelType: ModelClaude, Claude: &Binding{NativeSessionID: "claude-22"}})
	want(service, ModelClaude, "claude-22")
	want(service, ModelGemini)
	want(service, ModelAntigravity, "anti-1")
	wantReads(t, reads, "a.json")
}

func TestApplySSRPSettings_変更が無ければ保存しない(t *testing.T) {
	t.Parallel()
	root := testRoot(t)
	path := writeListSession(t, root, "a", "題", "2026-01-01T00:00:00Z")
	service := New(paths.NewResolver(root))
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := service.ApplySSRPSettings("a", nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got.LastUpdated != "2026-01-01T00:00:00Z" || got.SSRPSettings["presetName"] != "プリセット" {
		t.Fatalf("今の内容が返らない: %+v", got)
	}
	if after, err := os.ReadFile(path); err != nil || string(after) != string(before) {
		t.Fatalf("ファイルが変わった: %v", err)
	}

	suppress := true
	if _, err := service.ApplySSRPSettings("a", map[string]any{"presetName": "変更"}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := service.ApplySSRPSettings("a", nil, &suppress); err != nil {
		t.Fatal(err)
	}
	saved, err := service.Read("a")
	if err != nil {
		t.Fatal(err)
	}
	if saved.SSRPSettings["presetName"] != "変更" || saved.UIState["suppressSSRPApplyConfirm"] != true || saved.LastUpdated == "2026-01-01T00:00:00Z" {
		t.Fatalf("変更が保存されない: %+v", saved)
	}
	if _, err := service.ApplySSRPSettings("無い会話", nil, nil); err == nil {
		t.Fatal("無い会話はエラーになる")
	}
}
