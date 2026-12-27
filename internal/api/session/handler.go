// Package session はセッション一覧・再開・履歴読み書きの API を提供する。
package session

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"

	"alslime/internal/api/apierror"
	"alslime/internal/api/apiresponse"
	"alslime/internal/config"
	sessiondom "alslime/internal/domain/sessions"
	"alslime/internal/domain/tempcharacters"
	jobsvc "alslime/internal/jobs"
)

// NativeSessionSweeper は削除されたセッションのネイティブ履歴を即時掃除する境界。
// housekeeping.Sweeper が満たす（具象への依存を避けるためインターフェースで受ける）。
type NativeSessionSweeper interface {
	SweepSessionNatives(geminiID, claudeID, antigravityID, museID string)
}

// SidecarRemover は Antigravity sidecar を削除する境界。
type SidecarRemover interface {
	Remove(sessionID string) error
}

// TTSAudioRemover は生成音声を削除する境界（セッション削除連動。要件10章）。
type TTSAudioRemover interface {
	DeleteSession(sessionID string) error
}

// ImageAnalysisRemover は画像生成の AI 分析結果の保持を削除する境界（セッション削除連動）。
type ImageAnalysisRemover interface {
	DeleteSession(sessionID string) error
}

// Deps は session API の依存。
type Deps struct {
	Sessions      *sessiondom.Service
	Queue         *jobsvc.Queue
	NativeSweeper NativeSessionSweeper // nil 可（ネイティブ掃除なし）
	Sidecars      SidecarRemover       // nil 可（sidecar 削除なし）
	TTSAudio      TTSAudioRemover      // nil 可（生成音声の連動削除なし）
	ImageAnalysis ImageAnalysisRemover // nil 可（AI 分析結果の保持の連動削除なし）
	// RegisteredTempCharacters は登録済みキャラクターの「一時キャラ ID → 設定ファイルのパス」を返す。
	// セッション復元時に一時キャラクターを照合し、登録済みへ書き換えるために使う。nil 可（照合なし）。
	RegisteredTempCharacters func() map[string]string
}

