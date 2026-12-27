package comfyuigate

import (
	"context"

	"alslime/internal/coreapi"
	"alslime/internal/domain/models"
	"alslime/internal/i18n"
	jobsvc "alslime/internal/jobs"
)

// StoredAnalysisRetryRunner は画像生成の受付ジョブ（統合ジョブ・分析ジョブ）の実行部を包む。
//
// 保持済みの AI 分析結果を使う前提で生成の枠に積んだジョブで、実行時に保持が見つからなかった
// とき（受付の後に破棄された等）は、同じ要求を分析 AI の枠で積み直す。in-process と
// サイドカーのどちらの実行部でも、見つからなかったことは i18n.KeyErrorImageAnalysisMissing で返る。
type StoredAnalysisRetryRunner struct {
	Inner jobsvc.Runner
	// TagJudgeKind は積み直し先の分析 AI の枠（nil なら受付と同じく既定の Antigravity 扱い）。
	TagJudgeKind func() models.Kind
}

func (r StoredAnalysisRetryRunner) Run(ctx context.Context, job jobsvc.Job) (jobsvc.Result, error) {
	result, err := r.Inner.Run(ctx, job)
	if err == nil || err.Error() != i18n.KeyErrorImageAnalysisMissing {
		return result, err
	}
	payload, ok := job.Payload.(coreapi.ImageGeneratePayload)
	if !ok || !payload.UseStoredAnalysis {
		return result, err
	}
	payload.UseStoredAnalysis = false
	kind := models.KindAntigravity
	if r.TagJudgeKind != nil {
		kind = r.TagJudgeKind()
	}
	next := coreapi.ImageGenerateSpec(payload, job.Type == jobsvc.TypeImageAnalyze, kind)
	return jobsvc.Result{FinalSessionID: payload.SessionID, Next: &next}, nil
}
