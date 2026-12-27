package firstrun

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"

	"alslime/internal/domain/configeditor"
)

func TestEnsure_NovelAI用の指示文に差し込み口がそろい短縮版は5000文字以下(t *testing.T) {
	root := t.TempDir()
	if err := Ensure(root); err != nil {
		t.Fatalf("Ensure: %v", err)
	}
	slots := []string{"{CAST}", "{PROMPT_BUDGET}", "{TARGET_CHARACTER}", "{MAX_PERSONS}", "{REGISTERED_TAGS}", "{CHARACTER_OUTFITS}", "{SOUND_EFFECTS}"}
	count := 0
	for _, d := range configeditor.ComfyDirectives() {
		if d.Backend != configeditor.ComfyDirectiveBackendAPI {
			continue
		}
		count++
		data, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(d.File)))
		if err != nil {
			t.Fatal(err)
		}
		text := string(data)
		for _, slot := range slots {
			if strings.Count(text, slot) != 1 {
				t.Errorf("%s: %s が %d 個ある", d.ID, slot, strings.Count(text, slot))
			}
			text = strings.ReplaceAll(text, slot, "")
		}
		if n := utf8.RuneCountInString(text); strings.HasSuffix(d.ID, "_short") && n > 5000 {
			t.Errorf("%s: %d 文字", d.ID, n)
		}
	}
	if count != 12 {
		t.Fatalf("API サービス用の指示文は 12 個のはず: %d", count)
	}
}
