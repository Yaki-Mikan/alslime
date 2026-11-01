// Package usermodels は ユーザー編集のモデル一覧設定の service 層。
//
// 保存時の検証・正規化と、内蔵デフォルトとのマージ結果（モデル一覧の正本）の
// 提供を担う（配布公開準備その2 09番）。永続化は storage/usermodels へ委譲する。
package usermodels

import (
	"errors"
	"strings"

	"alslime/internal/coreapi"
	"alslime/internal/domain/apiproviders"
	"alslime/internal/domain/models"
	"alslime/internal/i18n"
	usermodelsstore "alslime/internal/storage/usermodels"
)

// 検証エラー。handler 層で i18n キー付きの BadRequest へ変換する。
var (
	// ErrModelIDRequired は追加行の ID が空。
	ErrModelIDRequired = errors.New(i18n.KeyErrorModelIDRequired)
	// ErrModelIDDuplicate は追加行同士の ID 重複。
	ErrModelIDDuplicate = errors.New(i18n.KeyErrorModelIDDuplicate)
	// ErrModelIDConflictsBuiltIn は内蔵デフォルトと同一 ID の追加。
	ErrModelIDConflictsBuiltIn = errors.New(i18n.KeyErrorModelIDConflictsBuiltIn)
	// ErrInvalidProvider は gemini / claude / antigravity / muse / openai_compat / 空 以外の provider 指定。
	ErrInvalidProvider = errors.New(i18n.KeyErrorInvalidModelProvider)
	// ErrInvalidThinkingLevel は high / medium / low 以外の Thinking Level。
	ErrInvalidThinkingLevel = errors.New(i18n.KeyErrorInvalidThinkingLevel)
	// ErrThinkingPairIncomplete は geminiBase / thinkingLevel の片方だけの指定。
	ErrThinkingPairIncomplete = errors.New(i18n.KeyErrorThinkingPairIncomplete)
	// ErrThinkingNotGemini は Gemini 経路にならない ID への Thinking 指定。
	ErrThinkingNotGemini = errors.New(i18n.KeyErrorThinkingNotGemini)
	// ErrConnectionRequired は openai_compat 行の ConnectionID 未指定。
	ErrConnectionRequired = errors.New(i18n.KeyUserModelsErrorConnectionRequired)
	// ErrRemoteModelRequired は openai_compat 行の RemoteModelID 未指定。
	ErrRemoteModelRequired = errors.New(i18n.KeyUserModelsErrorRemoteModelRequired)
	// ErrConnectionNotFound は存在しない接続先 ID の指定。
	ErrConnectionNotFound = errors.New(i18n.KeyUserModelsErrorConnectionNotFound)
)

// RowError は保存時検証で特定の行が原因のエラー。画面で原因のモデルを示すため、
// その行の ID と名前を持つ。errors.Is は元のエラーで判定できる。
type RowError struct {
	Err       error
	ModelID   string
	ModelName string
}

func (e *RowError) Error() string { return e.Err.Error() }

func (e *RowError) Unwrap() error { return e.Err }

func rowError(m models.UserModel, err error) error {
	return &RowError{Err: err, ModelID: m.ID, ModelName: m.Name}
}

// IsValidationError は err が保存時検証エラー（BadRequest 相当）かどうかを返す。
func IsValidationError(err error) bool {
	for _, target := range []error{
		ErrModelIDRequired,
		ErrModelIDDuplicate,
		ErrModelIDConflictsBuiltIn,
		ErrInvalidProvider,
		ErrInvalidThinkingLevel,
		ErrThinkingPairIncomplete,
		ErrThinkingNotGemini,
		ErrConnectionRequired,
		ErrRemoteModelRequired,
		ErrConnectionNotFound,
		apiproviders.ErrRemoteModelInvalid,
	} {
		if errors.Is(err, target) {
			return true
		}
	}
	return false
}

// ThinkingAlias はユーザー定義 Thinking エイリアスの provider 中立表現。
// Level は "HIGH" / "MEDIUM" / "LOW" へ正規化済み。
// .gemini/settings.json への焼き込み形式の知識は providers/gemini 側に閉じる。
type ThinkingAlias struct {
	BaseModel string
	Level     string
}

// Store は永続化境界。
type Store interface {
	Load() (usermodelsstore.Data, error)
	Save(data usermodelsstore.Data) error
}

// Service は ユーザーモデル設定の取得・更新・マージを担う。
type Service struct {
	store Store
	// connectionExists は openai_compat 行の接続先実在確認。
	connectionExists func(connectionID string) (bool, error)
}

// New は Service を生成し、保存済みの明示 provider 指定を種別判定へ反映する。
// 起動直後からチャット投入・疎通確認の経路判定（models.KindOf）が
// ユーザー指定どおりになるよう、ここで一度同期する（読み込み失敗時は既定判定のまま）。
func New(store Store, connectionExists func(connectionID string) (bool, error)) *Service {
	s := &Service{store: store, connectionExists: connectionExists}
	if data, err := store.Load(); err == nil {
		syncKindOverrides(data.Added)
	}
	return s
}

