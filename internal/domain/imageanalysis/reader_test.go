package imageanalysis

import (
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/config"
	"alslime/internal/coreapi"
	"alslime/internal/storage/paths"
)

func TestReader_Has(t *testing.T) {
	root := t.TempDir()
	reader := NewReader(paths.NewResolver(root))
	turnIndex := 1
	// ファイルが無ければ保持無し。
	if ok, err := reader.Has("session-1", "m1", "t1", nil, coreapi.ImageBackendComfyUI); err != nil || ok {
		t.Fatalf("absent file: ok=%v err=%v", ok, err)
	}

	dir := filepath.Join(root, filepath.FromSlash(config.ImageAnalysisDir))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatalf("MkdirAll failed: %v", err)
	}
	body := `{"sessionId":"session-1","messages":{"m1":{"t1":{"comfyui":{"response":"x"}},"#1":{"api":{"response":"y"}}}}}`
	if err := os.WriteFile(filepath.Join(dir, "session-1.json"), []byte(body), 0o644); err != nil {
		t.Fatalf("WriteFile failed: %v", err)
	}
	for _, tc := range []struct {
		name      string
		messageID string
		turnID    string
		turnIndex *int
		backend   string
		want      bool
	}{
		{"TURN IDのComfyUI側", "m1", "t1", nil, coreapi.ImageBackendComfyUI, true},
		{"TURN IDのAPI側は無い", "m1", "t1", nil, coreapi.ImageBackendAPI, false},
		{"TURN番号のAPI側", "m1", "", &turnIndex, coreapi.ImageBackendAPI, true},
		{"未知の生成方式はComfyUI側", "m1", "t1", nil, "bad", true},
		{"別のメッセージ", "m2", "t1", nil, coreapi.ImageBackendComfyUI, false},
		{"メッセージ全体は無い", "m1", "", nil, coreapi.ImageBackendComfyUI, false},
	} {
		ok, err := reader.Has("session-1", tc.messageID, tc.turnID, tc.turnIndex, tc.backend)
		if err != nil || ok != tc.want {
			t.Fatalf("%s: ok=%v err=%v want=%v", tc.name, ok, err, tc.want)
		}
	}
	// 不正なセッションIDは受け付けない。
	if _, err := reader.Has("../x", "m1", "t1", nil, coreapi.ImageBackendComfyUI); err == nil {
		t.Fatalf("不正なセッションIDを受け付けた")
	}
}
