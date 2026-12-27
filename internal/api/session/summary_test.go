package session

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"alslime/internal/domain/models"
	sessiondom "alslime/internal/domain/sessions"
	jobsvc "alslime/internal/jobs"
)

func TestSummary_一覧と書き直しと取り消し(t *testing.T) {
	deps, cleanup := testDeps(t)
	defer cleanup()
	if err := deps.Sessions.Save(sessiondom.UnifiedSession{
		SchemaVersion: 1, SessionID: "s1", Title: "t",
		Messages: []sessiondom.Message{{ID: "user-1", Role: "user", Content: "u"}, {ID: "agent-2", Role: "agent", Content: "a"}},
	}); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	Register(mux, deps)
	call := func(method, path, body string, want int) string {
		t.Helper()
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader(body)))
		if res.Code != want {
			t.Fatalf("%s %s status=%d body=%s", method, path, res.Code, res.Body.String())
		}
		return res.Body.String()
	}
	if body := call(http.MethodGet, "/api/chat/history/s1", "", 200); !strings.Contains(body, `"summaries":[]`) {
		t.Fatalf("history = %s", body)
	}
	if _, err := deps.Sessions.AddSummary("s1", sessiondom.Summary{ID: "x", ThroughMessageID: "agent-2", Content: "前"}); err != nil {
		t.Fatal(err)
	}
	var updated summariesResponse
	if err := json.Unmarshal([]byte(call(http.MethodPost, "/api/session/s1/summary/x", `{"content":"後"}`, 200)), &updated); err != nil {
		t.Fatal(err)
	}
	if len(updated.Summaries) != 1 || updated.Summaries[0].Content != "後" {
		t.Fatalf("summaries = %#v", updated.Summaries)
	}
	call(http.MethodPost, "/api/session/s1/summary/x", `{"content":" "}`, 400)
	call(http.MethodPost, "/api/session/s1/summary/none", `{"content":"c"}`, 404)
	call(http.MethodDelete, "/api/session/none/summary/x", "", 404)

	// 要約中の会話は変更を受け付けず、開き直すと種別が分かる。
	added := deps.Queue.Add(jobsvc.Spec{Type: jobsvc.TypeSummarize, Kind: models.KindClaude, SessionID: "s1"})
	call(http.MethodDelete, "/api/session/s1/summary/x", "", 409)
	if !deps.Queue.Add(jobsvc.Spec{Type: jobsvc.TypeChat, Kind: models.KindClaude, SessionID: "s1"}).Duplicate {
		t.Fatal("chat must not start while summarizing")
	}
	resume := call(http.MethodPost, "/api/sessions/resume", `{"sessionIndex":0,"sessionId":"s1"}`, 200)
	if !strings.Contains(resume, `"activeJobType":"summarize"`) || !strings.Contains(resume, `"content":"後"`) {
		t.Fatalf("resume = %s", resume)
	}
	deps.Queue.Cancel(added.JobID)

	if body := call(http.MethodDelete, "/api/session/s1/summary/x", "", 200); !strings.Contains(body, `"summaries":[]`) {
		t.Fatalf("delete = %s", body)
	}
}
