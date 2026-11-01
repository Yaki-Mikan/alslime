package chat

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"alslime/internal/config"
	"alslime/internal/domain/chatjobs"
	jobsvc "alslime/internal/jobs"
	"alslime/internal/domain/models"
	"alslime/internal/process"
)

type blockingRunner struct {
	started chan string
	done    chan struct{}
	once    sync.Once
}

type persistedErrorRunner struct{}

type payloadRecordingRunner struct {
	jobs chan jobsvc.Job
}

func (r payloadRecordingRunner) Run(_ context.Context, job jobsvc.Job) (jobsvc.Result, error) {
	r.jobs <- job
	return jobsvc.Result{Output: "ok", FinalSessionID: job.SessionID}, nil
}

func (persistedErrorRunner) Run(context.Context, jobsvc.Job) (jobsvc.Result, error) {
	return jobsvc.Result{
		FinalSessionID: "saved-session",
		Output:         "temp output missing",
		ErrorType:      "provider_execution_error",
	}, errors.New("temp output missing")
}

func newBlockingRunner() *blockingRunner {
	return &blockingRunner{
		started: make(chan string, 8),
		done:    make(chan struct{}),
	}
}

func (r *blockingRunner) Run(ctx context.Context, job jobsvc.Job) (jobsvc.Result, error) {
	r.started <- job.JobID
	select {
	case <-r.done:
		return jobsvc.Result{Output: "ok", FinalSessionID: job.SessionID}, nil
	case <-ctx.Done():
		return jobsvc.Result{}, ctx.Err()
	}
}

func (r *blockingRunner) complete() {
	r.once.Do(func() { close(r.done) })
}

func newTestMux(runner jobsvc.Runner) *http.ServeMux {
	mux := http.NewServeMux()
	q := jobsvc.NewQueue(process.NewManager(), runner, seqID())
	Register(mux, Deps{Queue: q})
	return mux
}

func seqID() func() string {
	var n int64
	return func() string { return fmt.Sprintf("job_%d", atomic.AddInt64(&n, 1)) }
}

func TestSubmit_Status_Abort(t *testing.T) {
	runner := newBlockingRunner()
	mux := newTestMux(runner)

	body := `{"message":"hello","sessionId":"s1","model":"gemini-3.1-pro-preview"}`
	res := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body))
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("submit status=%d body=%s", res.Code, res.Body.String())
	}
	var submitted submitResponse
	if err := json.Unmarshal(res.Body.Bytes(), &submitted); err != nil {
		t.Fatalf("submit response decode: %v", err)
	}
	if submitted.JobID == "" || submitted.Status != string(jobsvc.StatusPending) {
		t.Fatalf("submit response 想定外: %#v", submitted)
	}
	<-runner.started

	statusRes := httptest.NewRecorder()
	statusReq := httptest.NewRequest(http.MethodGet, config.APIPrefix+"/chat/status/"+submitted.JobID, nil)
	mux.ServeHTTP(statusRes, statusReq)
	if statusRes.Code != http.StatusOK {
		t.Fatalf("status code=%d body=%s", statusRes.Code, statusRes.Body.String())
	}
	var status statusResponse
	if err := json.Unmarshal(statusRes.Body.Bytes(), &status); err != nil {
		t.Fatalf("status decode: %v", err)
	}
	if status.Status != string(jobsvc.StatusProcessing) || status.Type != string(jobsvc.TypeChat) {
		t.Fatalf("processing status 想定外: %#v", status)
	}

	abortRes := httptest.NewRecorder()
	abortReq := httptest.NewRequest(http.MethodPost, config.APIPrefix+"/abort", nil)
	mux.ServeHTTP(abortRes, abortReq)
	if abortRes.Code != http.StatusOK {
		t.Fatalf("abort code=%d body=%s", abortRes.Code, abortRes.Body.String())
	}

	canceledRes := httptest.NewRecorder()
	canceledReq := httptest.NewRequest(http.MethodGet, config.APIPrefix+"/chat/status/"+submitted.JobID, nil)
	mux.ServeHTTP(canceledRes, canceledReq)
	var canceled statusResponse
	if err := json.Unmarshal(canceledRes.Body.Bytes(), &canceled); err != nil {
		t.Fatalf("canceled decode: %v", err)
	}
	if canceled.Status != string(jobsvc.StatusCanceled) {
		t.Fatalf("abort 後は canceled のはず: %#v", canceled)
	}
}