// Register は session / history 系 API を登録する。
func Register(mux *http.ServeMux, deps Deps) {
	mux.HandleFunc(http.MethodGet+" "+config.APIPrefix+routeSessions, handleList(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeSessionNew, handleNew(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeSessionResume, handleResume(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeSessionApplySSRP, handleApplySSRPSettings(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeSessionTitle, handleTitle(deps))
	mux.HandleFunc(http.MethodDelete+" "+config.APIPrefix+routeSessionDelete, handleDelete(deps))
	mux.HandleFunc(http.MethodGet+" "+config.APIPrefix+routeChatHistory, handleHistory(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeChatHistoryUpdate, handleHistoryUpdate(deps))
	mux.HandleFunc(http.MethodPost+" "+config.APIPrefix+routeSessionSummary, handleSummaryUpdate(deps))
	mux.HandleFunc(http.MethodDelete+" "+config.APIPrefix+routeSessionSummary, handleSummaryDelete(deps))
}

type listResponse struct {
	Sessions []sessiondom.ListItem `json:"sessions"`
}

type newRequest struct {
	SSRPSettings map[string]any `json:"ssrpSettings,omitempty"`
	ModelType    string         `json:"modelType,omitempty"`
}

type resumeRequest struct {
	SessionIndex any    `json:"sessionIndex"`
	SessionID    string `json:"sessionId"`
	ModelType    string `json:"modelType,omitempty"`
}

type resumeResponse struct {
	Success     bool                 `json:"success"`
	Message     string               `json:"message"`
	MessageKey  string               `json:"messageKey"`
	History     []sessiondom.Message `json:"history"`
	Config      map[string]any       `json:"config,omitempty"`
	UIState     map[string]any       `json:"uiState,omitempty"`
	IsSSRP      bool                 `json:"isSSRP"`
	ModelType   sessiondom.ModelType `json:"modelType"`
	LastModel   string               `json:"lastModel,omitempty"`
	ActiveJobID string               `json:"activeJobId,omitempty"`
	// ActiveJobType は ActiveJobID の種別。要約は応答を返さないため、画面が送信と区別して待つ。
	ActiveJobType string               `json:"activeJobType,omitempty"`
	Summaries     []sessiondom.Summary `json:"summaries"`
}

type historyResponse struct {
	Messages  []sessiondom.Message `json:"messages"`
	Summaries []sessiondom.Summary `json:"summaries"`
}

type summaryUpdateRequest struct {
	Content string `json:"content"`
}

type summariesResponse struct {
	Success   bool                 `json:"success"`
	Summaries []sessiondom.Summary `json:"summaries"`
}

type applySSRPRequest struct {
	SessionID       string         `json:"sessionId"`
	SSRPSettings    map[string]any `json:"ssrpSettings,omitempty"`
	SuppressConfirm *bool          `json:"suppressConfirm,omitempty"`
}

type applySSRPResponse struct {
	Success      bool           `json:"success"`
	SSRPSettings map[string]any `json:"ssrpSettings,omitempty"`
	UIState      map[string]any `json:"uiState,omitempty"`
}

type titleRequest struct {
	Title *string `json:"title"`
}

type titleResponse struct {
	Success bool   `json:"success"`
	Title   string `json:"title"`
}

type historyUpdateRequest struct {
	SessionID string  `json:"sessionId"`
	MessageID string  `json:"messageId"`
	Content   *string `json:"content"`
}

func handleList(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		items, err := deps.Sessions.List()
		if err != nil {
			apierror.Write(w, apierror.Internal(err))
			return
		}
		writeJSON(w, listResponse{Sessions: items})
	}
}

func handleNew(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req newRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		modelType := parseModelType(req.ModelType)
		deps.Sessions.StartNew(modelType, req.SSRPSettings)
		writeJSON(w, messageResponse{Success: true, Message: msgKeyNewSessionNext, MessageKey: msgKeyNewSessionNext})
	}
}

func handleResume(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req resumeRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		if req.SessionIndex == nil {
			apierror.Write(w, apierror.BadRequestKey(errKeySessionIndexRequired))
			return
		}
		if req.SessionID == "" {
			apierror.Write(w, apierror.BadRequestKey(errKeySessionIDRequired))
			return
		}

		// 一時キャラクターの照合: 登録済みキャラクターと ID が一致すれば、その場で書き換えて保存する。
		session, err := deps.Sessions.ReadReconciled(req.SessionID, func(s *sessiondom.UnifiedSession) bool {
			if deps.RegisteredTempCharacters == nil || s.SSRPSettings == nil {
				return false
			}
			return tempcharacters.ReconcileWith(s.SSRPSettings, deps.RegisteredTempCharacters)
		})
		if err != nil {
			writeReadError(w, err)
			return
		}
		// 設定は読み込み済みの session から直接取る
		//（Sessions.Config は内部で同じファイルをもう一度フルパースするため使わない）。
		var config map[string]any
		isSSRP := false
		if session.SSRPSettings != nil {
			config = session.SSRPSettings
			isSSRP = session.IsSSRP
		}
		history := session.Messages
		modelType := session.Bindings.ActiveModelType
		if modelType == "" {
			modelType = parseModelType(req.ModelType)
		}
		res := resumeResponse{
			Success:    true,
			Message:    msgKeyResumeSession,
			MessageKey: msgKeyResumeSession,
			History:    history,
			Config:     config,
			UIState:    session.UIState,
			IsSSRP:     isSSRP,
			ModelType:  modelType,
			LastModel:  session.LastModel,
			Summaries:  summariesOf(session),
		}
		if res.LastModel == "" && session.SSRPSettings != nil {
			res.LastModel, _ = session.SSRPSettings["lastModel"].(string)
		}
		if active, ok := deps.Queue.ActiveBySessionID(req.SessionID); ok {
			res.ActiveJobID = active.JobID
			res.ActiveJobType = string(active.Type)
		}
		writeJSON(w, res)
	}
}

// handleApplySSRPSettings は SSRP 設定のセッションへの明示反映と、
// 送信時確認モーダルの抑制フラグ保存を担う（どちらも独立指定可）。
func handleApplySSRPSettings(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req applySSRPRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		if req.SessionID == "" {
			apierror.Write(w, apierror.BadRequestKey(errKeySessionIDRequired))
			return
		}
		session, err := deps.Sessions.ApplySSRPSettings(req.SessionID, req.SSRPSettings, req.SuppressConfirm)
		if err != nil {
			writeReadError(w, err)
			return
		}
		writeJSON(w, applySSRPResponse{
			Success:      true,
			SSRPSettings: session.SSRPSettings,
			UIState:      session.UIState,
		})
	}
}

func handleTitle(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue(pathParamSessionID)
		var req titleRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		if sessionID == "" || req.Title == nil {
			apierror.Write(w, apierror.BadRequestKey(errKeySessionTitleRequired))
			return
		}
		title, err := deps.Sessions.UpdateTitle(sessionID, *req.Title)
		if err != nil {
			writeReadError(w, err)
			return
		}
		writeJSON(w, titleResponse{Success: true, Title: title})
	}
}

func handleDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sessionID := r.PathValue(pathParamSessionID)
		if sessionID == "" {
			apierror.Write(w, apierror.BadRequestKey(errKeySessionIDRequired))
			return
		}
		// 応答待ちや要約の途中なら先に止める（消した会話のために AI を動かし続けない）。
		if deps.Queue != nil {
			if active, ok := deps.Queue.ActiveBySessionID(sessionID); ok {
				deps.Queue.Cancel(active.JobID)
			}
		}
		// 正本を削除し、紐づくネイティブ掃除のための binding を受け取る。
		deleted, err := deps.Sessions.Delete(sessionID)
		if err != nil {
			writeReadError(w, err)
			return
		}
		// 中間ファイル正本が消えた＝ネイティブは再生成元を失うため、即時連動掃除する。
		if deps.NativeSweeper != nil {
			geminiID, claudeID, antigravityID, museID := nativeBindingIDs(deleted)
			deps.NativeSweeper.SweepSessionNatives(geminiID, claudeID, antigravityID, museID)
		}
		// Antigravity sidecar も連動削除（存在しなければ無視）。
		if deps.Sidecars != nil {
			_ = deps.Sidecars.Remove(sessionID)
		}
		// 生成音声（tts_audio/<sessionId>）も連動削除（存在しなければ無視。要件10章）。
		if deps.TTSAudio != nil {
			_ = deps.TTSAudio.DeleteSession(sessionID)
		}
		// 画像生成の AI 分析結果の保持も連動削除（存在しなければ無視）。
		if deps.ImageAnalysis != nil {
			_ = deps.ImageAnalysis.DeleteSession(sessionID)
		}
		writeJSON(w, simpleSuccessResponse{Success: true})
	}
}

// nativeBindingIDs は削除セッションの各 provider ネイティブセッションIDを取り出す。
// binding が無いものは空文字（掃除側でスキップされる）。
func nativeBindingIDs(session sessiondom.UnifiedSession) (gemini, claude, antigravity, muse string) {
	if b := session.Bindings.Gemini; b != nil {
		gemini = b.NativeSessionID
	}
	if b := session.Bindings.Claude; b != nil {
		claude = b.NativeSessionID
	}
	if b := session.Bindings.Antigravity; b != nil {
		antigravity = b.NativeSessionID
	}
	if b := session.Bindings.Muse; b != nil {
		muse = b.NativeSessionID
	}
	return gemini, claude, antigravity, muse
}

