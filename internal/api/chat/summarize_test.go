package chat

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"alslime/internal/domain/chatjobs"
	jobsvc "alslime/internal/jobs"
)

func TestSummarize_要約ジョブを投入する(t *testing.T) {
	runner := payloadRecordingRunner{jobs: make(chan jobsvc.Job, 1)}
	mux := newTestMux(runner)
	post := func(body string) int {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/summarize", strings.NewReader(body)))
		return res.Code
	}
	if code := post(`{}`); code != http.StatusBadRequest {
		t.Fatalf("status = %d", code)
	}
	if code := post(`{"sessionId":"s1","model":"claude-x","claudeEffort":"low","responseTimeoutMinutes":7}`); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	job := <-runner.jobs
	payload, _ := job.Payload.(chatjobs.Payload)
	if job.Type != jobsvc.TypeSummarize || payload.SessionID != "s1" || payload.Model != "claude-x" || payload.ClaudeEffort != "low" || payload.ResponseTimeoutMinutes != 7 {
		t.Fatalf("job = %#v", job)
	}
}