func TestSubmit_置換後の本文を受け付けの応答で返す(t *testing.T) {
	runner := newBlockingRunner()
	defer runner.complete()
	mux := http.NewServeMux()
	q := jobsvc.NewQueue(process.NewManager(), runner, seqID())
	var gotSessionID, gotMessage string
	var gotSSRP any
	Register(mux, Deps{
		Queue: q,
		ReplaceUserMessage: func(sessionID, message string, ssrpSettings any) string {
			gotSessionID, gotMessage, gotSSRP = sessionID, message, ssrpSettings
			return strings.ReplaceAll(message, "{{char}}", "雪")
		},
	})

	body := `{"message":"{{char}}と話す","sessionId":"s1","model":"gemini-3.1-pro-preview","ssrpSettings":{"userName":"Reader"}}`
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body)))
	if res.Code != http.StatusOK {
		t.Fatalf("submit status=%d body=%s", res.Code, res.Body.String())
	}
	var submitted submitResponse
	if err := json.Unmarshal(res.Body.Bytes(), &submitted); err != nil {
		t.Fatalf("submit response decode: %v", err)
	}
	if submitted.UserMessage != "雪と話す" {
		t.Fatalf("置換後の本文を返すはず: %#v", submitted)
	}
	if gotSessionID != "s1" || gotMessage != "{{char}}と話す" {
		t.Fatalf("置換へ渡す値が想定外: session=%q message=%q", gotSessionID, gotMessage)
	}
	if ssrp, ok := gotSSRP.(map[string]any); !ok || ssrp["userName"] != "Reader" {
		t.Fatalf("送られてきた会話設定を置換へ渡すはず: %#v", gotSSRP)
	}
}

func TestSubmit_置換が無ければ受け取った本文をそのまま返す(t *testing.T) {
	runner := newBlockingRunner()
	defer runner.complete()
	mux := newTestMux(runner)

	body := `{"message":"{{char}}と話す","sessionId":"s1","model":"gemini-3.1-pro-preview"}`
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body)))
	var submitted submitResponse
	if err := json.Unmarshal(res.Body.Bytes(), &submitted); err != nil {
		t.Fatalf("submit response decode: %v", err)
	}
	if submitted.UserMessage != "{{char}}と話す" {
		t.Fatalf("受け取った本文をそのまま返すはず: %#v", submitted)
	}
}

func TestResponseBackupSettingIsPassedToSubmitAndRegenerateJobs(t *testing.T) {
	tests := []struct {
		name string
		path string
		body string
		kind jobsvc.Type
	}{
		{
			name: "submit",
			path: config.APIPrefix + "/chat/submit",
			body: `{"message":"hello","sessionId":"submit-session","model":"gemini-3.1-pro-preview","enableResponseBackup":true}`,
			kind: jobsvc.TypeChat,
		},
		{
			name: "regenerate",
			path: config.APIPrefix + "/regenerate",
			body: `{"sessionId":"regenerate-session","model":"claude-sonnet-4-5","enableResponseBackup":true}`,
			kind: jobsvc.TypeRegenerate,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			runner := payloadRecordingRunner{jobs: make(chan jobsvc.Job, 1)}
			mux := newTestMux(runner)
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, tt.path, strings.NewReader(tt.body)))
			if res.Code != http.StatusOK {
				t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
			}

			job := <-runner.jobs
			if job.Type != tt.kind {
				t.Fatalf("job type: got %s want %s", job.Type, tt.kind)
			}
			payload, ok := job.Payload.(chatjobs.Payload)
			if !ok {
				t.Fatalf("payload type: %T", job.Payload)
			}
			if !payload.EnableResponseBackup {
				t.Fatal("enableResponseBackup was not passed to job payload")
			}
		})
	}
}