// syncKindOverrides は added の明示 provider 指定を models.KindOf へ全置換で反映する。
func syncKindOverrides(added []models.UserModel) {
	kinds := map[string]models.Kind{}
	for _, m := range added {
		if kind, ok := models.ParseKind(m.Provider); ok {
			kinds[m.ID] = kind
		}
	}
	models.SetUserKinds(kinds)
}

// Get は現在のユーザーモデル設定を返す。未作成なら空。
func (s *Service) Get() (usermodelsstore.Data, error) {
	data, err := s.store.Load()
	if err != nil {
		return usermodelsstore.Data{}, err
	}
	return normalize(data), nil
}

// Update は data を検証・正規化して全置換保存し、保存後の内容を返す。
func (s *Service) Update(data usermodelsstore.Data) (usermodelsstore.Data, error) {
	validated, err := validate(data, s.connectionExists)
	if err != nil {
		return usermodelsstore.Data{}, err
	}
	if err := s.store.Save(validated); err != nil {
		return usermodelsstore.Data{}, err
	}
	syncKindOverrides(validated.Added)
	return validated, nil
}

// Merged はモデル一覧の正本（内蔵デフォルト − hidden ＋ added）を返す。
func (s *Service) Merged() ([]models.Model, error) {
	data, err := s.store.Load()
	if err != nil {
		return nil, err
	}
	return models.Merge(data.Added, data.Hidden), nil
}

// GeminiAliases はユーザー定義 Thinking エイリアス（ID → 中立表現）を返す。
// providers/gemini が送信のたびに参照し、customAliases へ焼き込む。
func (s *Service) GeminiAliases() (map[string]ThinkingAlias, error) {
	data, err := s.store.Load()
	if err != nil {
		return nil, err
	}
	out := map[string]ThinkingAlias{}
	for _, m := range data.Added {
		base := strings.TrimSpace(m.GeminiBase)
		level := normalizeLevel(m.ThinkingLevel)
		if m.ID == "" || base == "" || level == "" {
			continue
		}
		out[m.ID] = ThinkingAlias{BaseModel: base, Level: level}
	}
	return out, nil
}

// validate は 09番 3.3 の検証ルールを適用し、正規化済みの Data を返す。
// connectionExists は openai_compat 行の接続先実在確認。
func validate(data usermodelsstore.Data, connectionExists func(string) (bool, error)) (usermodelsstore.Data, error) {
	builtin := models.BuiltInIDs()
	seen := map[string]bool{}
	added := make([]models.UserModel, 0, len(data.Added))
	for _, m := range data.Added {
		m.ID = strings.TrimSpace(m.ID)
		m.Name = strings.TrimSpace(m.Name)
		m.Description = strings.TrimSpace(m.Description)
		m.Provider = strings.ToLower(strings.TrimSpace(m.Provider))
		m.GeminiBase = strings.TrimSpace(m.GeminiBase)
		m.ThinkingLevel = strings.ToLower(strings.TrimSpace(m.ThinkingLevel))
		m.ConnectionID = strings.TrimSpace(m.ConnectionID)

		// openai_compat 行は重複判定より前に ID をサーバー正規化する
		//（クライアントが異なる ID を送ってもエラーにせず上書き）。
		if err := normalizeOpenAICompatRow(&m, connectionExists); err != nil {
			return usermodelsstore.Data{}, rowError(m, err)
		}

		if m.ID == "" {
			return usermodelsstore.Data{}, rowError(m, ErrModelIDRequired)
		}
		if m.Provider != "" {
			if _, ok := models.ParseKind(m.Provider); !ok {
				return usermodelsstore.Data{}, rowError(m, ErrInvalidProvider)
			}
		}
		if seen[m.ID] {
			return usermodelsstore.Data{}, rowError(m, ErrModelIDDuplicate)
		}
		if builtin[m.ID] {
			return usermodelsstore.Data{}, rowError(m, ErrModelIDConflictsBuiltIn)
		}
		if err := validateThinking(m); err != nil {
			return usermodelsstore.Data{}, rowError(m, err)
		}
		seen[m.ID] = true
		added = append(added, m)
	}

	// hidden は内蔵 ID に実在するものだけ残す（不正値は黙って除去。ID 空は対象外）。
	hidden := make([]string, 0, len(data.Hidden))
	hiddenSeen := map[string]bool{}
	for _, id := range data.Hidden {
		id = strings.TrimSpace(id)
		if id == "" || !builtin[id] || hiddenSeen[id] {
			continue
		}
		hiddenSeen[id] = true
		hidden = append(hidden, id)
	}

	return usermodelsstore.Data{Added: added, Hidden: hidden}, nil
}

