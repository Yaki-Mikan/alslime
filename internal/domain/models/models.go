// Package models はモデル一覧の正本と、モデル種別判定を集中管理する。
//
// 規約案の「モデル分岐は散らさない。中央に model resolver を置く」に従い、
// AVAILABLE_MODELS 相当の一覧と種別判定をここへ集約する。
// 各ハンドラが strings.HasPrefix(model, "claude-") のような判定を散らさないこと。
package models

import (
	"strings"
	"sync"
	"unicode"
	"unicode/utf8"
)

// Kind はモデルの種別。CLI 連携の分岐に使う。
type Kind string

const (
	// KindGemini は Gemini CLI 経路。
	KindGemini Kind = "gemini"
	// KindClaude は Claude 経路。
	KindClaude Kind = "claude"
	// KindAntigravity は Antigravity 経路。
	KindAntigravity Kind = "antigravity"
	// KindMuse は Muse Code（Meta の CLI）経路。
	KindMuse Kind = "muse"
	// KindOpenAICompat は OpenAI 互換 API 経路。
	KindOpenAICompat Kind = "openai_compat"
	// KindTTS は音声読み上げ（Irodori-TTS への送信）。AI CLI を使わないため
	// process.Manager では global 枠から独立した専用枠で同時数を制御する。
	KindTTS Kind = "tts"
	// KindComfyUI は画像生成の生成段（ComfyUI への投入と完了待ち）。AI CLI を使わないため
	// process.Manager では global 枠から独立した専用枠で同時数を制御する。
	KindComfyUI Kind = "comfyui"
	// KindImageAPI は画像生成の生成段のうち、外部の画像生成 API サービス（NovelAI 等）へ
	// 送る経路。1 アカウント 1 生成が原則のサービスに合わせ、専用枠で 1 件ずつ流す。
	KindImageAPI Kind = "image-api"
)

// ParseKind は provider 指定文字列を Kind へ解決する。
// 空文字・未知の値は ok=false（＝ID からの自動判定に委ねる）。
func ParseKind(s string) (Kind, bool) {
	switch Kind(s) {
	case KindGemini, KindClaude, KindAntigravity, KindMuse, KindOpenAICompat:
		return Kind(s), true
	default:
		return "", false
	}
}

// Model は利用者へ提示するモデル定義。
// 現行 Node 版の AVAILABLE_MODELS と同じ形（id / name / description）を保つ。
// Provider は経路種別（マージ時に確定値を埋める。レスポンス互換のため追加のみ）。
type Model struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	Description     string `json:"description"`
	Provider        Kind   `json:"provider,omitempty"`
	ConnectionID    string `json:"connectionId,omitempty"`
	ConnectionLabel string `json:"connectionLabel,omitempty"`
	RemoteModelID   string `json:"remoteModelId,omitempty"`
	// ThinkingLevels は Antigravity モデルで選べる Thinking レベル（"low" 等）。
	// Antigravity 以外と "antigravity" 単体（CLI 既定）では空。
	ThinkingLevels []string `json:"thinkingLevels,omitempty"`
	// Efforts は Muse Code のモデルで選べる推論の深さ（本体のモデル一覧の段階）。Muse Code 以外では空。
	Efforts []string `json:"efforts,omitempty"`
}

// Antigravity の Thinking レベル。Claude の effort と同じく実行時に別指定で受け取り、
// CLI へ渡す引数（--effort、または "Gemini 3.8 Flash (High)" のような名前）はモデル ID と合成して作る。
const (
	AntigravityThinkingLow    = "low"
	AntigravityThinkingMedium = "medium"
	AntigravityThinkingHigh   = "high"
	// AntigravityThinkingXHigh は High より深い段階。対応モデルは内蔵一覧の ThinkingLevels で定義する。
	AntigravityThinkingXHigh = "xhigh"
)

