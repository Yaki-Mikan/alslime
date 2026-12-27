package comfyuigate

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"alslime/internal/coreapi"
	"alslime/internal/domain/models"
	jobsvc "alslime/internal/jobs"
	"alslime/internal/process"
)

type recordingRunner struct {
	jobs chan jobsvc.Job
}

func (r recordingRunner) Run(ctx context.Context, job jobsvc.Job) (jobsvc.Result, error) {
	r.jobs <- job
	return jobsvc.Result{FinalSessionID: job.SessionID, Output: "ok"}, nil
}

func TestReadSplitImageJob(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "comfyui_config.json")
	// ファイル無し・項目無し・未知の値は統合、split だけが分離。
	if ReadSplitImageJob(path) {
		t.Fatalf("missing file must be combined")
	}
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"tagJudgeProvider":"claude"}`, false},
		{`{"imageJobMode":"combined"}`, false},
		{`{"imageJobMode":"bad"}`, false},
		{`{"imageJobMode":"split"}`, true},
		{`not json`, false},
	} {
		if err := os.WriteFile(path, []byte(tc.body), 0o600); err != nil {
			t.Fatalf("WriteFile failed: %v", err)
		}
		if got := ReadSplitImageJob(path); got != tc.want {
			t.Fatalf("ReadSplitImageJob(%s) = %v, want %v", tc.body, got, tc.want)
		}
	}
}

func TestHandleGenerateFromChat_SplitModeEnqueuesAnalyzeJob(t *testing.T) {
	runner := recordingRunner{jobs: make(chan jobsvc.Job, 2)}
	queue := jobsvc.NewQueue(process.NewManager(), runner, func() string { return "job_1" })
	split := false
	handler := handleGenerateFromChat(Deps{
		Queue:         queue,
		TagJudgeKind:  func() models.Kind { return models.KindClaude },
		SplitImageJob: func() bool { return split },
	})

	post := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest(http.MethodPost, "/api/comfyui/generate-from-chat", bytes.NewBufferString(body)))
		return rec
	}
	rec := post(`{"sessionId":"s1","messageId":"m1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	job := <-runner.jobs
	if job.Type != jobsvc.TypeImageGen || job.Kind != models.KindClaude {
		t.Fatalf("combined mode must enqueue image-generate: %#v", job.Type)
	}

	split = true
	rec = post(`{"sessionId":"s1","messageId":"m2","turnId":"t1"}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	job = <-runner.jobs
	if job.Type != jobsvc.TypeImageAnalyze || job.Kind != models.KindClaude {
		t.Fatalf("split mode must enqueue image-analyze: %#v", job.Type)
	}
	var submitted struct {
		JobID  string `json:"jobId"`
		Status string `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &submitted); err != nil || submitted.Status != string(jobsvc.StatusPending) {
		t.Fatalf("submit response 想定外: %s (err=%v)", rec.Body.String(), err)
	}
}

func TestReadImageBackend(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "comfyui_config.json")
	// ファイル無し・項目無し・未知の値は ComfyUI 連携、api だけが画像 API サービス。
	if got := ReadImageBackend(path); got != coreapi.ImageBackendComfyUI {
		t.Fatalf("missing file must be comfyui: %s", got)
	}
	for _, tc := range []struct {
		body string
		want string
	}{
		{`{"tagJudgeProvider":"claude"}`, coreapi.ImageBackendComfyUI},
		{`{"imageBackend":"comfyui"}`, coreapi.ImageBackendComfyUI},
		{`{"imageBackend":"bad"}`, coreapi.ImageBackendComfyUI},
		{`{"imageBackend":"api"}`, coreapi.ImageBackendAPI},
		{`not json`, coreapi.ImageBackendComfyUI},
	} {
		if err := os.WriteFile(path, []byte(tc.body), 0o600); err != nil {
			t.Fatalf("WriteFile failed: %v", err)
		}
		if got := ReadImageBackend(path); got != tc.want {
			t.Fatalf("ReadImageBackend(%s) = %s, want %s", tc.body, got, tc.want)
		}
	}
}

// 保持済みの AI 分析結果があるチャットバブルは、分析 AI の枠ではなく生成の枠に印付きで積む。
func TestHandleGenerateFromChat_StoredAnalysisUsesRenderKind(t *testing.T) {
	runner := recordingRunner{jobs: make(chan jobsvc.Job, 2)}
	ids := []string{"job_1", "job_2"}
	queue := jobsvc.NewQueue(process.NewManager(), runner, func() string {
		id := ids[0]
		ids = ids[1:]
		return id
	})
	handler := handleGenerateFromChat(Deps{
		Queue:         queue,
		TagJudgeKind:  func() models.Kind { return models.KindClaude },
		SplitImageJob: func() bool { return true },
		StoredAnalysisBackend: func(sessionID, messageID, turnID string, turnIndex *int) (string, bool) {
			if messageID == "m2" && turnID == "t1" {
				return coreapi.ImageBackendAPI, true
			}
			return "", false
		},
	})

	post := func(body string) {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest(http.MethodPost, "/api/comfyui/generate-from-chat", bytes.NewBufferString(body)))
		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
		}
	}
	post(`{"sessionId":"s1","messageId":"m1","turnId":"t1"}`)
	job := <-runner.jobs
	if payload, ok := job.Payload.(coreapi.ImageGeneratePayload); job.Kind != models.KindClaude || !ok || payload.UseStoredAnalysis {
		t.Fatalf("job without stored analysis must use tag judge slot: kind=%s payload=%#v", job.Kind, job.Payload)
	}
	post(`{"sessionId":"s1","messageId":"m2","turnId":"t1"}`)
	job = <-runner.jobs
	if payload, ok := job.Payload.(coreapi.ImageGeneratePayload); job.Type != jobsvc.TypeImageAnalyze || job.Kind != models.KindImageAPI || !ok || !payload.UseStoredAnalysis {
		t.Fatalf("stored analysis job must use render slot: type=%s kind=%s payload=%#v", job.Type, job.Kind, job.Payload)
	}
}

// 別プロセスで動かすときの受付も、使用モデルの世代どおりの区分で保持を見る。
func TestReadImageAnalysisSide(t *testing.T) {
	path := filepath.Join(t.TempDir(), "comfyui_config.json")
	if got := ReadImageAnalysisSide(path); got != coreapi.ImageAnalysisSideComfyUI {
		t.Fatalf("ファイル無し: %s", got)
	}
	for _, tc := range []struct{ body, want string }{
		{`{"imageBackend":"api"}`, coreapi.ImageAnalysisSideAPI},
		{`{"imageBackend":"api","apiServiceSettings":{"novelai":{"model":"nai-diffusion-5-curated"}}}`, coreapi.ImageAnalysisSideAPI},
		{`{"imageBackend":"api","apiServiceSettings":{"novelai":{"model":"nai-diffusion-4-5-full"}}}`, coreapi.ImageAnalysisSideAPIV45},
		{`{"imageBackend":"comfyui","apiServiceSettings":{"novelai":{"model":"nai-diffusion-4-5-full"}}}`, coreapi.ImageAnalysisSideComfyUI},
	} {
		if err := os.WriteFile(path, []byte(tc.body), 0o600); err != nil {
			t.Fatal(err)
		}
		if got := ReadImageAnalysisSide(path); got != tc.want {
			t.Fatalf("%s: %s want %s", tc.body, got, tc.want)
		}
	}
}
