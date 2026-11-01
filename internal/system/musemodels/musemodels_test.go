package musemodels

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"alslime/internal/domain/models"
	"alslime/internal/system/museenv"
)

// realModelList は実機の model/list の結果（項目は本体が返したまま）。
const realModelList = `{"providerId":"meta","profileId":"tbh","source":"providerCatalog","models":[
{"modelId":"muse-wonder-1.0","displayLabel":"muse-wonder-1.0","isDefault":true,"variants":["minimal","low","medium","high","xhigh","max"],"defaultReasoningEffort":"high"},
{"modelId":"muse-spark-1.3","displayLabel":"muse-spark-1.3","isDefault":false,"variants":["minimal","low","medium","high","xhigh","max"]},
{"modelId":"muse-spark-1.2","displayLabel":"muse-spark-1.2","isDefault":false,"variants":["minimal","low","medium","high","xhigh"]},
{"modelId":"","displayLabel":"broken"}]}`

func TestParseModelList_実機の応答の形から一覧と段階を取り出す(t *testing.T) {
	list, err := parseModelList(json.RawMessage(realModelList))
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 {
		t.Fatalf("list=%#v", list)
	}
	if !list[0].Default || list[0].ID != "muse-wonder-1.0" || list[0].Label != "muse-wonder-1.0" {
		t.Fatalf("first=%#v", list[0])
	}
	if slices.Contains(list[2].Efforts, "max") || len(list[2].Efforts) != 5 {
		t.Fatalf("spark-1.2 efforts=%v", list[2].Efforts)
	}
}

// fakeServe は serve の代わりに要求を読み、手順どおりなら応答を返す。
func fakeServe(t *testing.T, in io.Reader, out io.WriteCloser, order *[]string) {
	t.Helper()
	defer out.Close()
	initialized := false
	scanner := bufio.NewScanner(in)
	for scanner.Scan() {
		var req struct {
			ID     *int64         `json:"id"`
			Method string         `json:"method"`
			Params map[string]any `json:"params"`
		}
		if err := json.Unmarshal(scanner.Bytes(), &req); err != nil {
			t.Errorf("bad request: %s", scanner.Text())
			return
		}
		*order = append(*order, req.Method)
		reply := func(body string) {
			_, _ = io.WriteString(out, `{"jsonrpc":"2.0","method":"note","params":{}}`+"\n")
			_, _ = io.WriteString(out, body+"\n")
		}
		switch req.Method {
		case "initialize":
			caps, _ := req.Params["capabilities"].(map[string]any)
			if caps["experimentalApi"] != true {
				t.Errorf("experimentalApi not requested: %v", req.Params)
			}
			reply(`{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"name":"muse"}}}`)
		case "initialized":
			initialized = true
		case "model/list":
			if !initialized {
				reply(`{"jsonrpc":"2.0","id":2,"error":{"code":-32002,"message":"Not initialized"}}`)
				continue
			}
			// 1 行 1 件で送るため、改行を詰める。
			reply(`{"jsonrpc":"2.0","id":2,"result":` + strings.ReplaceAll(realModelList, "\n", "") + `}`)
		}
	}
}

func TestExchange_初期化してから一覧を求める(t *testing.T) {
	reqR, reqW := io.Pipe()
	resR, resW := io.Pipe()
	var order []string
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		fakeServe(t, reqR, resW, &order)
	}()
	list, err := exchange(context.Background(), reqW, resR)
	_ = reqW.Close()
	wg.Wait()
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 3 || !slices.Equal(order, []string{"initialize", "initialized", "model/list"}) {
		t.Fatalf("list=%d order=%v", len(list), order)
	}
}

func TestExchange_応答の前に終わればエラー(t *testing.T) {
	reqR, reqW := io.Pipe()
	resR, resW := io.Pipe()
	go func() {
		_, _ = bufio.NewReader(reqR).ReadString('\n')
		_ = resW.Close()
		_, _ = io.Copy(io.Discard, reqR)
	}()
	if _, err := exchange(context.Background(), reqW, resR); err == nil {
		t.Fatal("want error")
	}
	_ = reqW.Close()
}

func TestStore_保存と読み出しと段階と削除(t *testing.T) {
	root := t.TempDir()
	s := NewStore(root)
	if _, ok := s.Load(); ok {
		t.Fatal("empty store must not load")
	}
	list, _ := parseModelList(json.RawMessage(realModelList))
	if err := s.Save(Catalog{FetchedAtMs: 1, Executable: "muse-bin-1.exe", Models: list}); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(museenv.ModelsFile(root)); err != nil {
		t.Fatalf("saved file: %v", err)
	}
	c, ok := s.Load()
	if !ok || c.Executable != "muse-bin-1.exe" || len(c.Models) != 3 {
		t.Fatalf("loaded=%#v", c)
	}
	if got := s.EffortsFor(models.MuseDefaultModelID); !slices.Contains(got, "max") {
		t.Fatalf("default efforts=%v", got)
	}
	if got := s.EffortsFor("muse-spark-1.2"); slices.Contains(got, "max") {
		t.Fatalf("spark-1.2 efforts=%v", got)
	}
	if err := s.Remove(); err != nil {
		t.Fatal(err)
	}
	if _, ok := s.Load(); ok {
		t.Fatal("removed store must not load")
	}
	if got := s.EffortsFor(models.MuseDefaultModelID); got != nil {
		t.Fatalf("efforts after remove=%v", got)
	}
}