var (
	antigravityThinkingLevelsLowMediumHigh      = []string{AntigravityThinkingLow, AntigravityThinkingMedium, AntigravityThinkingHigh}
	antigravityThinkingLevelsLowMediumHighXHigh = []string{AntigravityThinkingLow, AntigravityThinkingMedium, AntigravityThinkingHigh, AntigravityThinkingXHigh}
	// antigravityThinkingSuffix は名前の形（"Gemini 3.8 Flash (High)"）に付ける Thinking 表記。
	// "(XHigh)" と "(High)" は括弧を含めて照合するため、片方がもう片方の末尾に一致することはない。
	antigravityThinkingSuffix = map[string]string{
		AntigravityThinkingLow:    "(Low)",
		AntigravityThinkingMedium: "(Medium)",
		AntigravityThinkingHigh:   "(High)",
		AntigravityThinkingXHigh:  "(XHigh)",
	}
	// antigravityThinkingSlugSuffix はスラッグの形（"gemini-3.8-flash-high"）に付く Thinking 表記。
	// "-xhigh" と "-high" はハイフンを含めて照合するため、片方がもう片方の末尾に一致することはない。
	antigravityThinkingSlugSuffix = map[string]string{
		AntigravityThinkingLow:    "-low",
		AntigravityThinkingMedium: "-medium",
		AntigravityThinkingHigh:   "-high",
		AntigravityThinkingXHigh:  "-xhigh",
	}
)

// available は内蔵デフォルトのモデル一覧。現行 Node 版 AVAILABLE_MODELS と同一順序・同一内容。
//
// 正本は「内蔵デフォルト＋ユーザー設定（user-models.json）のマージ」（Merge）。
// ここはマージの土台となる内蔵分のみを持つ（配布公開準備その2 09番）。
//
// 注意: モデル ID は現行フロントとの互換のため変更しない。
// 追加・更新時は現行版との差分を意識すること。
// Antigravity の ID には Thinking レベルを含めない（レベルは ThinkingLevels から
// 実行時に選び、CLI へ渡す引数は AntigravityCLIArgs で合成する）。
var available = []Model{
	{ID: "", Name: "Default model config", Description: "Default"},
	{ID: "gemini-2.5-flash", Name: "Fast all-round help", Description: "2.5 Flash"},
	{ID: "gemini-2.5-pro", Name: "Best at reasoning and thinking", Description: "2.5 Pro"},
	{ID: "gemini-3-flash-preview", Name: "The latest flash preview model", Description: "3 Flash Preview"},
	{ID: "gemini-3-pro-preview", Name: "The latest pro preview model", Description: "3 Pro Preview"},
	{ID: "gemini-3.1-pro-preview", Name: "The latest 3.1 pro preview model", Description: "3.1 Pro Preview"},
	{ID: "gemini-3.5-flash", Name: "Fast and efficient 3.5 model", Description: "3.5 Flash"},
	{ID: "flash-thinking-high", Name: "3.5 Flash (Thinking: High)", Description: "3.5 Flash Think High"},
	{ID: "flash-thinking-medium", Name: "3.5 Flash (Thinking: Medium)", Description: "3.5 Flash Think Medium"},
	{ID: "flash-thinking-low", Name: "3.5 Flash (Thinking: Low)", Description: "3.5 Flash Think Low"},
	{ID: "claude-opus-5-6", Name: "Claude Opus 5.6", Description: "Claude Opus 5.6"},
	{ID: "claude-opus-5-5", Name: "Claude Opus 5.5", Description: "Claude Opus 5.5"},
	{ID: "claude-fable-5-2", Name: "Claude Fable 5.2", Description: "Claude Fable 5.2"},
	{ID: "claude-fable-5-1", Name: "Claude Fable 5.1", Description: "Claude Fable 5.1"},
	{ID: "claude-fable-5", Name: "Claude Fable 5", Description: "Claude Fable 5"},
	{ID: "claude-opus-5", Name: "Claude Opus 5", Description: "Claude Opus 5"},
	{ID: "claude-opus-4-8", Name: "Claude Opus 4.8", Description: "Claude Opus 4.8"},
	{ID: "claude-opus-4-7", Name: "Claude Opus 4.7", Description: "Claude Opus 4.7"},
	{ID: "claude-opus-4-6", Name: "Claude Opus 4.6", Description: "Claude Opus 4.6"},
	{ID: "claude-opus-4-5-20251101", Name: "Claude Opus 4.5", Description: "Claude Opus 4.5"},
	{ID: "claude-sonnet-5-6", Name: "Claude Sonnet 5.6", Description: "Claude Sonnet 5.6"},
	{ID: "claude-sonnet-5-5", Name: "Claude Sonnet 5.5", Description: "Claude Sonnet 5.5"},
	{ID: "claude-sonnet-5", Name: "Claude Sonnet 5", Description: "Claude Sonnet 5"},
	{ID: "claude-sonnet-4-6", Name: "Claude Sonnet 4.6", Description: "Claude Sonnet 4.6"},
	{ID: "claude-haiku-4-5-20251001", Name: "Claude Haiku 4.5", Description: "Claude Haiku 4.5"},
	{ID: "antigravity", Name: "Antigravity CLI default", Description: "Antigravity CLI"},
	{ID: "antigravity:Gemini 4 Neon", Name: "Antigravity Gemini 4 Neon", Description: "Antigravity 4 Neon", ThinkingLevels: antigravityThinkingLevelsLowMediumHighXHigh},
	{ID: "antigravity:Gemini Helium", Name: "Antigravity Gemini Helium", Description: "Antigravity Helium", ThinkingLevels: antigravityThinkingLevelsLowMediumHighXHigh},
	{ID: "antigravity:Gemini 4 Hydrogen", Name: "Antigravity Gemini 4 Hydrogen", Description: "Antigravity 4 Hydrogen", ThinkingLevels: antigravityThinkingLevelsLowMediumHighXHigh},
	{ID: "antigravity:Gemini 4 Carbon", Name: "Antigravity Gemini 4 Carbon", Description: "Antigravity 4 Carbon", ThinkingLevels: antigravityThinkingLevelsLowMediumHigh},
}

