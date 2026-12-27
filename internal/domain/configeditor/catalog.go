// Package configeditor は設定編集 UI 用のカテゴリ別ファイル CRUD・テンプレート・
// デフォルトテンプレート・初期本文解決のユースケースを担う。
//
// カテゴリ定義（catalog）はここに置く（交換日記 32）。カテゴリは保存先だけでなく
// API レスポンスの id/label/isCharacter、テンプレート保存先、初期本文解決にも関わるため、
// 低レベル storage ではなく domain に正本を置き、storage は「解決済みカテゴリ」を受け取る。
package configeditor

import (
	"alslime/internal/config"
	"alslime/internal/domain/apiproviders"
)

// Category はカテゴリ定義。
//
// Label と TemplateDirName を分離するのが重要（交換日記 32）。
//   - Label: API レスポンスの表示名。将来 i18n 対象（英語等に変わり得る）。
//   - TemplateDirName: テンプレート保存先のディレクトリ名（物理パス。英語 snake_case）。
type Category struct {
	ID              string
	Label           string // 現行 API 互換の表示名。将来 i18n 対象。
	Dir             string // 設定ファイル保存先（WORKSPACE_ROOT 相対）。
	TemplateDirName string // テンプレート保存先のディレクトリ名（物理パス）。
	IsCharacter     bool   // true: <Dir>/<dirName>/settings/<fileName>.md 形式。
}

// categories はカテゴリ定義の正本（順序維持）。
// 物理パスはワークスペース英語化（設定設定大設定/ワークスペース英語化_設計.md）に従う。
var categories = []Category{
	{ID: "character", Label: "キャラクター", Dir: "roleplay/characters", TemplateDirName: "characters", IsCharacter: true},
	{ID: "situation", Label: "シチュエーション", Dir: "roleplay/global/situations", TemplateDirName: "situations"},
	{ID: "personality", Label: "個別性格設定", Dir: "roleplay/global/personalities", TemplateDirName: "personalities"},
	{ID: "outfit", Label: "個別服装・髪型", Dir: "roleplay/global/outfits_hair", TemplateDirName: "outfits_hair"},
	{ID: "background", Label: "個別背景", Dir: "roleplay/global/backgrounds", TemplateDirName: "backgrounds"},
	{ID: "worldview", Label: "世界観", Dir: "roleplay/global/worldviews", TemplateDirName: "worldviews"},
	{ID: "stage", Label: "舞台", Dir: "roleplay/global/stages", TemplateDirName: "stages"},
	{ID: "user", Label: "ユーザーの設定", Dir: "roleplay/users", TemplateDirName: "users"},
	{ID: "occupation", Label: "職業設定", Dir: "roleplay/global/backgrounds/occupations", TemplateDirName: "occupations"},
	// ID "writingStyle" は settingspack の既存種別 ID・エクスポート済みパックとの互換のため変更しない。
	{ID: "writingStyle", Label: "文体設定", Dir: config.WritingStylesDir, TemplateDirName: "writing_styles"},
}

// Categories は全カテゴリ定義を順序どおり返す（一覧 API 用）。
func Categories() []Category {
	out := make([]Category, len(categories))
	copy(out, categories)
	return out
}

// FindCategory は id に一致するカテゴリを返す。未知は ok=false。
func FindCategory(id string) (Category, bool) {
	for _, c := range categories {
		if c.ID == id {
			return c, true
		}
	}
	return Category{}, false
}

// ProviderInstruction は AIプロバイダ指示ファイルの定義
// （設定インポートエクスポート_設計.md §8 の固定ファイル種別）。
//
// 各 CLI が WORKSPACE_ROOT（CLI の作業ディレクトリ）から自動で読むファイルで、
// 設定ファイルエディタからは「書き換えのみ」可能。新規作成・削除・リネームは
// API 層で受け付けない（ルート自体を登録しない）。
type ProviderInstruction struct {
	ID    string // "antigravity" | "claude" | "gemini"
	Label string // 表示名（カテゴリ Label と同じく現状は日本語 literal）
	File  string // WORKSPACE_ROOT 相対の固定ファイル名
	// NoDefault は同梱デフォルトを持たない（デフォルトへ戻せない）ことを表す。
	NoDefault bool
}

