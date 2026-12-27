package settingsmcp

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf8"
)

const testConversation = "0aad16f4-6574-492c-9a5b-1ad71b94c5fd"

func call(t *testing.T, root, conversationID, args string) (string, bool) {
	t.Helper()
	in := fmt.Sprintf(`{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"load_setting","arguments":%s,"_meta":{"antigravity.google/conversation_id":%q}}}`, args, conversationID)
	var out bytes.Buffer
	if err := Serve(strings.NewReader(in), &out, root); err != nil {
		t.Fatal(err)
	}
	var res struct {
		ID     int `json:"id"`
		Result struct {
			Content []struct{ Text string }
			IsError bool
		} `json:"result"`
	}
	if err := json.Unmarshal(out.Bytes(), &res); err != nil || res.ID != 7 || len(res.Result.Content) != 1 {
		t.Fatalf("応答が1件ではない: %s (%v)", out.String(), err)
	}
	return res.Result.Content[0].Text, res.Result.IsError
}

func TestServe_会話の設定だけを名前と番号で返す(t *testing.T) {
	root := t.TempDir()
	long := strings.Repeat("設定の行\n", 9000)
	path := filepath.Join(root, "a.md")
	if err := os.WriteFile(path, []byte(long), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := WriteIndex(root, testConversation, []Item{{Name: "場面：自宅", Path: path}}); err != nil {
		t.Fatal(err)
	}
	if got, isErr := call(t, root, testConversation, `{"name":"場面：自宅"}`); isErr || got != long {
		t.Fatalf("全文が返らない: isErr=%v len=%d", isErr, len(got))
	}
	if got, isErr := call(t, root, testConversation, `{"name":"場面：自宅","part":2}`); isErr || got != SplitParts(long)[1] {
		t.Fatalf("2番目が返らない: isErr=%v len=%d", isErr, len(got))
	}
	for name, tc := range map[string][2]string{
		"範囲外の番号":  {testConversation, `{"name":"場面：自宅","part":99}`},
		"無い名前":    {testConversation, `{"name":"a.md"}`},
		"ほかの会話":   {"11111111-6574-492c-9a5b-1ad71b94c5fd", `{"name":"場面：自宅"}`},
		"番号でない会話": {"../" + testConversation, `{"name":"場面：自宅"}`},
	} {
		if got, isErr := call(t, root, tc[0], tc[1]); !isErr {
			t.Fatalf("%s: エラーにならない: %.40s", name, got)
		}
	}
}

func TestServe_知らない要求はエラーを返して続ける(t *testing.T) {
	var out bytes.Buffer
	in := `{"id":1,"method":"server/discover","params":{}}{"id":2,"method":"initialize","params":{"protocolVersion":"2025-11-25"}}{"id":3,"method":"tools/list"}`
	if err := Serve(strings.NewReader(in), &out, t.TempDir()); err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 3 || !strings.Contains(lines[0], `"error"`) || !strings.Contains(lines[1], `"2025-11-25"`) || !strings.Contains(lines[2], ToolName) {
		t.Fatalf("応答が違う: %s", out.String())
	}
}

func TestSplitParts_つなぐと元に戻り上限を超えない(t *testing.T) {
	for name, content := range map[string]string{
		"空":     "",
		"短い":    "一行",
		"複数行":   strings.Repeat("設定の行\n", 9000),
		"改行の無い": strings.Repeat("あ", 40000),
	} {
		parts := SplitParts(content)
		if strings.Join(parts, "") != content {
			t.Fatalf("%s: つないでも元に戻らない", name)
		}
		for _, part := range parts {
			if len(part) > PartMaxBytes || !utf8.ValidString(part) {
				t.Fatalf("%s: 上限を超えたか文字の途中で切れた: %d", name, len(part))
			}
		}
	}
}