const antigravityPrefix = "antigravity"

// musePrefix は Muse Code のモデル ID の接頭辞（"muse-wonder-1.0" 等）。
// 本体のモデル一覧をまだ取得していないときも、保存済みの選択を Muse Code の経路で扱うために使う。
const musePrefix = "muse-"

// MuseDefaultModelID は「Muse Code の既定」の項目の ID。この項目で送るときは --model を付けず、
// 本体の既定のモデルに任せる。本体のモデル一覧をまだ取得していないときも、この項目は必ず出す。
const MuseDefaultModelID = "muse"

// museDefaultName は「Muse Code の既定」の項目の表示名（Antigravity の既定の項目と同じく製品名で書く）。
const museDefaultName = "Muse Code default"

// MuseModel は Muse Code 本体のモデル一覧（serve の model/list）の 1 件。
type MuseModel struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	// Default は本体の既定のモデルか。
	Default bool `json:"default"`
	// Efforts はそのモデルで選べる推論の深さ（--effort）の段階。
	Efforts []string `json:"efforts"`
}

// museCatalog は本体から取得して保存した Muse Code のモデル一覧。
// system/musemodels が起動時と取得のたびに SetMuseCatalog で登録する。
var (
	museCatalogMu sync.RWMutex
	museCatalog   []MuseModel
)

// SetMuseCatalog は Muse Code のモデル一覧を全置換で登録する（nil で消す）。
func SetMuseCatalog(list []MuseModel) {
	copied := make([]MuseModel, 0, len(list))
	for _, m := range list {
		if strings.TrimSpace(m.ID) == "" || m.ID == MuseDefaultModelID {
			continue
		}
		m.Efforts = cloneLevels(m.Efforts)
		copied = append(copied, m)
	}
	museCatalogMu.Lock()
	museCatalog = copied
	museCatalogMu.Unlock()
}