// providerInstructions は AIプロバイダ指示ファイル定義の正本（順序維持）。
//
// openai_compat の API 共通基本指示・固定3プリセット基本指示（ja/en）も
// 固定 ProviderInstruction として書き換え可能にする。接続別追加指示は動的なため
// ここには置かず、api/apiproviders の専用 API を使う。
var providerInstructions = []ProviderInstruction{
	{ID: "antigravity", Label: "Antigravity 指示ファイル", File: config.ProviderInstructionAntigravityFile},
	{ID: "claude", Label: "Claude 指示ファイル", File: config.ProviderInstructionClaudeFile},
	{ID: "gemini", Label: "Gemini 指示ファイル", File: config.ProviderInstructionGeminiFile},
	// Muse Code は作業フォルダーの指示ファイルを読まないため、内蔵の基本指示を置き換える
	// システムプロンプトが唯一の指示の入口。会話用・タグ判定用・容姿プロンプト用を編集対象にする
	//（設定自動生成用は Claude と同じく対象外）。
	{ID: "muse-ja", Label: "Muse Code システムプロンプト（日本語）", File: config.ProviderSystemPromptMuseJAFile},
	{ID: "muse-en", Label: "Muse Code システムプロンプト（英語）", File: config.ProviderSystemPromptMuseENFile},
	// メモリは Muse Code 自身も会話中に書き足すため、会話の返事を待つ間の保存はどちらかの書き込みを消し得る。
	{ID: "muse-memory", Label: "Muse Code メモリ（MEMORY.md）", File: config.MuseMemoryFile, NoDefault: true},
	{ID: "muse-tagjudge-ja", Label: "Muse Code タグ判定用システムプロンプト（ja）", File: config.ProviderSystemPromptMuseTagJudgeJAFile},
	{ID: "muse-tagjudge-en", Label: "Muse Code タグ判定用システムプロンプト（en）", File: config.ProviderSystemPromptMuseTagJudgeENFile},
	{ID: "muse-appearance-ja", Label: "Muse Code 容姿プロンプト用システムプロンプト（ja）", File: config.ProviderSystemPromptMuseAppearanceJAFile},
	{ID: "muse-appearance-en", Label: "Muse Code 容姿プロンプト用システムプロンプト（en）", File: config.ProviderSystemPromptMuseAppearanceENFile},
	{ID: "openai-compat-ja", Label: "API共通基本指示（日本語）", File: config.OpenAICompatSystemPromptFile("ja")},
	{ID: "openai-compat-en", Label: "API共通基本指示（英語）", File: config.OpenAICompatSystemPromptFile("en")},
	{ID: "openai-compat-openrouter-ja", Label: "OpenRouter基本指示（日本語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetOpenRouter, "ja")},
	{ID: "openai-compat-openrouter-en", Label: "OpenRouter基本指示（英語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetOpenRouter, "en")},
	{ID: "openai-compat-deepseek-ja", Label: "DeepSeek基本指示（日本語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetDeepSeek, "ja")},
	{ID: "openai-compat-deepseek-en", Label: "DeepSeek基本指示（英語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetDeepSeek, "en")},
	{ID: "openai-compat-opencode-go-ja", Label: "OpenCode Go基本指示（日本語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetOpenCodeGo, "ja")},
	{ID: "openai-compat-opencode-go-en", Label: "OpenCode Go基本指示（英語）", File: config.OpenAICompatPresetPromptFile(apiproviders.PresetOpenCodeGo, "en")},
}

// ProviderInstructions は全定義を順序どおり返す（一覧 API 用）。
func ProviderInstructions() []ProviderInstruction {
	out := make([]ProviderInstruction, len(providerInstructions))
	copy(out, providerInstructions)
	return out
}

// FindProviderInstruction は id に一致する定義を返す。未知は ok=false。
func FindProviderInstruction(id string) (ProviderInstruction, bool) {
	for _, p := range providerInstructions {
		if p.ID == id {
			return p, true
		}
	}
	return ProviderInstruction{}, false
}

// ComfyDirective はタグ判定指示ファイルの定義（設計 §9。§8 の固定ファイル機構を流用）。
//
// 画像生成統合設定からの編集導線用。D 分類（supporter tier ゲート対象）のため、
// API 層は FeatureComfyUI の gate を通す。provider 指示と違いパック対象でもある
// （settingspack の comfyDirectives 種別と同じ実体を指す）。
type ComfyDirective struct {
	ID    string // "danbooru" | "natural" | "danbooru_third" | "natural_third" | "natural_short" | "natural_third_short"（API 用は "api_" 接頭辞）
	Label string
	File  string // WORKSPACE_ROOT 相対の固定ファイル
	// Backend は指示ファイルが対象とする画像生成バックエンド（ComfyDirectiveBackend*）。
	Backend string
}

// 指示ファイルが対象とする画像生成バックエンド。
const (
	ComfyDirectiveBackendComfyUI = "comfyui"
	ComfyDirectiveBackendAPI     = "api"
)

// comfyDirectives はタグ判定指示ファイル定義の正本（順序維持。一覧 API と
// UI のプルダウンはこの順で表示される）。並びは自然文 → Danbooru、
// それぞれ一人称 → 三人称の順で、自然文は各視点の直後に短縮版を置く。
// ComfyUI 用の後に API サービス用（NovelAI）の同じ 6 形式を、モデルの世代（v5・v4.5）ごとに置く。
// ID は互換のため変更しない。
var comfyDirectives = []ComfyDirective{
	{ID: "natural", Label: "タグ判定指示（自然文形式・一人称視点）", File: config.ComfyUIDirectiveNaturalFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "natural_short", Label: "タグ判定指示（自然文形式・一人称視点・短縮版）", File: config.ComfyUIDirectiveNaturalShortFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "natural_third", Label: "タグ判定指示（自然文形式・三人称視点）", File: config.ComfyUIDirectiveNaturalThirdFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "natural_third_short", Label: "タグ判定指示（自然文形式・三人称視点・短縮版）", File: config.ComfyUIDirectiveNaturalThirdShortFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "danbooru", Label: "タグ判定指示（Danbooru形式・一人称視点）", File: config.ComfyUIDirectiveDanbooruFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "danbooru_third", Label: "タグ判定指示（Danbooru形式・三人称視点）", File: config.ComfyUIDirectiveDanbooruThirdFile, Backend: ComfyDirectiveBackendComfyUI},
	{ID: "api_v5_natural", Label: "タグ判定指示（APIサービス v5用・自然文形式・一人称視点）", File: config.ComfyUIDirectiveAPIV5NaturalFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v5_natural_short", Label: "タグ判定指示（APIサービス v5用・自然文形式・一人称視点・短縮版）", File: config.ComfyUIDirectiveAPIV5NaturalShortFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v5_natural_third", Label: "タグ判定指示（APIサービス v5用・自然文形式・三人称視点）", File: config.ComfyUIDirectiveAPIV5NaturalThirdFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v5_natural_third_short", Label: "タグ判定指示（APIサービス v5用・自然文形式・三人称視点・短縮版）", File: config.ComfyUIDirectiveAPIV5NaturalThirdShortFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v5_danbooru", Label: "タグ判定指示（APIサービス v5用・Danbooru形式・一人称視点）", File: config.ComfyUIDirectiveAPIV5DanbooruFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v5_danbooru_third", Label: "タグ判定指示（APIサービス v5用・Danbooru形式・三人称視点）", File: config.ComfyUIDirectiveAPIV5DanbooruThirdFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_natural", Label: "タグ判定指示（APIサービス v4.5用・自然文形式・一人称視点）", File: config.ComfyUIDirectiveAPIV45NaturalFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_natural_short", Label: "タグ判定指示（APIサービス v4.5用・自然文形式・一人称視点・短縮版）", File: config.ComfyUIDirectiveAPIV45NaturalShortFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_natural_third", Label: "タグ判定指示（APIサービス v4.5用・自然文形式・三人称視点）", File: config.ComfyUIDirectiveAPIV45NaturalThirdFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_natural_third_short", Label: "タグ判定指示（APIサービス v4.5用・自然文形式・三人称視点・短縮版）", File: config.ComfyUIDirectiveAPIV45NaturalThirdShortFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_danbooru", Label: "タグ判定指示（APIサービス v4.5用・Danbooru形式・一人称視点）", File: config.ComfyUIDirectiveAPIV45DanbooruFile, Backend: ComfyDirectiveBackendAPI},
	{ID: "api_v4_5_danbooru_third", Label: "タグ判定指示（APIサービス v4.5用・Danbooru形式・三人称視点）", File: config.ComfyUIDirectiveAPIV45DanbooruThirdFile, Backend: ComfyDirectiveBackendAPI},
}

// ComfyDirectives は全定義を順序どおり返す（一覧 API 用）。
func ComfyDirectives() []ComfyDirective {
	out := make([]ComfyDirective, len(comfyDirectives))
	copy(out, comfyDirectives)
	return out
}

// ComfyDirectivesFor は backend に一致する定義だけを順序どおり返す。空は全部。
func ComfyDirectivesFor(backend string) []ComfyDirective {
	if backend == "" {
		return ComfyDirectives()
	}
	out := make([]ComfyDirective, 0, len(comfyDirectives))
	for _, d := range comfyDirectives {
		if d.Backend == backend {
			out = append(out, d)
		}
	}
	return out
}

// FindComfyDirective は id に一致する定義を返す。未知は ok=false。
func FindComfyDirective(id string) (ComfyDirective, bool) {
	for _, d := range comfyDirectives {
		if d.ID == id {
			return d, true
		}
	}
	return ComfyDirective{}, false
}

// ConfigGenInstruction は設定自動生成（config-generate）の指示ファイル定義
// （固定ファイル機構の流用。設定ファイルエディタから書き換えのみ可能）。
//
// core 側の Runner はワークスペース上のこのファイルを読み、無ければ同梱
// デフォルト（firstrun の defaults）へ戻る。ロケール別に別ファイル・別 ID とし、
// 実行時は UI 言語に一致するファイルが使われる。
type ConfigGenInstruction struct {
	ID     string // "<Target>-<Method>-<Locale>"（例 "character-two_step_1-ja"）
	Label  string // 表示名（フロントの i18n が無い場合の予備。日本語 literal）
	Kind   string // ConfigGenKindInstruction | ConfigGenKindTemplate
	Target string // 対象種別 ID（カテゴリ ID と同じ）
	Method string // 方式 ID（ConfigGenMethod* 定数）
	Locale string // "ja" | "en"
	File   string // WORKSPACE_ROOT 相対の固定ファイル名
}

// 設定自動生成の指示ファイルの種類。
//   - instruction: 作成指示（手順・出力先の指定を含む。編集非推奨として UI が警告する）
//   - template:    作成指示へ差し込まれるテンプレート（調査項目・設定ファイル形式。利用者が編集する主対象）
const (
	ConfigGenKindInstruction = "instruction"
	ConfigGenKindTemplate    = "template"
)

// 設定自動生成の方式 ID（指示ファイル名・ID の構成要素。互換のため変更しない）。
const (
	ConfigGenMethodTwoStep1        = "two_step_1"       // じっくり作成 1段階目（調査）
	ConfigGenMethodTwoStep2        = "two_step_2"       // じっくり作成 2段階目（設定作成）
	ConfigGenMethodOneShot         = "one_shot"         // 一括作成
	ConfigGenMethodDialog          = "dialog"           // 対話作成（1ターン分の指示）
	ConfigGenMethodFromSession     = "from_session"     // セッションからの一時キャラクター取り込み
	ConfigGenMethodSearchTemplate  = "search_template"  // 調査項目テンプレート（{{SEARCH_TEMPLATE_CONTENT}} へ差し込み）
	ConfigGenMethodSettingTemplate = "setting_template" // 設定ファイルテンプレート（{{SETTING_TEMPLATE_CONTENT}} へ差し込み）
)

// ConfigGenInstructionLocales は指示ファイルを持つロケール（先頭がフォールバック）。
var ConfigGenInstructionLocales = []string{"ja", "en"}

// ConfigGenInstructionID は ID の組み立て規則（フロントも同じ規則で組む）。
func ConfigGenInstructionID(target, method, locale string) string {
	return target + "-" + method + "-" + locale
}

// configGenInstructions は指示ファイル定義の正本（順序維持。一覧 API と UI の
// プルダウンはこの順で表示される）。並びは方式順 → ロケール順。
var configGenInstructions = buildConfigGenInstructions()

func buildConfigGenInstructions() []ConfigGenInstruction {
	// 並びは UI のプルダウン順。利用者が編集する主対象（テンプレート）を先に置く。
	type methodDef struct {
		id, kind, label string
		characterOnly   bool
	}
	methods := []methodDef{
		{ConfigGenMethodSearchTemplate, ConfigGenKindTemplate, "入力項目テンプレート", false},
		{ConfigGenMethodSettingTemplate, ConfigGenKindTemplate, "設定ファイルテンプレート", false},
		{ConfigGenMethodTwoStep1, ConfigGenKindInstruction, "作成指示：じっくり作成 1段階目・調査", true},
		{ConfigGenMethodTwoStep2, ConfigGenKindInstruction, "作成指示：じっくり作成 2段階目・設定作成", true},
		{ConfigGenMethodOneShot, ConfigGenKindInstruction, "作成指示：一括作成", false},
		{ConfigGenMethodDialog, ConfigGenKindInstruction, "作成指示：対話作成", false},
		{ConfigGenMethodFromSession, ConfigGenKindInstruction, "作成指示：セッションから取り込み", true},
	}
	out := make([]ConfigGenInstruction, 0, len(categories)*len(methods)*len(ConfigGenInstructionLocales))
	for _, c := range categories {
		for _, m := range methods {
			if m.characterOnly && !c.IsCharacter {
				continue // 二段階（調査→作成）はキャラクターのみ
			}
			for _, locale := range ConfigGenInstructionLocales {
				out = append(out, ConfigGenInstruction{
					ID:     ConfigGenInstructionID(c.ID, m.id, locale),
					Label:  m.label,
					Kind:   m.kind,
					Target: c.ID,
					Method: m.id,
					Locale: locale,
					File:   config.ConfigGenInstructionFile(c.ID, m.id, locale),
				})
			}
		}
	}
	return out
}

// ConfigGenInstructions は全定義を順序どおり返す（一覧 API 用）。
func ConfigGenInstructions() []ConfigGenInstruction {
	out := make([]ConfigGenInstruction, len(configGenInstructions))
	copy(out, configGenInstructions)
	return out
}

// FindConfigGenInstruction は id に一致する定義を返す。未知は ok=false。
func FindConfigGenInstruction(id string) (ConfigGenInstruction, bool) {
	for _, d := range configGenInstructions {
		if d.ID == id {
			return d, true
		}
	}
	return ConfigGenInstruction{}, false
}

// FindConfigGenInstructionBy は対象・方式・ロケールから定義を返す（core Runner 用）。
// 未対応ロケールは先頭ロケールへ戻す。
func FindConfigGenInstructionBy(target, method, locale string) (ConfigGenInstruction, bool) {
	if d, ok := FindConfigGenInstruction(ConfigGenInstructionID(target, method, locale)); ok {
		return d, true
	}
	return FindConfigGenInstruction(ConfigGenInstructionID(target, method, ConfigGenInstructionLocales[0]))
}