// normalizeOpenAICompatRow は openai_compat 行を検証し、ID をサーバー正規化値で
// 上書きする（該当しない行は何もしない）。
//
// Thinking / GeminiBase の併用不可は既存 validateThinking が m.Kind() 判定で弾く
// （openai_compat 行は KindGemini にならないため ErrThinkingNotGemini になる）。
func normalizeOpenAICompatRow(m *models.UserModel, connectionExists func(string) (bool, error)) error {
	isCompat := m.Provider == string(models.KindOpenAICompat) ||
		models.KindOf(m.ID) == models.KindOpenAICompat
	if !isCompat {
		return nil
	}
	if m.ConnectionID == "" {
		return ErrConnectionRequired
	}
	if strings.TrimSpace(m.RemoteModelID) == "" {
		return ErrRemoteModelRequired
	}
	normalized, err := apiproviders.ValidateRemoteModelID(m.RemoteModelID)
	if err != nil {
		return err
	}
	m.RemoteModelID = normalized
	if connectionExists == nil {
		// 実在確認不能（結線不備）。安全側で不存在扱いにする。
		return ErrConnectionNotFound
	}
	exists, err := connectionExists(m.ConnectionID)
	if err != nil {
		return err
	}
	if !exists {
		return ErrConnectionNotFound
	}
	m.Provider = string(models.KindOpenAICompat)
	m.ID = models.BuildOpenAICompatID(m.ConnectionID, m.RemoteModelID)
	return nil
}

func validateThinking(m models.UserModel) error {
	if m.GeminiBase == "" && m.ThinkingLevel == "" {
		return nil
	}
	if m.GeminiBase == "" || m.ThinkingLevel == "" {
		return ErrThinkingPairIncomplete
	}
	if normalizeLevel(m.ThinkingLevel) == "" {
		return ErrInvalidThinkingLevel
	}
	// 明示 provider 指定があればそれを優先して Gemini 経路かどうかを判定する。
	if m.Kind() != models.KindGemini {
		return ErrThinkingNotGemini
	}
	return nil
}

// normalizeLevel は入力の Thinking Level を "HIGH" / "MEDIUM" / "LOW" へ正規化する。
// 不正値は空文字。
func normalizeLevel(level string) string {
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "high":
		return "HIGH"
	case "medium":
		return "MEDIUM"
	case "low":
		return "LOW"
	default:
		return ""
	}
}

// normalize は Load 直後の nil スライスを空スライスへ寄せる（JSON レスポンスの null 回避）。
func normalize(data usermodelsstore.Data) usermodelsstore.Data {
	if data.Added == nil {
		data.Added = []models.UserModel{}
	}
	if data.Hidden == nil {
		data.Hidden = []string{}
	}
	return data
}

// ResolveAPIRequestTarget は openai_compat の統一モデル ID から送信先を解決する。
//
// チャット本体（CoreDeps.ResolveAPIRequestTarget）・疎通確認・画像生成のタグ判定が
// 同じ規則を共有する唯一の実体。登録済みユーザーモデルであること、接続先が実在し
// 有効であることを確認し、Preset は接続先メタデータ正本の値をカタログで再検証して
// 返す（クライアント入力からは決めない）。
//
// 失敗は *coreapi.ProviderFailure で返す（普通の error だと chatflow で一律
// provider_execution_error に潰れるため）。不存在・無効は api_connection_unavailable、
// 正本に不正な Preset が入っていた場合は固定指示を黙って省かず api_internal_error で止める。
func (s *Service) ResolveAPIRequestTarget(conns *apiproviders.Service, modelID string) (coreapi.APIRequestTarget, error) {
	unavailable := func() error {
		return &coreapi.ProviderFailure{
			Type:       coreapi.APIErrorConnectionUnavailable,
			MessageKey: i18n.KeyChatErrorAPIConnectionUnavailable,
		}
	}
	trimmed := strings.TrimSpace(modelID)
	connectionID, remoteModelID, ok := models.ParseOpenAICompatID(trimmed)
	if !ok || conns == nil {
		return coreapi.APIRequestTarget{}, unavailable()
	}
	data, err := s.Get()
	if err != nil {
		return coreapi.APIRequestTarget{}, unavailable()
	}
	found := false
	for _, m := range data.Added {
		if m.ID == trimmed {
			found = true
			break
		}
	}
	if !found {
		return coreapi.APIRequestTarget{}, unavailable()
	}
	conn, ok, err := conns.Get(connectionID)
	if err != nil || !ok || !conn.Enabled {
		return coreapi.APIRequestTarget{}, unavailable()
	}
	if _, ok := apiproviders.PresetByID(conn.Preset); !ok {
		return coreapi.APIRequestTarget{}, &coreapi.ProviderFailure{
			Type:       coreapi.APIErrorInternalError,
			MessageKey: i18n.KeyChatErrorAPIInternalError,
		}
	}
	return coreapi.APIRequestTarget{
		ConnectionID:  connectionID,
		RemoteModelID: remoteModelID,
		Preset:        conn.Preset,
	}, nil
}
