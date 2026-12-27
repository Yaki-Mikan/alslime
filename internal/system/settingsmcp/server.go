// Package settingsmcp は Antigravity CLI へ会話の設定を渡す読み込みツールを提供する。
//
// CLI は作業フォルダーのプラグイン定義に従って自分自身の実行ファイルを子プロセスとして
// 起動し、標準入出力の MCP で呼び出す。呼び出しに付く会話 ID から、その会話のために
// 書き出した目録だけを引くため、ほかの会話の設定は返さない。
package settingsmcp

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"alslime/internal/config"
)

const (
	// Command は実行ファイルをこのサーバーとして起動する第 1 引数。第 2 引数は作業フォルダー。
	Command = "antigravity-settings-server"
	// ServerName / ToolName は CLI へ見せる名前。
	ServerName = "settings"
	ToolName   = "load_setting"

	// PartMaxBytes は 1 回の読み込みで渡す本文の上限。CLI はツールの結果を 48KiB で
	// 切り捨ててから AI へ渡すため、余裕を持たせてそれより小さく分ける。
	PartMaxBytes = 40 * 1024

	indexFileName = "settings_index.json"
	metaConvID    = "antigravity.google/conversation_id"
)

// Item は目録の 1 件。Path は本文を書き出したファイルの絶対パス。
type Item struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

var conversationIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$`)

func indexPath(root, conversationID string) (string, error) {
	if !conversationIDPattern.MatchString(conversationID) {
		return "", errors.New("invalid conversation id")
	}
	return filepath.Join(root, filepath.FromSlash(config.AntigravityContextTempDir), conversationID, indexFileName), nil
}

// SplitParts は本文を PartMaxBytes 以下へ分ける。分けた順につなぐと元の本文に戻る。
// 行の区切りで分け、1 行だけで上限を超える行は文字の途中で切れない位置で分ける。
func SplitParts(content string) []string {
	parts := []string{}
	for len(content) > PartMaxBytes {
		end := strings.LastIndexByte(content[:PartMaxBytes], '\n') + 1
		if end == 0 {
			end = PartMaxBytes
			for end > 0 && !utf8.RuneStart(content[end]) {
				end--
			}
		}
		parts = append(parts, content[:end])
		content = content[end:]
	}
	return append(parts, content)
}

// WriteIndex は会話で読める設定の目録を書き出す。
func WriteIndex(root, conversationID string, items []Item) error {
	path, err := indexPath(root, conversationID)
	if err != nil {
		return err
	}
	data, err := json.Marshal(items)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), config.DirPerm); err != nil {
		return err
	}
	return os.WriteFile(path, data, 0o600)
}

// RunIfRequested は args がこのサーバーの起動指定なら実行し、処理したかを返す。
// 標準出力は通信路のため、ほかの出力より前に呼ぶこと。
func RunIfRequested(args []string) (bool, error) {
	if len(args) != 3 || args[1] != Command {
		return false, nil
	}
	return true, Serve(os.Stdin, os.Stdout, args[2])
}

type request struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params struct {
		ProtocolVersion string         `json:"protocolVersion"`
		Name            string         `json:"name"`
		Arguments       map[string]any `json:"arguments"`
		Meta            map[string]any `json:"_meta"`
	} `json:"params"`
}

// Serve は in が閉じるまで要求へ順に応える。
func Serve(in io.Reader, out io.Writer, root string) error {
	decoder := json.NewDecoder(in)
	encoder := json.NewEncoder(out)
	encoder.SetEscapeHTML(false)
	for {
		var req request
		if err := decoder.Decode(&req); err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		}
		if len(req.ID) == 0 {
			continue // 通知には応えない
		}
		response := map[string]any{"jsonrpc": "2.0", "id": req.ID}
		if result := handle(req, root); result != nil {
			response["result"] = result
		} else {
			response["error"] = map[string]any{"code": -32601, "message": "method not found"}
		}
		if err := encoder.Encode(response); err != nil {
			return err
		}
	}
}

func handle(req request, root string) any {
	switch req.Method {
	case "initialize":
		return map[string]any{
			"protocolVersion": req.Params.ProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": ServerName, "version": "1"},
		}
	case "ping":
		return map[string]any{}
	case "tools/list":
		return map[string]any{"tools": []any{map[string]any{
			"name":        ToolName,
			"description": "この会話の設定（登場人物・場面・文体など）やユーザー入力を名前で1件読み込み、本文をそのまま返す。",
			"inputSchema": map[string]any{
				"type": "object",
				"properties": map[string]any{
					"name": map[string]any{"type": "string", "description": "設定の名前"},
					"part": map[string]any{"type": "integer", "minimum": 1, "description": "長い設定を分けて読むときの番号。省くと全文を返す"},
				},
				"required": []string{"name"},
			},
			"annotations": map[string]any{"readOnlyHint": true},
		}}}
	case "tools/call":
		text, err := load(req, root)
		if err != nil {
			return map[string]any{"content": textContent(err.Error()), "isError": true}
		}
		return map[string]any{"content": textContent(text)}
	default:
		return nil
	}
}

func textContent(text string) []any {
	return []any{map[string]any{"type": "text", "text": text}}
}

func load(req request, root string) (string, error) {
	if req.Params.Name != ToolName {
		return "", errors.New("unknown tool: " + req.Params.Name)
	}
	conversationID, _ := req.Params.Meta[metaConvID].(string)
	path, err := indexPath(root, conversationID)
	if err != nil {
		return "", errors.New("この会話の設定が見つかりません。")
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return "", errors.New("この会話の設定が見つかりません。")
	}
	var items []Item
	if err := json.Unmarshal(data, &items); err != nil {
		return "", errors.New("設定の目録を読めません。")
	}
	name, _ := req.Params.Arguments["name"].(string)
	names := make([]string, 0, len(items))
	for _, item := range items {
		if item.Name == name {
			content, err := os.ReadFile(item.Path)
			if err != nil {
				return "", errors.New("設定「" + name + "」を読めません。")
			}
			return selectPart(string(content), req.Params.Arguments["part"])
		}
		names = append(names, item.Name)
	}
	return "", errors.New("設定「" + name + "」はありません。読める設定: " + strings.Join(names, "、"))
}

func selectPart(content string, value any) (string, error) {
	if value == nil {
		return content, nil
	}
	parts := SplitParts(content)
	part, ok := value.(float64)
	if !ok || part != float64(int(part)) || part < 1 || int(part) > len(parts) {
		return "", fmt.Errorf("part は 1 から %d の整数で指定してください。", len(parts))
	}
	return parts[int(part)-1], nil
}