// museCatalogSnapshot は登録済みの一覧を返す（登録時に複製しているので、読むだけなら共有してよい）。
func museCatalogSnapshot() []MuseModel {
	museCatalogMu.RLock()
	defer museCatalogMu.RUnlock()
	return museCatalog
}

func inMuseCatalog(id string) bool {
	for _, m := range museCatalogSnapshot() {
		if m.ID == id {
			return true
		}
	}
	return false
}

// MuseEffortsIn は list の中で id のモデルが選べる推論の深さを返す。
// id が既定の項目か空なら、本体の既定のモデルの段階を返す。見つからなければ nil。
func MuseEffortsIn(list []MuseModel, id string) []string {
	useDefault := id == "" || id == MuseDefaultModelID
	for _, m := range list {
		if (useDefault && m.Default) || (!useDefault && m.ID == id) {
			return cloneLevels(m.Efforts)
		}
	}
	return nil
}

// MuseEffortsFor は登録済みの一覧で id のモデルが選べる推論の深さを返す。
func MuseEffortsFor(id string) []string {
	return MuseEffortsIn(museCatalogSnapshot(), id)
}

// CleanMuseEffort は推論の深さの形（前後の空白・大文字小文字）だけを整える。
// 選べる段階での検証は、送信のときに NormalizeMuseEffort で一か所で行う。
func CleanMuseEffort(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

// NormalizeMuseEffort は推論の深さを、そのモデルで選べる段階（efforts）に収める。
// 段階に無い値・空は空（本体の既定）にする。
func NormalizeMuseEffort(efforts []string, value string) string {
	value = CleanMuseEffort(value)
	for _, v := range efforts {
		if v == value {
			return v
		}
	}
	return ""
}

// museModels は一覧へ組み込む Muse Code のモデル（先頭に「Muse Code の既定」の項目）。
func museModels(list []MuseModel) []Model {
	def := Model{
		ID:          MuseDefaultModelID,
		Name:        museDefaultName,
		Description: museDefaultName,
		Provider:    KindMuse,
		Efforts:     MuseEffortsIn(list, MuseDefaultModelID),
	}
	rest := make([]Model, 0, len(list))
	for _, m := range list {
		label := strings.TrimSpace(m.Label)
		if label == "" {
			label = m.ID
		}
		if m.Default {
			def.Name = museDefaultName + " (" + label + ")"
			def.Description = def.Name
		}
		rest = append(rest, Model{ID: m.ID, Name: label, Description: label, Provider: KindMuse, Efforts: cloneLevels(m.Efforts)})
	}
	return append([]Model{def}, rest...)
}

// builtIns は内蔵の一覧に、本体から取得した Muse Code のモデルを組み込んだもの
// （Claude の後ろ、Antigravity の前）。Provider は ID からの自動判定で埋める。
func builtIns() []Model {
	muse := museModels(museCatalogSnapshot())
	out := make([]Model, 0, len(available)+len(muse))
	inserted := false
	for _, m := range available {
		m.Provider = KindOf(m.ID)
		if !inserted && m.Provider == KindAntigravity {
			out = append(out, muse...)
			inserted = true
		}
		m.ThinkingLevels = cloneLevels(m.ThinkingLevels)
		out = append(out, m)
	}
	if !inserted {
		out = append(out, muse...)
	}
	return out
}

// BuiltIn は内蔵デフォルトのモデル一覧（本体から取得した Muse Code のモデルを含む）の複製を返す。
// 内蔵分を呼び出し側で書き換えさせない。
func BuiltIn() []Model {
	return builtIns()
}

func cloneLevels(levels []string) []string {
	if len(levels) == 0 {
		return nil
	}
	out := make([]string, len(levels))
	copy(out, levels)
	return out
}

// AntigravityThinkingLevelsFor はモデル ID で選べる Thinking レベルを返す。
// 内蔵一覧にあればその定義、ユーザー追加の Antigravity モデルは Low / Medium / High の 3 段、
// "antigravity" 単体（CLI 既定）と Antigravity 以外は nil。
func AntigravityThinkingLevelsFor(id string) []string {
	id = strings.TrimSpace(id)
	if id == "" || id == antigravityPrefix || KindOf(id) != KindAntigravity {
		return nil
	}
	for _, m := range available {
		if m.ID == id {
			return cloneLevels(m.ThinkingLevels)
		}
	}
	return cloneLevels(antigravityThinkingLevelsLowMediumHigh)
}

// NormalizeAntigravityThinking はモデルで選べるレベルに収める。
// 空・未知・そのモデルで選べない値は Low へ落とす（レベル未指定の状態を作らない）。
func NormalizeAntigravityThinking(modelID, value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	for _, level := range AntigravityThinkingLevelsFor(modelID) {
		if level == value {
			return level
		}
	}
	return AntigravityThinkingLow
}

// AntigravityCLIArgs は Antigravity CLI へ渡すモデル指定の引数を返す。
//
//   - effortFlag=true（-p で --effort が効くバージョン）: --model <スラッグ> --effort <レベル>
//   - effortFlag=false（それより古いバージョン）: --model "<名前> (<レベル>)"
//   - 空・"antigravity" 単体は nil（CLI 既定に委ねる）
//
// 名前の形（"Gemini 4 Argon"）とスラッグの形（"gemini-4-argon"）のどちらで登録された ID も、
// 送る形へ直す。直しても一致しない名前は、利用者が疎通確認で気づいて登録し直す前提。
func AntigravityCLIArgs(modelID, thinking string, effortFlag bool) []string {
	base, level, ok := splitAntigravityModel(modelID, thinking)
	if !ok {
		return nil
	}
	if effortFlag {
		return []string{"--model", antigravitySlug(base), "--effort", level}
	}
	return []string{"--model", antigravityDisplayName(base) + " " + antigravityThinkingSuffix[level]}
}

// splitAntigravityModel は Antigravity のモデル ID をベース名と Thinking レベルに分ける。
//
//   - 空・"antigravity" 単体は ok=false
//   - "antigravity:" プレフィックスは剥がす
//   - 末尾にレベル表記（名前の形 "(High)"、スラッグの形 "-high"）があれば、選んだレベルより優先する
//     （レベル込みで保存された旧形式 ID の互換）
//   - 無ければ選んだレベルをそのモデルで選べる範囲に収める
func splitAntigravityModel(modelID, thinking string) (base, level string, ok bool) {
	modelID = strings.TrimSpace(modelID)
	if modelID == "" || modelID == antigravityPrefix {
		return "", "", false
	}
	name := strings.TrimSpace(strings.TrimPrefix(modelID, antigravityPrefix+":"))
	if name == "" {
		return "", "", false
	}
	for lv, suffix := range antigravityThinkingSuffix {
		if b := strings.TrimSpace(strings.TrimSuffix(name, suffix)); b != name && b != "" {
			return b, lv, true
		}
	}
	// スラッグの形は空白を含まない。名前の形の語末を誤ってレベルと見なさないよう限定する。
	if !strings.Contains(name, " ") {
		for lv, suffix := range antigravityThinkingSlugSuffix {
			if b := strings.TrimSuffix(name, suffix); b != name && b != "" {
				return b, lv, true
			}
		}
	}
	return name, NormalizeAntigravityThinking(modelID, thinking), true
}

// antigravitySlug はベース名をスラッグの形へ直す（"Gemini 4 Argon" → "gemini-4-argon"）。
func antigravitySlug(base string) string {
	return strings.ReplaceAll(strings.ToLower(base), " ", "-")
}

// antigravityDisplayName はベース名を名前の形へ直す（"gemini-4-argon" → "Gemini 4 Argon"）。
// 空白を含む（既に名前の形）ならそのまま返す。
func antigravityDisplayName(base string) string {
	if strings.Contains(base, " ") {
		return base
	}
	words := strings.Split(base, "-")
	for i, w := range words {
		r, size := utf8.DecodeRuneInString(w)
		if size == 0 {
			continue
		}
		words[i] = string(unicode.ToUpper(r)) + w[size:]
	}
	return strings.Join(words, " ")
}

// UserModel はユーザー追加モデル定義（user-models.json の added 行）。
//
// GeminiBase / ThinkingLevel は Gemini 系 Thinking エイリアス用の任意ペア。
// 指定時は ID がエイリアス名となり、providers/gemini が
// .gemini/settings.json の customAliases へ焼き込む（09番 5章）。
// Provider は経路種別の明示指定（"gemini" / "claude" / "antigravity"）。
// 空なら ID プレフィックスからの自動判定（KindOf の既定規則）に従う。
type UserModel struct {
	ID            string `json:"id"`
	Name          string `json:"name,omitempty"`
	Description   string `json:"description,omitempty"`
	Provider      string `json:"provider,omitempty"`
	GeminiBase    string `json:"geminiBase,omitempty"`
	ThinkingLevel string `json:"thinkingLevel,omitempty"`
	// ConnectionID / RemoteModelID は openai_compat 専用。
	// ID はサーバー側で "openai_compat:<ConnectionID>/<RemoteModelID>" へ正規化される。
	ConnectionID  string `json:"connectionId,omitempty"`
	RemoteModelID string `json:"remoteModelId,omitempty"`
}

// Kind は経路種別を返す。明示指定があればそれを優先し、なければ ID から自動判定する。
func (u UserModel) Kind() Kind {
	if kind, ok := ParseKind(u.Provider); ok {
		return kind
	}
	return defaultKindOf(u.ID)
}

// Model は UserModel を利用者提示用の Model へ変換する。
// Name / Description が空なら ID を表示に流用する。
func (u UserModel) Model() Model {
	name := u.Name
	if name == "" {
		name = u.RemoteModelID
		if name == "" {
			name = u.ID
		}
	}
	description := u.Description
	if description == "" {
		description = u.RemoteModelID
		if description == "" {
			description = u.ID
		}
	}
	out := Model{
		ID:            u.ID,
		Name:          name,
		Description:   description,
		Provider:      u.Kind(),
		ConnectionID:  u.ConnectionID,
		RemoteModelID: u.RemoteModelID,
	}
	if out.Provider == KindAntigravity {
		out.ThinkingLevels = AntigravityThinkingLevelsFor(u.ID)
	}
	return out
}

// Merge は「内蔵デフォルト − hidden ＋ added」のマージ結果（モデル一覧の正本）を返す。
//
//   - hidden に含まれる内蔵 ID を除外する。ID 空の既定エントリは除外対象外。
//   - added を内蔵の後ろへ連結する。内蔵と同一 ID の added 行は保存時検証で
//     拒否される前提だが、ファイル直編集への防御として内蔵優先で除外する。
func Merge(added []UserModel, hidden []string) []Model {
	hiddenSet := make(map[string]bool, len(hidden))
	for _, id := range hidden {
		if id != "" {
			hiddenSet[id] = true
		}
	}
	builtins := builtIns()
	builtinIDs := make(map[string]bool, len(builtins))
	out := make([]Model, 0, len(builtins)+len(added))
	for _, m := range builtins {
		builtinIDs[m.ID] = true
		if hiddenSet[m.ID] {
			continue
		}
		out = append(out, m)
	}
	for _, u := range added {
		if u.ID == "" || builtinIDs[u.ID] {
			continue
		}
		out = append(out, u.Model())
	}
	return out
}

// BuiltInIDs は内蔵デフォルトの ID 集合を返す。追加・非表示の検証に使う。
func BuiltInIDs() map[string]bool {
	builtins := builtIns()
	out := make(map[string]bool, len(builtins))
	for _, m := range builtins {
		out[m.ID] = true
	}
	return out
}

// userKinds はユーザー追加モデルの明示 provider 指定（ID → Kind）。
// usermodels service が保存・起動時に SetUserKinds で同期する。
// KindOf の呼び出しは全域（チャット投入・実行・疎通確認等）に及ぶため、
// ここで一元的に反映することで経路判定の分岐を散らさない。
var (
	userKindsMu sync.RWMutex
	userKinds   map[string]Kind
)

// SetUserKinds はユーザー追加モデルの明示 provider 指定を全置換で登録する。
func SetUserKinds(kinds map[string]Kind) {
	copied := make(map[string]Kind, len(kinds))
	for id, kind := range kinds {
		if id == "" {
			continue
		}
		if _, ok := ParseKind(string(kind)); !ok {
			continue
		}
		copied[id] = kind
	}
	userKindsMu.Lock()
	userKinds = copied
	userKindsMu.Unlock()
}

// KindOf はモデル ID から種別を判定する。
//
// ユーザー追加モデルに明示 provider 指定があればそれを優先し、
// なければ既定規則（現行 Node 版の分岐に合わせる）で判定する:
//   - "antigravity" または "antigravity:..." → KindAntigravity
//   - "claude-..." → KindClaude
//   - "muse"（Muse Code の既定）・"muse-..."・本体のモデル一覧にある ID → KindMuse
//   - それ以外（"", "gemini-...", "flash-thinking-..." 等）→ KindGemini
func KindOf(id string) Kind {
	userKindsMu.RLock()
	kind, ok := userKinds[id]
	userKindsMu.RUnlock()
	if ok {
		return kind
	}
	if inMuseCatalog(id) {
		return KindMuse
	}
	return defaultKindOf(id)
}

// defaultKindOf は ID プレフィックスによる既定の種別判定。
// openai_compat の判定は Gemini フォールバックより前に置く。
func defaultKindOf(id string) Kind {
	switch {
	case id == antigravityPrefix || hasPrefix(id, antigravityPrefix+":"):
		return KindAntigravity
	case hasPrefix(id, "claude-"):
		return KindClaude
	case id == MuseDefaultModelID || hasPrefix(id, musePrefix):
		return KindMuse
	case hasPrefix(id, openAICompatIDPrefix):
		return KindOpenAICompat
	default:
		return KindGemini
	}
}

// openAICompatIDPrefix は openai_compat モデル ID の接頭辞。
// ID 形式: "openai_compat:<connectionId>/<remoteModelId>"。
const openAICompatIDPrefix = "openai_compat:"

// ParseOpenAICompatID は openai_compat モデル ID を分解する単一パーサ。
//
// remoteModelID 自体が "/" を含む（OpenRouter の provider/model 形式）ため、
// 区切りは最初の "/" 1 個だけで行う。形式不正は ok=false。
// モデル ID のパースはこの関数以外に置かないこと（フロントの startsWith 判定も
// サーバー正本の provider フィールドへ寄せる）。
func ParseOpenAICompatID(id string) (connectionID, remoteModelID string, ok bool) {
	if !hasPrefix(id, openAICompatIDPrefix) {
		return "", "", false
	}
	rest := id[len(openAICompatIDPrefix):]
	slash := indexByte(rest, '/')
	if slash <= 0 || slash == len(rest)-1 {
		return "", "", false
	}
	return rest[:slash], rest[slash+1:], true
}

// BuildOpenAICompatID は ConnectionID・RemoteModelID から正規化済みモデル ID を作る
// （ParseOpenAICompatID の逆操作。ID 生成もここへ集約する）。
func BuildOpenAICompatID(connectionID, remoteModelID string) string {
	return openAICompatIDPrefix + connectionID + "/" + remoteModelID
}

// indexByte は strings.IndexByte の薄いラッパ（hasPrefix と同じく判定をこの
// パッケージ内に閉じる意図の明示）。
func indexByte(s string, c byte) int {
	for i := 0; i < len(s); i++ {
		if s[i] == c {
			return i
		}
	}
	return -1
}

// hasPrefix は strings.HasPrefix の薄いラッパ。
// 種別判定をこのパッケージ内に閉じる意図を明示するために用意する。
func hasPrefix(s, prefix string) bool {
	return len(s) >= len(prefix) && s[:len(prefix)] == prefix
}