// testManager は差し替えた取得で動く Manager。calls は取得の回数。
func testManager(t *testing.T, signedIn bool, list []models.MuseModel) (*Manager, *int, *string) {
	t.Helper()
	root := t.TempDir()
	auth := filepath.Join(root, "auth.json")
	if signedIn {
		if err := os.WriteFile(auth, []byte("{}"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	calls := 0
	exe := "muse-bin-1.exe"
	var mu sync.Mutex
	m := &Manager{
		Store:    NewStore(root),
		Resolve:  func() (string, error) { mu.Lock(); defer mu.Unlock(); return exe, nil },
		AuthFile: auth,
		Fetch: func(context.Context, string, []string, string) ([]models.MuseModel, error) {
			mu.Lock()
			defer mu.Unlock()
			calls++
			return list, nil
		},
	}
	t.Cleanup(func() { models.SetMuseCatalog(nil) })
	return m, &calls, &exe
}

func TestManager_サインイン済みなら保存して登録しサインアウトで消す(t *testing.T) {
	list, _ := parseModelList(json.RawMessage(realModelList))
	m, calls, _ := testManager(t, true, list)
	if err := m.Refresh(); err != nil {
		t.Fatal(err)
	}
	if *calls != 1 {
		t.Fatalf("calls=%d", *calls)
	}
	if _, ok := m.Store.Load(); !ok {
		t.Fatal("not saved")
	}
	if got := models.MuseEffortsFor("muse-spark-1.2"); len(got) != 5 {
		t.Fatalf("registered efforts=%v", got)
	}
	m.Clear()
	if _, ok := m.Store.Load(); ok {
		t.Fatal("not removed")
	}
	if got := models.MuseEffortsFor("muse-spark-1.2"); got != nil {
		t.Fatalf("registration remains: %v", got)
	}
}

func TestManager_未サインインと空の一覧は保存しない(t *testing.T) {
	list, _ := parseModelList(json.RawMessage(realModelList))
	m, calls, _ := testManager(t, false, list)
	if err := m.Refresh(); err != nil {
		t.Fatal(err)
	}
	if *calls != 0 {
		t.Fatalf("must not start the CLI without sign-in: calls=%d", *calls)
	}
	m2, calls2, _ := testManager(t, true, nil)
	if err := m2.Refresh(); err != nil {
		t.Fatal(err)
	}
	if *calls2 != 1 {
		t.Fatalf("calls=%d", *calls2)
	}
	if _, ok := m2.Store.Load(); ok {
		t.Fatal("empty list must not be saved")
	}
}

func TestManager_取得の失敗は保存した一覧を残す(t *testing.T) {
	list, _ := parseModelList(json.RawMessage(realModelList))
	m, _, _ := testManager(t, true, list)
	if err := m.Refresh(); err != nil {
		t.Fatal(err)
	}
	m.Fetch = func(context.Context, string, []string, string) ([]models.MuseModel, error) {
		return nil, errors.New("boom")
	}
	if err := m.Refresh(); err == nil {
		t.Fatal("want error")
	}
	if _, ok := m.Store.Load(); !ok {
		t.Fatal("saved list must remain")
	}
}

// waitCalls は裏の取得が n 回に達するまで待つ。
func waitCalls(t *testing.T, m *Manager, calls *int, n int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		m.mu.Lock()
		running := m.running
		m.mu.Unlock()
		if !running && *calls >= n {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("calls=%d want %d", *calls, n)
}

func TestManager_EnsureFreshは本体が変わったときと保存が古くなったときに取り直す(t *testing.T) {
	list, _ := parseModelList(json.RawMessage(realModelList))
	m, calls, exe := testManager(t, true, list)
	now := time.Unix(1000, 0)
	m.Now = func() time.Time { return now }
	if err := m.Refresh(); err != nil {
		t.Fatal(err)
	}
	// 同じ本体で保存が新しいうちは取らない（試みの間隔を過ぎていても）。
	now = now.Add(5 * time.Minute)
	m.EnsureFresh()
	time.Sleep(50 * time.Millisecond)
	if *calls != 1 {
		t.Fatalf("fresh list: calls=%d", *calls)
	}
	// 本体が更新されたら取り直す。
	*exe = "muse-bin-2.exe"
	m.EnsureFresh()
	waitCalls(t, m, calls, 2)
	if c, _ := m.Store.Load(); c.Executable != "muse-bin-2.exe" {
		t.Fatalf("executable=%q", c.Executable)
	}
	// 同じ本体でも、保存が古くなったら取り直す（プランの変更で使えるモデルが変わるため）。
	now = now.Add(defaultMaxAge)
	m.EnsureFresh()
	waitCalls(t, m, calls, 3)
}

func TestManager_EnsureFreshは保存が無くても間隔内に何度も取らない(t *testing.T) {
	m, calls, _ := testManager(t, true, nil)
	now := time.Unix(1000, 0)
	m.Now = func() time.Time { return now }
	m.EnsureFresh()
	waitCalls(t, m, calls, 1)
	m.EnsureFresh()
	time.Sleep(50 * time.Millisecond)
	if *calls != 1 {
		t.Fatalf("within interval: calls=%d", *calls)
	}
	now = now.Add(2 * time.Minute)
	m.EnsureFresh()
	waitCalls(t, m, calls, 2)
}

func TestManager_Close後は取らない(t *testing.T) {
	m, calls, _ := testManager(t, true, nil)
	m.Close()
	if err := m.Refresh(); err != nil {
		t.Fatal(err)
	}
	m.RefreshAsync()
	time.Sleep(50 * time.Millisecond)
	if *calls != 0 {
		t.Fatalf("calls=%d", *calls)
	}
}
