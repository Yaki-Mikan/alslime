package module

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"net/http"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"alslime/internal/coreapi"
	"alslime/internal/domain/ttsaudio"
	"alslime/internal/jobs"
	"alslime/internal/storage/paths"
)

// fakeTTSProvider は合成の順番と同時の数を確かめるための供給元。
type fakeTTSProvider struct {
	synthesize func(ctx context.Context, req coreapi.TTSSynthesizeRequest) error

	mu      sync.Mutex
	running int
	peak    int
}

func (*fakeTTSProvider) RegisterRoutes(*http.ServeMux, coreapi.FeatureGate) {}
func (*fakeTTSProvider) InProcess() bool                                    { return true }
func (*fakeTTSProvider) Plan(context.Context, coreapi.TTSPlanRequest) (coreapi.TTSPlanResponse, error) {
	return coreapi.TTSPlanResponse{}, nil
}

func (p *fakeTTSProvider) Synthesize(ctx context.Context, req coreapi.TTSSynthesizeRequest, onChunk func(coreapi.TTSChunk) error) error {
	p.mu.Lock()
	p.running++
	p.peak = max(p.peak, p.running)
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		p.running--
		p.mu.Unlock()
	}()
	if err := p.synthesize(ctx, req); err != nil {
		return err
	}
	return onChunk(coreapi.TTSChunk{Format: "wav", Audio: testWav(len(req.Text))})
}

// testWav は samples 個ぶんの 16bit・モノラルの wav を作る。
func testWav(samples int) []byte {
	var b bytes.Buffer
	size := uint32(samples * 2)
	b.WriteString("RIFF")
	_ = binary.Write(&b, binary.LittleEndian, 36+size)
	b.WriteString("WAVEfmt ")
	_ = binary.Write(&b, binary.LittleEndian, uint32(16))
	_ = binary.Write(&b, binary.LittleEndian, []uint16{1, 1})
	_ = binary.Write(&b, binary.LittleEndian, []uint32{1000, 2000})
	_ = binary.Write(&b, binary.LittleEndian, []uint16{2, 16})
	b.WriteString("data")
	_ = binary.Write(&b, binary.LittleEndian, size)
	b.Write(make([]byte, size))
	return b.Bytes()
}

func ttsTestJob(concurrency int, texts ...string) jobs.Job {
	item := coreapi.TTSPlanItem{TurnID: "t_00000001", VoiceID: "v"}
	for _, text := range texts {
		item.Segments = append(item.Segments, coreapi.TTSSegment{Text: text})
	}
	return jobs.Job{JobID: "j", Payload: coreapi.TTSReadPayload{SessionID: "s1", MessageID: "m1", Plan: coreapi.TTSPlanResponse{
		Provider: coreapi.TTSProviderFishAPI, MaxConcurrency: concurrency, ResponseFormat: "wav", Items: []coreapi.TTSPlanItem{item},
	}}}
}

func TestTTSRunner_同時に送っても区切りの順に保存する(t *testing.T) {
	store := ttsaudio.New(paths.NewResolver(t.TempDir()))
	firstStarted := make(chan struct{})
	laterDone := make(chan struct{})
	provider := &fakeTTSProvider{synthesize: func(ctx context.Context, req coreapi.TTSSynthesizeRequest) error {
		if req.Provider != coreapi.TTSProviderFishAPI {
			return errors.New("種類が渡っていない")
		}
		switch req.Text {
		case "a": // 最初の区切りを、後の区切りより遅く終わらせる。
			close(firstStarted)
			select {
			case <-laterDone:
			case <-ctx.Done():
				return ctx.Err()
			}
		case "bb":
			<-firstStarted
		case "ccc":
			close(laterDone)
		}
		return nil
	}}
	var chunks []string
	var merged string
	runner := TTSRunner{Provider: provider, Store: store, Progress: func(_ string, e jobs.ProgressEntry) {
		switch e.TextKey {
		case TTSProgressChunk:
			index := e.Args[2]
			path, err := store.ChunkPath("s1", "m1", "t_00000001", len(chunks), "wav")
			if err != nil || path == "" {
				t.Errorf("chunk %s: %v", index, err)
			}
			chunks = append(chunks, index)
		case TTSProgressMerged:
			merged = e.Args[2]
		}
	}}
	if _, err := runner.Run(context.Background(), ttsTestJob(2, "a", "bb", "ccc", "dddd")); err != nil {
		t.Fatalf("Run failed: %v", err)
	}
	if !reflect.DeepEqual(chunks, []string{"0", "1", "2", "3"}) {
		t.Fatalf("chunks = %v", chunks)
	}
	if merged != "0.010" {
		t.Fatalf("結合後の長さ = %s", merged)
	}
	if provider.peak != 2 {
		t.Fatalf("同時の数 = %d", provider.peak)
	}
}

