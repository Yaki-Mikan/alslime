// Package comfyuigate は ComfyUI 連携の public 側入口（12番 Phase C）。
//
// サイドカーモード時のルート登録を担う:
//   - generate-from-chat: ジョブ投入（本体キューの管轄。comfyui ドメインへは依存しない）
//   - それ以外の /api/comfyui/*: gate 判定 → サイドカーモジュールへリバースプロキシ
//
// in-process モード（モジュール未配置時のフォールバック）のルート登録は
// core 側の coreapi.ComfyProvider.RegisterRoutes が担う。フロントから見た
// API 形状は両モードで完全に同一。
package comfyuigate

import (
	"encoding/json"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strings"

	"alslime/internal/api/apierror"
	"alslime/internal/api/apiresponse"
	"alslime/internal/config"
	"alslime/internal/coreapi"
	"alslime/internal/domain/models"
	"alslime/internal/features"
	"alslime/internal/i18n"
	jobsvc "alslime/internal/jobs"
)

const (
	routeBase             = config.APIPrefix + "/comfyui"
	routeGenerateFromChat = "/generate-from-chat"
)

// ModuleTarget はサイドカーモジュールへの接続先解決（internal/module.Manager が満たす）。
type ModuleTarget interface {
	// BaseURL はモジュールのベース URL。未起動なら nil。
	BaseURL() *url.URL
	// Secret は本体⇔モジュール間 RPC の共有シークレット。
	Secret() string
}

// Deps はサイドカーモードの public 側依存。
type Deps struct {
	// Gate は利用者向け機能ゲート（本体側で判定してからモジュールへ転送する）。
	Gate coreapi.FeatureGate
	// Queue は generate-from-chat のジョブ投入先。
	Queue *jobsvc.Queue
	// TagJudgeKind はタグ判定 provider 種別の解決（core 供給。nil なら既定の Antigravity 扱い）。
	TagJudgeKind func() models.Kind
	// SplitImageJob は画像生成を分析ジョブと生成ジョブに分ける設定かの解決（nil なら統合）。
	// サイドカーモードの本体は ComfyUI 実装を持たないため、共通ワークスペースの設定ファイルを
	// 直接読む ReadSplitImageJob を渡す。
	SplitImageJob func() bool
	// StoredAnalysisBackend は、チャットバブルに今の生成方式用の AI 分析結果が保持されていれば、
	// その生成方式（coreapi.ImageBackendComfyUI / ImageBackendAPI）と true を返す（nil なら
	// 保持を見ない）。SplitImageJob と同じ理由で、設定ファイルと保持ファイルを直接読む関数を渡す。
	StoredAnalysisBackend func(sessionID, messageID, turnID string, turnIndex *int) (string, bool)
	// Module はモジュールへの接続先解決。
	Module ModuleTarget
}

// RegisterProxy はサイドカーモード時の ComfyUI ルートを登録する。
func RegisterProxy(mux *http.ServeMux, deps Deps) {
	mux.HandleFunc("POST "+routeBase+routeGenerateFromChat,
		requireGate(deps.Gate, handleGenerateFromChat(deps)))

	proxy := &httputil.ReverseProxy{
		// テスト生成の途中経過（SSE）を溜めずに流すため、応答は受け取り次第書き出す。
		FlushInterval: -1,
		Rewrite: func(pr *httputil.ProxyRequest) {
			// Rewrite 時点で target は確定済み（ハンドラ側で nil を弾いている）。
			pr.SetURL(deps.Module.BaseURL())
			pr.Out.Header.Set(coreapi.ModuleAuthHeader, deps.Module.Secret())
		},
	}
	mux.Handle(routeBase+"/", requireGate(deps.Gate,
		func(w http.ResponseWriter, r *http.Request) {
			if deps.Module == nil || deps.Module.BaseURL() == nil {
				// モジュール未起動（起動待ち・起動失敗）。
				apierror.Write(w, apierror.NewKey(http.StatusServiceUnavailable, i18n.KeyErrorComfyUIServiceMissing))
				return
			}
			proxy.ServeHTTP(w, r)
		}))
}

// requireGate は ComfyUI route 全体を tier gate 配下へ置く。gate 未注入は安全側で全拒否。
func requireGate(gate coreapi.FeatureGate, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if gate == nil || !gate.Enabled(string(features.FeatureComfyUI)) {
			apierror.Write(w, apierror.ForbiddenKey(i18n.KeyFeatureTierUnavailable))
			return
		}
		next(w, r)
	}
}

type generateFromChatRequest struct {
	SessionID string `json:"sessionId"`
	MessageID string `json:"messageId"`
	// TurnID / TurnIndex は生成対象のチャットバブル指定（省略時は従来動作）。
	TurnID        string            `json:"turnId,omitempty"`
	TurnIndex     *int              `json:"turnIndex,omitempty"`
	CharacterName string            `json:"characterName,omitempty"`
	TemplateName  string            `json:"templateName,omitempty"`
	AITags        map[string]string `json:"aiTags,omitempty"`
	DirectTags    map[string]string `json:"directTags,omitempty"`
	SelectedKeys  map[string]string `json:"selectedKeys,omitempty"`
	// PresetName は API サービスの生成プリセット名（任意。内蔵経路と同じ扱い）。
	PresetName string `json:"presetName,omitempty"`
}

type queuedResponse struct {
	JobID  string `json:"jobId"`
	Status string `json:"status"`
}

type duplicateResponse struct {
	Success       bool   `json:"success"`
	Error         string `json:"error"`
	MessageKey    string `json:"messageKey"`
	ExistingJobID string `json:"existingJobId"`
}

