package comfyuigate

import (
	"context"
	"errors"
	"testing"

	"alslime/internal/coreapi"
	"alslime/internal/domain/models"
	"alslime/internal/i18n"
	jobsvc "alslime/internal/jobs"
)

type failingRunner struct {
	err error
}

func (r failingRunner) Run(context.Context, jobsvc.Job) (jobsvc.Result, error) {
	return jobsvc.Result{}, r.err
}

// 保持済みの分析結果を使う前提で積んだジョブで保持が見つからなければ、同じ種別のジョブを
// 印無しで分析 AI の枠に積み直す。
func TestStoredAnalysisRetryRunner_RequeuesOnTagJudgeSlot(t *testing.T) {
	turnIndex := 2
	payload := coreapi.ImageGeneratePayload{SessionID: "s1", MessageID: "m1", TurnIndex: &turnIndex, UseStoredAnalysis: true}
	runner := StoredAnalysisRetryRunner{
		Inner:        failingRunner{err: errors.New(i18n.KeyErrorImageAnalysisMissing)},
		TagJudgeKind: func() models.Kind { return models.KindClaude },
	}
	for _, typ := range []jobsvc.Type{jobsvc.TypeImageAnalyze, jobsvc.TypeImageGen} {
		result, err := runner.Run(context.Background(), jobsvc.Job{Type: typ, Kind: models.KindComfyUI, Payload: payload})
		if err != nil {
			t.Fatalf("%s: missing stored analysis must requeue, got err=%v", typ, err)
		}
		if result.Next == nil || result.Next.Type != typ || result.Next.Kind != models.KindClaude || result.FinalSessionID != "s1" {
			t.Fatalf("%s: unexpected requeue: %#v", typ, result)
		}
		next, ok := result.Next.Payload.(coreapi.ImageGeneratePayload)
		if !ok || next.UseStoredAnalysis || next.MessageID != "m1" {
			t.Fatalf("%s: requeued payload must drop the mark: %#v", typ, result.Next.Payload)
		}
		if result.Next.DedupeKey != coreapi.ImageGenDedupeKey("s1", "m1", "", &turnIndex) {
			t.Fatalf("%s: requeue must keep the dedupe key: %q", typ, result.Next.DedupeKey)
		}
	}
}

// 印の無いジョブ・他のエラーはそのまま返す。
func TestStoredAnalysisRetryRunner_PassesThroughOtherFailures(t *testing.T) {
	missing := errors.New(i18n.KeyErrorImageAnalysisMissing)
	other := errors.New(i18n.KeyErrorTagJudgeFailed)
	for _, tc := range []struct {
		name   string
		err    error
		marked bool
	}{
		{"印無し", missing, false},
		{"他のエラー", other, true},
	} {
		runner := StoredAnalysisRetryRunner{Inner: failingRunner{err: tc.err}}
		payload := coreapi.ImageGeneratePayload{SessionID: "s1", MessageID: "m1", UseStoredAnalysis: tc.marked}
		result, err := runner.Run(context.Background(), jobsvc.Job{Type: jobsvc.TypeImageAnalyze, Payload: payload})
		if !errors.Is(err, tc.err) || result.Next != nil {
			t.Fatalf("%s: must pass through: result=%#v err=%v", tc.name, result, err)
		}
	}
}
