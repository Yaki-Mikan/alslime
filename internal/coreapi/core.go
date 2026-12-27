package coreapi

import (
	"context"
	"net/http"
	"time"

	"alslime/internal/domain/appearancejobs"
	"alslime/internal/domain/models"
	"alslime/internal/domain/sessions"
	"alslime/internal/jobs"
	"alslime/internal/storage/paths"
)

// NativeSweeper は各 CLI ネイティブ履歴の掃除境界。
//
// 配置規則（CLI 解析結果）は core 側（housekeepingnative）に閉じる。
// 公開側は housekeeping（定期掃除）と sessionapi（削除連動掃除）から使う。
type NativeSweeper interface {
	// SweepNative は正本から到達できず古いネイティブ履歴を削除する（定期掃除用）。
	SweepNative(cutoff time.Time) (removedFiles int, removedDirs int)
	// SweepSessionNatives は削除された 1 セッションのネイティブを即時掃除する。
	SweepSessionNatives(geminiID, claudeID, antigravityID, museID string)
}

// SidecarRemover はセッション削除時の sidecar 連動削除境界（sessionapi と同形）。
type SidecarRemover interface {
	Remove(sessionID string) error
}

// CoreDeps は core ファクトリへ渡す公開側依存の束（12番 3.2）。
//
// 公開側 service は具象型ではなく、必要メソッドだけの小さい境界
// （SchemaProvider 等）で渡す。関数値の注入点は将来のサイドカー/DLL 分離時に
// 呼び出し口を差し替えられる形を保つ。
type CoreDeps struct {
	// Cwd は WORKSPACE_ROOT（providers の作業ディレクトリ・ネイティブ履歴解決に使う）。
	Cwd string
	// Resolver は WORKSPACE_ROOT 配下の安全なパス解決。
	Resolver *paths.Resolver
	// Sessions は統一セッション正本の読み書き。
	Sessions *sessions.Service
	// Schemas / Replacements / Files / Calendar はプロンプト組み立ての読み取り境界。
	Schemas      SchemaProvider
	Replacements ReplacementProvider
	Files        ContentReader
	Calendar     HolidayLookup
	// PromptLocale は送信のたびに現在の uiLanguage でカタログを解決するクロージャ。
	PromptLocale func() PromptLocale
	// DefaultModel はプロバイダ種別ごとのデフォルトモデルID解決（未設定は空）。
	DefaultModel func(modelType sessions.ModelType) string
	// ResolveAPIRequestTarget は openai_compat モデルIDから送信先を解決する
	//（UserModel 正本を参照。chatflow が Request 構築直前に呼ぶ）。
	// 不存在・接続先無効は *ProviderFailure を返す。
	ResolveAPIRequestTarget func(modelID string) (APIRequestTarget, error)
	// ResolveAPIConnection は接続先ID から接続情報（キー含む）を解決する。
	// openaicompat エンジンが実行直前にのみ呼ぶ（秘密値を Request・ジョブへ
	// 載せない構造的排除。失敗は *ProviderFailure）。
	ResolveAPIConnection func(connectionID string) (APIConnectionInfo, error)
	// ResolveGeminiExe / ResolveClaudeExe / ResolveAntigravityExe は各 CLI の
	// 実行パス解決（設定優先→フォールバック探索。都度読み）。
	ResolveGeminiExe      func() (string, error)
	ResolveClaudeExe      func() (string, error)
	ResolveAntigravityExe func() (string, error)
	// AntigravityReadMethod は Antigravity へ設定を渡すときの読み込みツールの方式を返す
	//（nil 可 = 既定）。実装は公開側（グローバル設定）。
	AntigravityReadMethod func() string
	// ResolveMuseExe は Muse Code 本体の実行パス解決（設定のフォルダー優先→既定フォルダー）。
	ResolveMuseExe func() (string, error)
	// RecordMuseUsage は Muse Code の送信結果に含まれる利用状況の保存口（nil 可 = 保存しない）。
	// 実装は公開側（system/museusage）。
	RecordMuseUsage func(MuseUsage)
	// MuseContributorMode は Muse Code を起動するたびに Contributor Mode を ON にするかを返す
	//（nil 可 = OFF）。実装は公開側（グローバル設定）。
	MuseContributorMode func() bool
	// MuseResponseViaFile は Muse Code の応答をファイル出力で受け取るかを返す
	//（nil 可 = 標準出力）。実装は公開側（グローバル設定）。
	MuseResponseViaFile func() bool
	// MuseModelEfforts は Muse Code のモデルで選べる推論の深さの段階を返す
	//（nil 可 = --effort を付けない）。実装は公開側（本体から取得したモデル一覧）。
	MuseModelEfforts func(model string) []string
	// ExtraAliases はユーザー定義 Gemini Thinking エイリアス（nil 可）。
	ExtraAliases func() map[string]ThinkingAlias
	// NewID はセッション/ジョブ ID の払い出し。
	NewID func() string
	// CLITimeout は外部 CLI 実行の上限時間。
	CLITimeout time.Duration
	// EntitlementToken は保存済み entitlement トークンの読み出し
	//（未保存は空文字。nil の場合はトークン無し扱い）。保存・取得の管理は
	// 公開側（storage/entitlement）、署名検証・tier 判定は core 側（featuresimpl）。
	EntitlementToken func() string
	// EntitlementClock は時刻巻き戻し検出用の記録（nil の場合は検出を行わない）。
	EntitlementClock EntitlementClock
	// ChatHook はチャット送受信の汎用加工フック（nil 可 = フックなし）。
	// 実装は公開側（internal/module の行動選択肢サイドカークライアント等）。
	ChatHook ChatHook
	// TTSSidecarInstalled は TTS サイドカーモジュール exe が配置済みかを返す
	//（nil は未配置扱い。Irodori-TTS 用文体指示の焼き込み可否の供給判定に使う。
	// 配置検出は公開側 internal/module の管轄のためクロージャで受ける）。
	TTSSidecarInstalled func() bool
	// ImageAPITokenStore は画像生成 API サービス（NovelAI 等）のトークン保存
	//（秘密ストア配下）。nil の場合は未設定扱いで API サービスの生成は失敗する。
	ImageAPITokenStore ImageAPITokenStore
}

