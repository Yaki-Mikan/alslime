package chat

import "alslime/internal/i18n"

// chat API の route 断片。
const (
	routeSubmit     = "/chat/submit"
	routeStatus     = "/chat/status/{jobId}"
	routeRegenerate = "/regenerate"
	routeSummarize  = "/summarize"
	pathParamJobID  = "jobId"
)

// 分離モードの画像生成ジョブの段階（status API の stage）。
const (
	stageAnalyzing     = "analyzing"
	stageRenderWaiting = "render-waiting"
	stageRendering     = "rendering"
)

// chat API が返すエラー・メッセージの i18n キー。
const (
	errKeyInvalidJSONBody   = i18n.KeyErrorInvalidJSONBody
	errKeyMessageRequired   = i18n.KeyErrorMessageRequired
	errKeySessionIDRequired = i18n.KeyErrorSessionIDRequired
	errKeyJobNotFound       = i18n.KeyErrorJobNotFound
	errKeyAlreadyProcessing = i18n.KeyErrorAlreadyProcessing
	msgKeyProcessing        = i18n.KeyMessageProcessing
	labelKeyRegenerate      = i18n.KeyLabelRegenerate
	labelKeyChat            = i18n.KeyLabelChat
	labelKeySummarize       = i18n.KeyLabelSummarize
)