func handleHistory(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		session, err := deps.Sessions.Read(r.PathValue(pathParamSessionID))
		if err != nil {
			writeReadError(w, err)
			return
		}
		writeJSON(w, historyResponse{Messages: session.Messages, Summaries: summariesOf(session)})
	}
}

func handleHistoryUpdate(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req historyUpdateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		if req.SessionID == "" || req.MessageID == "" || req.Content == nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyHistoryUpdateRequired))
			return
		}
		if err := deps.Sessions.UpdateMessageContent(req.SessionID, req.MessageID, *req.Content); err != nil {
			writeReadError(w, err)
			return
		}
		writeJSON(w, simpleSuccessResponse{Success: true})
	}
}

func handleSummaryUpdate(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req summaryUpdateRequest
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			apierror.Write(w, apierror.BadRequestKey(errKeyInvalidJSONBody))
			return
		}
		writeSummaryChange(w, deps, r, func(sessionID, summaryID string) (sessiondom.UnifiedSession, error) {
			return deps.Sessions.UpdateSummary(sessionID, summaryID, req.Content)
		})
	}
}

func handleSummaryDelete(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		writeSummaryChange(w, deps, r, deps.Sessions.DeleteSummary)
	}
}

// writeSummaryChange は要約の変更を行い、変更後の要約一覧を返す。
// 送信や要約の途中で変えると AI へ渡した内容と食い違うため、処理中の会話では受け付けない。
func writeSummaryChange(w http.ResponseWriter, deps Deps, r *http.Request, change func(sessionID, summaryID string) (sessiondom.UnifiedSession, error)) {
	sessionID := r.PathValue(pathParamSessionID)
	if _, active := deps.Queue.ActiveBySessionID(sessionID); active {
		apierror.Write(w, apierror.NewKey(http.StatusConflict, errKeyAlreadyProcessing))
		return
	}
	session, err := change(sessionID, r.PathValue(pathParamSummaryID))
	switch {
	case errors.Is(err, sessiondom.ErrSummaryNotFound):
		apierror.Write(w, apierror.NotFoundKey(err.Error()))
	case errors.Is(err, sessiondom.ErrSummaryContentRequired):
		apierror.Write(w, apierror.BadRequestKey(err.Error()))
	case err != nil:
		writeReadError(w, err)
	default:
		writeJSON(w, summariesResponse{Success: true, Summaries: summariesOf(session)})
	}
}

// summariesOf は要約の一覧を返す。画面が無しと区別せず扱えるよう、無い場合も空の一覧にする。
func summariesOf(session sessiondom.UnifiedSession) []sessiondom.Summary {
	if session.Summaries == nil {
		return []sessiondom.Summary{}
	}
	return session.Summaries
}

func parseModelType(value string) sessiondom.ModelType {
	switch value {
	case string(sessiondom.ModelGemini):
		return sessiondom.ModelGemini
	case string(sessiondom.ModelClaude):
		return sessiondom.ModelClaude
	default:
		return sessiondom.ModelAntigravity
	}
}

func writeReadError(w http.ResponseWriter, err error) {
	if errors.Is(err, os.ErrNotExist) {
		apierror.Write(w, apierror.NotFoundKey(errKeySessionNotFound))
		return
	}
	if errors.Is(err, sessiondom.ErrInvalidUnifiedSession) {
		apierror.Write(w, apierror.BadRequestKey(errKeyInvalidUnifiedSession))
		return
	}
	if errors.Is(err, sessiondom.ErrMessageNotFound) {
		apierror.Write(w, apierror.NotFoundKey(errKeyMessageNotFound))
		return
	}
	if errors.Is(err, sessiondom.ErrUserMessageEmpty) {
		apierror.Write(w, apierror.BadRequestKey(err.Error()))
		return
	}
	apierror.Write(w, apierror.Internal(err))
}

func writeJSON(w http.ResponseWriter, v any) {
	_ = apiresponse.WriteJSON(w, http.StatusOK, v)
}