func TestAntigravityMaxStreamCallsIsPassedToSubmitAndRegenerateJobs(t *testing.T) {
	const wantLimit = 7
	tests := []struct {
		name string
		path string
		body string
	}{
		{
			name: "submit",
			path: config.APIPrefix + "/chat/submit",
			body: `{"message":"hello","model":"antigravity","antigravityMaxStreamCalls":7}`,
		},
		{
			name: "regenerate",
			path: config.APIPrefix + "/regenerate",
			body: `{"sessionId":"regenerate-session","model":"antigravity","antigravityMaxStreamCalls":7}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			runner := payloadRecordingRunner{jobs: make(chan jobsvc.Job, 1)}
			mux := newTestMux(runner)
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, tt.path, strings.NewReader(tt.body)))
			if res.Code != http.StatusOK {
				t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
			}

			job := <-runner.jobs
			payload, ok := job.Payload.(chatjobs.Payload)
			if !ok {
				t.Fatalf("payload type: %T", job.Payload)
			}
			if payload.AntigravityMaxStreamCalls != wantLimit {
				t.Fatalf("antigravityMaxStreamCalls=%d want %d", payload.AntigravityMaxStreamCalls, wantLimit)
			}
		})
	}
}

func TestSubmit_DuplicateSession(t *testing.T) {
	runner := newBlockingRunner()
	mux := newTestMux(runner)

	body := `{"message":"hello","sessionId":"s1","model":"gemini-3.1-pro-preview"}`
	first := httptest.NewRecorder()
	mux.ServeHTTP(first, httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body)))
	if first.Code != http.StatusOK {
		t.Fatalf("first submit status=%d body=%s", first.Code, first.Body.String())
	}
	<-runner.started

	second := httptest.NewRecorder()
	mux.ServeHTTP(second, httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body)))
	if second.Code != http.StatusConflict {
		t.Fatalf("duplicate status=%d body=%s", second.Code, second.Body.String())
	}
	var dup duplicateResponse
	if err := json.Unmarshal(second.Body.Bytes(), &dup); err != nil {
		t.Fatalf("duplicate decode: %v", err)
	}
	if dup.ExistingJobID == "" {
		t.Fatalf("existingJobId が返るはず: %#v", dup)
	}
}

func TestStatus_CompletedReturnsModel(t *testing.T) {
	runner := newBlockingRunner()
	mux := newTestMux(runner)

	body := `{"message":"hello","sessionId":"s1","model":"gemini-3.1-pro-preview"}`
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, config.APIPrefix+"/chat/submit", strings.NewReader(body)))
	if res.Code != http.StatusOK {
		t.Fatalf("submit status=%d body=%s", res.Code, res.Body.String())
	}
	var submitted submitResponse
	if err := json.Unmarshal(res.Body.Bytes(), &submitted); err != nil {
		t.Fatalf("submit response decode: %v", err)
	}
	<-runner.started
	runner.complete()

	status := waitStatus(t, mux, submitted.JobID, jobsvc.StatusCompleted)
	if status.Result != "ok" {
		t.Fatalf("result 想定外: %#v", status)
	}
	if status.Model != "gemini-3.1-pro-preview" {
		t.Fatalf("model が返っていない: %#v", status)
	}
}

func TestStatus_ErrorReturnsPersistedSession(t *testing.T) {
	mux := newTestMux(persistedErrorRunner{})
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(
		http.MethodPost,
		config.APIPrefix+"/chat/submit",
		strings.NewReader(`{"message":"hello","model":"antigravity"}`),
	))
	var submitted submitResponse
	if err := json.Unmarshal(res.Body.Bytes(), &submitted); err != nil {
		t.Fatalf("submit response decode: %v", err)
	}

	status := waitStatus(t, mux, submitted.JobID, jobsvc.StatusError)
	if status.SessionID != "saved-session" ||
		status.ErrorType != "provider_execution_error" ||
		status.Error != "temp output missing" {
		t.Fatalf("保存済みerror status 想定外: %#v", status)
	}
}

func TestRegenerate_RequiresSessionID(t *testing.T) {
	mux := newTestMux(newBlockingRunner())

	res := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, config.APIPrefix+"/regenerate", strings.NewReader(`{}`))
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusBadRequest {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
}

func TestModelOmittedJobsUseSessionActiveKind(t *testing.T) {
	tests := []struct {
		name   string
		path   string
		body   string
		active models.Kind
		want   models.Kind
	}{
		{
			name:   "regenerate",
			path:   config.APIPrefix + "/regenerate",
			body:   `{"sessionId":"s1"}`,
			active: models.KindMuse,
			want:   models.KindMuse,
		},
		{
			name:   "regenerate_unbound",
			path:   config.APIPrefix + "/regenerate",
			body:   `{"sessionId":"s1"}`,
			active: "",
			want:   models.KindAntigravity,
		},
		{
			name:   "submit",
			path:   config.APIPrefix + "/chat/submit",
			body:   `{"message":"hello","sessionId":"s1"}`,
			active: models.KindClaude,
			want:   models.KindClaude,
		},
		{
			name:   "explicit_model",
			path:   config.APIPrefix + "/regenerate",
			body:   `{"sessionId":"s1","model":"claude-sonnet-4-5"}`,
			active: models.KindMuse,
			want:   models.KindClaude,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			runner := payloadRecordingRunner{jobs: make(chan jobsvc.Job, 1)}
			mux := http.NewServeMux()
			q := jobsvc.NewQueue(process.NewManager(), runner, seqID())
			Register(mux, Deps{
				Queue:      q,
				ActiveKind: func(string) models.Kind { return tt.active },
			})
			res := httptest.NewRecorder()
			mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, tt.path, strings.NewReader(tt.body)))
			if res.Code != http.StatusOK {
				t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
			}

			job := <-runner.jobs
			if job.Kind != tt.want {
				t.Fatalf("job kind: got %s want %s", job.Kind, tt.want)
			}
		})
	}
}

func waitStatus(t *testing.T, mux *http.ServeMux, jobID string, want jobsvc.Status) statusResponse {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		res := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, config.APIPrefix+"/chat/status/"+jobID, nil)
		mux.ServeHTTP(res, req)
		if res.Code != http.StatusOK {
			t.Fatalf("status code=%d body=%s", res.Code, res.Body.String())
		}
		var status statusResponse
		if err := json.Unmarshal(res.Body.Bytes(), &status); err != nil {
			t.Fatalf("status decode: %v", err)
		}
		if status.Status == string(want) {
			return status
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("status did not become %s", want)
	return statusResponse{}
}

// imageChainRunner は分析ジョブ完了時に生成ジョブを後続として返し、生成ジョブは添付 JSON を返す。
type imageChainRunner struct {
	analyzeStarted chan struct{}
	renderStarted  chan struct{}
	release        chan struct{}
}

func (r imageChainRunner) Run(ctx context.Context, job jobsvc.Job) (jobsvc.Result, error) {
	switch job.Type {
	case jobsvc.TypeImageAnalyze:
		r.analyzeStarted <- struct{}{}
		<-r.release
		next := jobsvc.Spec{Type: jobsvc.TypeImageRender, Kind: models.KindComfyUI, SessionID: job.SessionID, DedupeKey: job.DedupeKey}
		return jobsvc.Result{FinalSessionID: job.SessionID, Next: &next}, nil
	case jobsvc.TypeImageRender:
		r.renderStarted <- struct{}{}
		<-r.release
		return jobsvc.Result{FinalSessionID: job.SessionID, Output: `{"id":"img-1","filename":"img-1.png"}`}, nil
	}
	return jobsvc.Result{}, ctx.Err()
}

func TestStatus_SplitImageJobReturnsStageAndNextJobID(t *testing.T) {
	runner := imageChainRunner{
		analyzeStarted: make(chan struct{}, 1),
		renderStarted:  make(chan struct{}, 1),
		release:        make(chan struct{}),
	}
	mux := http.NewServeMux()
	q := jobsvc.NewQueue(process.NewManager(), runner, seqID())
	Register(mux, Deps{Queue: q})

	added := q.Add(jobsvc.Spec{Type: jobsvc.TypeImageAnalyze, Kind: models.KindGemini, SessionID: "s1", DedupeKey: "k1"})
	<-runner.analyzeStarted
	status := waitStatus(t, mux, added.JobID, jobsvc.StatusProcessing)
	if status.Stage != stageAnalyzing || status.Type != string(jobsvc.TypeImageAnalyze) {
		t.Fatalf("analyzing stage 想定外: %#v", status)
	}

	// 分析完了 → 生成ジョブが後続として積まれ、分析ジョブの応答に nextJobId が付く。
	runner.release <- struct{}{}
	status = waitStatus(t, mux, added.JobID, jobsvc.StatusCompleted)
	if status.NextJobID == "" || status.ImageAttachment != nil {
		t.Fatalf("分析完了は nextJobId のみを返すはず: %#v", status)
	}
	<-runner.renderStarted
	render := waitStatus(t, mux, status.NextJobID, jobsvc.StatusProcessing)
	if render.Stage != stageRendering || render.Type != string(jobsvc.TypeImageRender) {
		t.Fatalf("rendering stage 想定外: %#v", render)
	}
	runner.release <- struct{}{}
	render = waitStatus(t, mux, status.NextJobID, jobsvc.StatusCompleted)
	if render.ImageAttachment == nil || render.Stage != "" {
		t.Fatalf("生成完了は imageAttachment を返すはず: %#v", render)
	}
}
