package parameters

import (
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/storage/paths"
)

func TestPresetStore_読めないファイルには保存も削除もしない(t *testing.T) {
	broken := map[string]string{
		"途中で切れている": `{"schemaId":"default","presets":[{"name":"残す","parameterGroups":{}}`,
		"一覧の形が違う":  `{"schemaId":"default","presets":{"name":"残す"}}`,
		"全体の形が違う":  `[{"name":"残す"}]`,
	}
	for name, content := range broken {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			store := NewPresetStore(paths.NewResolver(root), testDefaultDir)
			if _, err := store.Save("default", "残す", map[string]any{}); err != nil {
				t.Fatalf("ファイルが無い状態からの保存に失敗: %v", err)
			}
			files, err := filepath.Glob(filepath.Join(root, filepath.FromSlash(testDefaultDir), "*.json"))
			if err != nil || len(files) != 1 {
				t.Fatalf("プリセットのファイルが1つあるべき: %v err=%v", files, err)
			}
			if err := os.WriteFile(files[0], []byte(content), 0o644); err != nil {
				t.Fatal(err)
			}

			if _, err := store.Save("default", "新しい", map[string]any{}); err == nil {
				t.Error("保存は失敗を返すべき")
			}
			if err := store.Delete("default", "残す"); err == nil {
				t.Error("削除は失敗を返すべき")
			}
			if _, err := store.List("default"); err == nil {
				t.Error("一覧は失敗を返すべき")
			}
			if got, err := os.ReadFile(files[0]); err != nil || string(got) != content {
				t.Fatalf("ファイルの中身は変わらないべき: %q err=%v", got, err)
			}
		})
	}
}
