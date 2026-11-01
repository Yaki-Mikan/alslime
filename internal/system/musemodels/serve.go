package musemodels

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strings"

	"alslime/internal/domain/models"
	"alslime/internal/process"
)

// initialize で名乗る名前と、AlSlime からの接続の形の番号（本体の手順のバージョンではない）。
const (
	clientName    = "alslime"
	clientVersion = "1"
)

// 要求の ID。
const (
	initializeID = 1
	modelListID  = 2
)

// FetchModelList は本体を serve で起動し、initialize → initialized → model/list の順に送って
// モデル一覧を受け取る。受け取ったら標準入力を閉じて本体を終わらせる。
// model/list は試験中の手順のため、initialize で experimentalApi を求める。
func FetchModelList(ctx context.Context, exe string, env []string, cwd string) ([]models.MuseModel, error) {
	inR, inW := io.Pipe()
	outR, outW := io.Pipe()
	command := exec.CommandContext(ctx, exe, "serve", "--provider", "meta", "--no-session-log")
	command.Dir = cwd
	command.Env = env
	command.Stdin = inR
	command.Stdout = outW
	var stderr strings.Builder
	command.Stderr = &stderr

	runDone := make(chan error, 1)
	go func() {
		err := process.RunCommandContext(ctx, command)
		// 本体が終わったら、読み書きの両端を閉じて、こちらの待ちを解く。
		_ = outW.Close()
		_ = inR.Close()
		runDone <- err
	}()
	list, err := exchange(ctx, inW, outR)
	_ = inW.Close()
	runErr := <-runDone
	if err != nil {
		if detail := strings.TrimSpace(stderr.String()); detail != "" {
			return nil, fmt.Errorf("%w: %s", err, detail)
		}
		if runErr != nil {
			return nil, fmt.Errorf("%w: %v", err, runErr)
		}
		return nil, err
	}
	return list, nil
}

// rpcMessage は JSON-RPC 2.0 の 1 行（応答だけを使う）。
type rpcMessage struct {
	ID     *int64          `json:"id"`
	Method string          `json:"method"`
	Result json.RawMessage `json:"result"`
	Error  *struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
	} `json:"error"`
}

// exchange は w へ要求を書き、r から応答を読んでモデル一覧を返す。
func exchange(ctx context.Context, w io.Writer, r io.Reader) ([]models.MuseModel, error) {
	responses := make(chan rpcMessage)
	stop := make(chan struct{})
	defer close(stop)
	go readResponses(r, responses, stop)

	if err := writeLine(w, map[string]any{
		"jsonrpc": "2.0",
		"id":      initializeID,
		"method":  "initialize",
		"params": map[string]any{
			"clientInfo":   map[string]any{"name": clientName, "version": clientVersion},
			"capabilities": map[string]any{"experimentalApi": true},
		},
	}); err != nil {
		return nil, err
	}
	if _, err := waitResponse(ctx, responses, initializeID); err != nil {
		return nil, err
	}
	// initialized の通知を送らないと、次の要求は「Not initialized」で断られる。
	if err := writeLine(w, map[string]any{"jsonrpc": "2.0", "method": "initialized", "params": map[string]any{}}); err != nil {
		return nil, err
	}
	if err := writeLine(w, map[string]any{"jsonrpc": "2.0", "id": modelListID, "method": "model/list", "params": map[string]any{}}); err != nil {
		return nil, err
	}
	result, err := waitResponse(ctx, responses, modelListID)
	if err != nil {
		return nil, err
	}
	return parseModelList(result)
}

func writeLine(w io.Writer, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	_, err = w.Write(append(data, '\n'))
	return err
}

// readResponses は r を 1 行ずつ読み、応答（id があり method が無いもの）を out へ送る。
// stop が閉じた後も、本体の出力が詰まらないよう終わりまで読み捨てる。
func readResponses(r io.Reader, out chan<- rpcMessage, stop <-chan struct{}) {
	defer close(out)
	scanner := bufio.NewScanner(r)
	scanner.Buffer(make([]byte, 0, 64*1024), 16*1024*1024)
	for scanner.Scan() {
		var msg rpcMessage
		if err := json.Unmarshal(scanner.Bytes(), &msg); err != nil || msg.ID == nil || msg.Method != "" {
			continue
		}
		select {
		case out <- msg:
		case <-stop:
		}
	}
	_, _ = io.Copy(io.Discard, r)
}

func waitResponse(ctx context.Context, responses <-chan rpcMessage, id int64) (json.RawMessage, error) {
	for {
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case msg, ok := <-responses:
			if !ok {
				return nil, errors.New("muse serve exited before responding")
			}
			if *msg.ID != id {
				continue
			}
			if msg.Error != nil {
				return nil, fmt.Errorf("muse serve error %d: %s", msg.Error.Code, msg.Error.Message)
			}
			return msg.Result, nil
		}
	}
}

// parseModelList は model/list の結果からモデル一覧を取り出す。ID の無い行は捨てる。
func parseModelList(result json.RawMessage) ([]models.MuseModel, error) {
	var body struct {
		Models []struct {
			ModelID      string   `json:"modelId"`
			DisplayLabel string   `json:"displayLabel"`
			IsDefault    bool     `json:"isDefault"`
			Variants     []string `json:"variants"`
		} `json:"models"`
	}
	if err := json.Unmarshal(result, &body); err != nil {
		return nil, fmt.Errorf("muse serve model/list: %w", err)
	}
	out := make([]models.MuseModel, 0, len(body.Models))
	for _, m := range body.Models {
		id := strings.TrimSpace(m.ModelID)
		if id == "" {
			continue
		}
		efforts := make([]string, 0, len(m.Variants))
		for _, v := range m.Variants {
			if v = models.CleanMuseEffort(v); v != "" {
				efforts = append(efforts, v)
			}
		}
		out = append(out, models.MuseModel{ID: id, Label: strings.TrimSpace(m.DisplayLabel), Default: m.IsDefault, Efforts: efforts})
	}
	return out, nil
}
