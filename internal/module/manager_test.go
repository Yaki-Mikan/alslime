package module

import (
	"context"
	"fmt"
	"io"
	"os"
	"strconv"
	"testing"
	"time"

	"alslime/internal/coreapi"
)

// fakeModuleEnv は、テストの実行ファイル自身を追加モジュールの代わりに動かすための指定。
const (
	fakeModuleEnv     = "ALSLIME_TEST_FAKE_MODULE"
	fakeModuleSilent  = "silent"
	fakeModuleReports = "reports"
)

func TestMain(m *testing.M) {
	// モジュール用の引数はテストの引数として解釈できないため、先に判定する。
	mode := os.Getenv(fakeModuleEnv)
	if mode == "" {
		os.Exit(m.Run())
	}
	if mode == fakeModuleReports {
		fmt.Println(coreapi.ModulePortPrefix + strconv.Itoa(1))
	}
	_, _ = io.Copy(io.Discard, os.Stdin)
}

func TestManager_起動が時間切れになったらプロセスを残さない(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	original := startupTimeout
	startupTimeout = 300 * time.Millisecond
	t.Cleanup(func() { startupTimeout = original })
	manager := NewManager(Config{ExePath: exe, Workspace: t.TempDir()})
	t.Cleanup(manager.stop)

	t.Setenv(fakeModuleEnv, fakeModuleSilent)
	started := make(chan *moduleProcess, 1)
	go func() {
		for {
			manager.mu.RLock()
			proc := manager.proc
			manager.mu.RUnlock()
			if proc != nil {
				started <- proc
				return
			}
			time.Sleep(time.Millisecond)
		}
	}()
	if err := manager.StartInstalled(context.Background()); err == nil {
		t.Fatal("接続先を知らせないモジュールは起動の失敗になるべき")
	}
	select {
	case <-(<-started).done:
	default:
		t.Fatal("失敗を返した時点でプロセスが終わっているべき")
	}

	// 失敗した後でも、もう一度起動できる。
	startupTimeout = 10 * time.Second
	t.Setenv(fakeModuleEnv, fakeModuleReports)
	if err := manager.StartInstalled(context.Background()); err != nil {
		t.Fatalf("起動し直せるべき: %v", err)
	}
	if manager.BaseURL() == nil {
		t.Fatal("起動し直した後は接続先が決まるべき")
	}
}