func TestTTSRunner_同時に送る合成の順番(t *testing.T) {
	provider := &fakeTTSProvider{synthesize: func(_ context.Context, req coreapi.TTSSynthesizeRequest) error {
		time.Sleep(time.Duration(5-len(req.Text)) * 5 * time.Millisecond)
		return nil
	}}
	var sizes []int
	reqs := []coreapi.TTSSynthesizeRequest{{Text: "a"}, {Text: "bb"}, {Text: "ccc"}, {Text: "dddd"}}
	err := TTSRunner{Provider: provider}.synthesizeConcurrently(context.Background(), reqs, 4, func(c coreapi.TTSChunk) error {
		sizes = append(sizes, len(c.Audio)-44)
		return nil
	})
	if err != nil || !reflect.DeepEqual(sizes, []int{2, 4, 6, 8}) {
		t.Fatalf("sizes = %v, err = %v", sizes, err)
	}
}

func TestTTSRunner_1件の失敗で残りを取り消す(t *testing.T) {
	failure := errors.New("合成の失敗")
	started := make(chan struct{})
	provider := &fakeTTSProvider{synthesize: func(ctx context.Context, req coreapi.TTSSynthesizeRequest) error {
		if req.Text == "a" {
			close(started)
			<-ctx.Done()
			return ctx.Err()
		}
		<-started
		return failure
	}}
	runner := TTSRunner{Provider: provider, Store: ttsaudio.New(paths.NewResolver(t.TempDir()))}
	_, err := runner.Run(context.Background(), ttsTestJob(2, "a", "bb", "ccc"))
	if !errors.Is(err, failure) {
		t.Fatalf("err = %v", err)
	}
	if provider.running != 0 {
		t.Fatalf("戻った後も合成が残っている: %d", provider.running)
	}
}

func TestTTSRunner_ジョブの取り消しで止まる(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	provider := &fakeTTSProvider{synthesize: func(ctx context.Context, _ coreapi.TTSSynthesizeRequest) error {
		cancel()
		<-ctx.Done()
		return ctx.Err()
	}}
	runner := TTSRunner{Provider: provider, Store: ttsaudio.New(paths.NewResolver(t.TempDir()))}
	if _, err := runner.Run(ctx, ttsTestJob(2, "a", "bb")); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}

func TestTTSRunner_同時の数が1以下なら1件ずつ送る(t *testing.T) {
	for _, concurrency := range []int{0, 1} {
		var order []string
		provider := &fakeTTSProvider{synthesize: func(_ context.Context, req coreapi.TTSSynthesizeRequest) error {
			order = append(order, req.Text)
			return nil
		}}
		runner := TTSRunner{Provider: provider, Store: ttsaudio.New(paths.NewResolver(t.TempDir()))}
		if _, err := runner.Run(context.Background(), ttsTestJob(concurrency, "a", "bb", "ccc")); err != nil {
			t.Fatalf("Run failed: %v", err)
		}
		if provider.peak != 1 || strings.Join(order, ",") != "a,bb,ccc" {
			t.Fatalf("peak = %d, order = %v", provider.peak, order)
		}
	}
}