// ImageAPITokenStore は画像生成 API サービスのトークンをサービス ID で読み書きする境界。
// 値をログ・応答へ出さないこと。
type ImageAPITokenStore interface {
	Get(service string) (token string, ok bool, err error)
	Set(service, token string) error
	Delete(service string) error
}

// ComfyProvider は ComfyUI 連携の in-process 供給境界（12番 Phase C）。
//
// サイドカーモジュール未配置時のフォールバック経路。実装（comfyui ドメイン・
// tagjudge・API ハンドラ群）は core に閉じ、公開側の routes.go はこの境界だけを見る。
type ComfyProvider interface {
	// RegisterRoutes は in-process モードの ComfyUI 全ルートを登録する
	// （generate-from-chat 含む。gate 適用込み）。
	RegisterRoutes(mux *http.ServeMux, queue *jobs.Queue, gate FeatureGate)
	// ImageRunner は in-process モードの ImageGen ジョブ実行本体。
	ImageRunner() jobs.Runner
	// ImageAnalyzeRunner は分析ジョブ（タグ判定→タグ解決）の実行本体。完了時に生成ジョブを
	// 後続として返す。ImageRenderRunner は生成ジョブ（ComfyUI 投入→保存→添付）の実行本体。
	ImageAnalyzeRunner() jobs.Runner
	ImageRenderRunner() jobs.Runner
	// AppearancePromptRunner は in-process モードのキャラクター容姿プロンプト作成
	// （appearance-prompt）ジョブの実行本体。files はキャラクター設定ファイル本文の読み取り口。
	AppearancePromptRunner(files appearancejobs.SettingReader) jobs.Runner
	// TagJudgeKind はタグ判定に使う provider 種別（ジョブの同時実行制御用。
	// generate-from-chat がジョブ投入時に参照する）。
	TagJudgeKind() models.Kind
	// InProcess は本ビルドが in-process の画像生成実装を持つかを返す。
	// false のビルドでは ComfyUI 供給はサイドカーのみで、モジュール未配置で
	// 起動した場合も初回導入時にサイドカーを結線して有効化する。
	InProcess() bool
}