type failureResponse struct {
	Success bool   `json:"success"`
	Error   string `json:"error"`
}

// handleGenerateFromChat はチャットからの画像生成ジョブ投入（api/comfyui の同名
// ハンドラの public 移植。comfyui ドメインへの依存を TagJudgeKind 注入で置き換え、
// レスポンス形は完全互換）。
func handleGenerateFromChat(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if deps.Queue == nil {
			apierror.Write(w, apierror.NewKey(http.StatusNotImplemented, i18n.KeyErrorImageQueueUnavailable))
			return
		}
		var req generateFromChatRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(i18n.KeyErrorInvalidJSONBody))
			return
		}
		if req.SessionID == "" || req.MessageID == "" {
			_ = apiresponse.WriteJSON(w, http.StatusBadRequest, failureResponse{
				Success: false, Error: i18n.KeyErrorSessionMessageRequired,
			})
			return
		}
		if req.TurnIndex != nil && *req.TurnIndex < 0 {
			apierror.Write(w, apierror.BadRequestKey(i18n.KeyErrorInvalidJSONBody))
			return
		}
		payload := coreapi.ImageGeneratePayload{
			SessionID:     req.SessionID,
			MessageID:     req.MessageID,
			TurnID:        req.TurnID,
			TurnIndex:     req.TurnIndex,
			CharacterName: req.CharacterName,
			TemplateName:  req.TemplateName,
			PresetName:    req.PresetName,
			AITags:        req.AITags,
			DirectTags:    req.DirectTags,
			SelectedKeys:  req.SelectedKeys,
		}
		kind := models.KindAntigravity
		if deps.TagJudgeKind != nil {
			kind = deps.TagJudgeKind()
		}
		// 押したチャットバブルに今の生成方式用の AI 分析結果が保持されていれば分析 AI を使わない
		// ため、分析 AI の枠ではなく生成の枠に積み、未分析のバブルの分析を待たずに進める。
		if deps.StoredAnalysisBackend != nil {
			if backend, ok := deps.StoredAnalysisBackend(req.SessionID, req.MessageID, req.TurnID, req.TurnIndex); ok {
				kind = coreapi.ImageRenderKind(backend)
				payload.UseStoredAnalysis = true
			}
		}
		// 分離モードでは分析ジョブだけを投入し、生成ジョブは分析の完了時に後続として積まれる。
		split := deps.SplitImageJob != nil && deps.SplitImageJob()
		added := deps.Queue.Add(coreapi.ImageGenerateSpec(payload, split, kind))
		if added.MaintenanceRejected {
			apierror.Write(w, apierror.NewKey(http.StatusConflict, i18n.KeyErrorUpdateMaintenance))
			return
		}
		if added.Duplicate {
			_ = apiresponse.WriteJSON(w, http.StatusConflict, duplicateResponse{
				Success:       false,
				Error:         i18n.KeyErrorAlreadyProcessing,
				MessageKey:    i18n.KeyErrorAlreadyProcessing,
				ExistingJobID: added.ExistingJobID,
			})
			return
		}
		_ = apiresponse.WriteJSON(w, http.StatusOK, queuedResponse{
			JobID: added.JobID, Status: string(jobsvc.StatusPending),
		})
	}
}

// ReadSplitImageJob は ComfyUI 設定ファイルを直接読み、画像生成ジョブの単位が
// 「分析と生成を分ける」かを返す。読めない・項目が無い場合は統合（false）。
//
// サイドカーモードの本体は comfyui ドメインを持たないため、設定の正規化は行わず
// imageJobMode の値だけを見る（値の定義は core 側の ImageJobModeSplit と一致させる）。
func ReadSplitImageJob(path string) bool {
	data, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	var cfg struct {
		ImageJobMode string `json:"imageJobMode"`
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return false
	}
	return cfg.ImageJobMode == splitImageJobMode
}

// splitImageJobMode は ComfyUI 設定の imageJobMode で「分析と生成を分ける」を表す値
// （core 側の comfyui.ImageJobModeSplit と同じ文字列）。
const splitImageJobMode = "split"

// ReadImageBackend は ComfyUI 設定ファイルを直接読み、選択中の生成方式を返す。
// 読めない・項目が無い・未知の値は ComfyUI 連携（core 側の設定の正規化と同じ扱い）。
func ReadImageBackend(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return coreapi.ImageBackendComfyUI
	}
	var cfg struct {
		ImageBackend string `json:"imageBackend"`
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return coreapi.ImageBackendComfyUI
	}
	if strings.TrimSpace(cfg.ImageBackend) == coreapi.ImageBackendAPI {
		return coreapi.ImageBackendAPI
	}
	return coreapi.ImageBackendComfyUI
}

// ReadImageAnalysisSide は ComfyUI 設定ファイルを直接読み、選択中の生成方式と使用モデルに
// 対応する、保持した AI 分析結果の区分を返す（使用モデルが読めなければ既定のモデルの区分）。
func ReadImageAnalysisSide(path string) string {
	backend := ReadImageBackend(path)
	data, err := os.ReadFile(path)
	if err != nil {
		return coreapi.ImageAnalysisSide(backend, "")
	}
	var cfg struct {
		APIServiceSettings map[string]struct {
			Model string `json:"model"`
		} `json:"apiServiceSettings"`
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return coreapi.ImageAnalysisSide(backend, "")
	}
	return coreapi.ImageAnalysisSide(backend, cfg.APIServiceSettings[novelAIServiceID].Model)
}

// novelAIServiceID は ComfyUI 設定の apiServiceSettings で NovelAI を表す鍵
// （core 側の comfyui.APIServiceNovelAI と同じ文字列）。
const novelAIServiceID = "novelai"
