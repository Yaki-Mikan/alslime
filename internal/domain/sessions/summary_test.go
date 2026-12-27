package sessions

import (
	"errors"
	"reflect"
	"testing"

	"alslime/internal/storage/paths"
)

func summaryTestSession() UnifiedSession {
	time := func(h int) map[string]any { return map[string]any{"hour": float64(h)} }
	return UnifiedSession{SchemaVersion: 1, SessionID: "s1", Messages: []Message{
		{ID: "user-1", Role: "user", Content: "u1", Timestamp: "t1", SessionTime: time(1)},
		{ID: "agent-2", Role: "agent", Content: "a1", Timestamp: "t2", SessionTime: time(2), TurnTimes: []any{time(3)}},
		{ID: "user-3", Role: "user", Content: "u2"},
		{ID: "agent-4", Role: "agent", Content: "a2"},
		{ID: "user-5", Role: "user", Content: "u3"},
		{ID: "agent-6", Role: "agent", Content: "a3"},
	}}
}

func TestMessagesForSend_要約が無ければ元の一覧のまま(t *testing.T) {
	session := summaryTestSession()
	if got := MessagesForSend(session, SummaryTexts{}); !reflect.DeepEqual(got, session.Messages) {
		t.Fatalf("got %#v", got)
	}
}

func TestMessagesForSend_要約済みの発言を1往復に置き換える(t *testing.T) {
	session := summaryTestSession()
	session.Summaries = []Summary{{ID: "x", ThroughMessageID: "agent-2", Content: "まとめ"}}
	got := MessagesForSend(session, SummaryTexts{Intro: "あらすじ", Ack: "了解"})
	if len(got) != 6 || got[0].Content != "あらすじ\n\nまとめ" || got[1].Content != "了解" || got[2].ID != "user-3" {
		t.Fatalf("got %#v", got)
	}
	if got[0].ID == "" || got[1].ID == "" || got[0].ID == got[1].ID || got[1].Timestamp != "t2" {
		t.Fatalf("IDs and timestamps are required: %#v", got[:2])
	}
	if !reflect.DeepEqual(got[0].SessionTime, session.Messages[0].SessionTime) ||
		!reflect.DeepEqual(got[1].SessionTime, session.Messages[1].SessionTime) ||
		!reflect.DeepEqual(got[1].TurnTimes, session.Messages[1].TurnTimes) {
		t.Fatalf("session time must be carried over: %#v", got[:2])
	}
	if session.Messages[0].Content != "u1" || len(session.Messages) != 6 {
		t.Fatal("original messages must not change")
	}
}

func TestActiveSummary_発言が見つからない要約は飛ばす(t *testing.T) {
	session := summaryTestSession()
	session.Summaries = []Summary{
		{ID: "old", ThroughMessageID: "agent-2", Content: "前"},
		{ID: "lost", ThroughMessageID: "agent-99", Content: "後"},
	}
	if got, next, ok := ActiveSummary(session); !ok || got.ID != "old" || next != 2 {
		t.Fatalf("got %#v next=%d ok=%v", got, next, ok)
	}
	session.Summaries = session.Summaries[1:]
	if _, _, ok := ActiveSummary(session); ok {
		t.Fatal("summary without its message must not be used")
	}
}

func TestSummaryRange(t *testing.T) {
	session := summaryTestSession()
	if start, end, ok := SummaryRange(session); !ok || start != 0 || end != 4 {
		t.Fatalf("got %d-%d %v", start, end, ok)
	}
	// 末尾がエラーなら、最後に応答が返った 1 往復を残す。
	failed := session
	failed.Messages = append(append([]Message(nil), session.Messages...),
		Message{ID: "user-7", Role: "user", Content: "u4"},
		Message{ID: "agent-8", Role: "agent", Content: "error.x", ErrorType: "e"})
	if start, end, ok := SummaryRange(failed); !ok || start != 0 || end != 4 {
		t.Fatalf("got %d-%d %v", start, end, ok)
	}
	session.Summaries = []Summary{{ID: "x", ThroughMessageID: "agent-2", Content: "まとめ"}}
	if start, end, ok := SummaryRange(session); !ok || start != 2 || end != 4 {
		t.Fatalf("got %d-%d %v", start, end, ok)
	}
	session.Summaries[0].ThroughMessageID = "agent-4"
	if _, _, ok := SummaryRange(session); ok {
		t.Fatal("nothing is left to summarize")
	}
	if _, _, ok := SummaryRange(UnifiedSession{Messages: summaryTestSession().Messages[:2]}); ok {
		t.Fatal("the latest exchange must not be summarized")
	}
}

func TestService_要約の追加と書き直しと取り消し(t *testing.T) {
	svc := New(paths.NewResolver(t.TempDir()))
	if err := svc.Save(summaryTestSession()); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.AddSummary("s1", Summary{ID: "x", ThroughMessageID: "agent-99", Content: "c"}); !errors.Is(err, ErrMessageNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, err := svc.AddSummary("s1", Summary{ID: "x", ThroughMessageID: "agent-2", Content: " "}); !errors.Is(err, ErrSummaryContentRequired) {
		t.Fatalf("err = %v", err)
	}
	if _, err := svc.AddSummary("s1", Summary{ID: "x", ThroughMessageID: "agent-2", Content: "c"}); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.UpdateSummary("s1", "x", "書き直し"); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Read("s1")
	if err != nil || len(got.Summaries) != 1 || got.Summaries[0].Content != "書き直し" || !got.RebuildNative {
		t.Fatalf("got %#v err=%v", got.Summaries, err)
	}
	if !reflect.DeepEqual(got.Messages, summaryTestSession().Messages) {
		t.Fatal("messages must not change")
	}
	if _, err := svc.DeleteSummary("s1", "y"); !errors.Is(err, ErrSummaryNotFound) {
		t.Fatalf("err = %v", err)
	}
	got, err = svc.DeleteSummary("s1", "x")
	if err != nil || len(got.Summaries) != 0 || !got.RebuildNative {
		t.Fatalf("got %#v rebuild=%v err=%v", got.Summaries, got.RebuildNative, err)
	}
}