// TTSProvider は音声読み上げ（Irodori-TTS連携）の in-process 供給境界。
//
// サイドカーモジュール未配置時のフォールバック経路（ComfyProvider と同型）。
// 実装（tts ドメイン）は core に閉じ、公開側の routes.go はこの境界だけを見る。
type TTSProvider interface {
	// RegisterRoutes は in-process モードの TTS 全ルートを登録する（gate 適用込み）。
	RegisterRoutes(mux *http.ServeMux, gate FeatureGate)
	// InProcess は本ビルドが in-process の TTS 実装を持つかを返す。
	InProcess() bool
	// Plan は読み上げ計画の in-process 供給（サイドカーモードでは RPC が担う）。
	Plan(ctx context.Context, req TTSPlanRequest) (TTSPlanResponse, error)
	// Synthesize は一件の音声合成の in-process 供給。完成チャンクごとに onChunk を呼ぶ。
	Synthesize(ctx context.Context, req TTSSynthesizeRequest, onChunk func(TTSChunk) error) error
}

// ConfigGenProgressSink は config-generate ジョブの経過追記口。
// 公開側が jobs.Queue.AppendProgress を包んで渡す（Queue 生成順の都合で
// クロージャ注入にする。Queue 完成前に呼ばれることはない）。
type ConfigGenProgressSink = func(jobID string, entry jobs.ProgressEntry)

// Core は core 側ファクトリが公開側へ返す実装束（12番 3.2）。
type Core interface {
	// ChatRunner は chat / regenerate ジョブの実行本体。
	ChatRunner() jobs.Runner
	// ReplaceUserMessage は chat ジョブで送信・保存される本文（置換設定を当てた後）を、
	// 送信を受け付けた時点で返す。画面が送信直後の吹き出しを差し替えるために使う。
	// 置き換えられないときは message をそのまま返す。
	ReplaceUserMessage(sessionID, message string, ssrpSettings any) string
	// ConfigGenRunner は設定ファイル自動作成（config-generate）ジョブの実行本体。
	ConfigGenRunner(progress ConfigGenProgressSink) jobs.Runner
	// EngineRouter は modelType で provider を振り分ける Engine（疎通確認にも使う）。
	EngineRouter() Engine
	// NativeSweeper はネイティブ履歴掃除の実装。
	NativeSweeper() NativeSweeper
	// SidecarRemover はセッション削除時の Antigravity sidecar 連動削除。
	SidecarRemover() SidecarRemover
	// Features は機能ゲートの実装。
	Features() FeatureGate
	// Comfy は ComfyUI 連携の in-process 供給（サイドカー未配置時のフォールバック）。
	Comfy() ComfyProvider
	// TTS は音声読み上げ連携の in-process 供給（サイドカー未配置時のフォールバック）。
	TTS() TTSProvider
	// VerifyModuleSig はサイドカーモジュールの署名付きマニフェスト検証。
	// payload は Sig を除いた正規化 JSON、sigB64 は base64url 署名。
	// entitlement トークンと同じ埋め込み公開鍵系で検証する（鍵は core に閉じる）。
	VerifyModuleSig(payload []byte, sigB64 string) error
	// VerifyManifestSig は配信用ドメインの配布ファイル一覧の署名検証。
	// payload は一覧ファイルの payload を解いたバイト列、sigB64 は base64url 署名。
	// entitlement トークンとは別の埋め込み公開鍵表から、kid が一致する鍵だけで検証する。
	VerifyManifestSig(kid string, payload []byte, sigB64 string) error
}
