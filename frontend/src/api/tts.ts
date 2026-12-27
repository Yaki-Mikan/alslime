// TTS（音声読み上げ）API クライアント。
// バックエンドの /api/tts/*（ttsgate 配下。支援者ゲート・サイドカー/in-process 共通形状）を呼ぶ。
import axios from '../lib/axios';

// 型定義

// 読み上げ対象の選択値（バックエンド tts.Config と一致させる）。
export type TTSReadTarget = 'dialogue' | 'dialogueAndNarration';
// 音声形式（初版は wav / mp3）。
export type TTSResponseFormat = 'wav' | 'mp3';

// 読み上げの種類（バックエンドの coreapi.TTSProvider* と一致させる）。
export type TTSProvider = 'irodori' | 'fishLocal' | 'fishApi';

// 自前の Fish Audio サーバーの設定。sampling は画面に欄が無く、読んだ値をそのまま送り返す。
export interface TTSFishLocalConfig {
    connectionUrl: string;
    connectTimeoutSeconds: number;
    narratorVoiceId: string;
    sampling?: Record<string, number>;
}

// Fish Audio の API の設定。maxConcurrency は同時に送る数。
export interface TTSFishAPIConfig {
    narratorVoiceId: string;
    maxConcurrency: number;
    sampling?: Record<string, number>;
}

// TTSConfig は GET /api/tts/config の応答。apiKey の値は返らず apiKeySet だけが来る。
export interface TTSConfig {
    version: number;
    connectionUrl: string;
    connectTimeoutSeconds: number;
    apiKeySet: boolean;
    // 選んでいる種類。切り替えは setTTSProvider だけで行い、設定の保存で送っても使われない。
    // ここから availableProviders までは、種類に対応していない古い読み上げモジュールでは無い
    provider?: TTSProvider;
    fishLocal?: TTSFishLocalConfig;
    fishApi?: TTSFishAPIConfig;
    // API キーの有無（種類ごと。応答だけ）
    apiKeySets?: Partial<Record<TTSProvider, boolean>>;
    // この構成で選べる種類（応答だけ。並べる順）
    availableProviders?: TTSProvider[];
    narratorEnabled: boolean;
    narratorVoiceId: string;
    autoReadEnabled: boolean;
    // 自動読み上げで生成した音声をそのまま順次再生するか（autoReadEnabled が真のときだけ有効）。
    autoReadPlaybackEnabled: boolean;
    stopButtonEnabled: boolean;
    autoAdvanceEnabled: boolean;
    emojiStyleEnabled: boolean;
    readTarget: TTSReadTarget;
    speed: number;
    cfgScaleCaption: number;
    cfgScaleSpeaker: number;
    // v5 のモデルの、声質の説明・話し方の説明の効き具合の全体既定値（画面に欄は無く、読んだ値をそのまま送り返す）
    cfgScaleVoice: number;
    cfgScaleStyle: number;
    // 接続先のモデルの世代（'v4' / 'v5'。空は v4）と、声質の説明を使えるかの控え。
    // 接続先から取った値だけで更新され、保存で送った値は使われない
    modelGeneration: string;
    modelVoiceCaptionSupported: boolean;
    // 生成のステップ数（1〜100）。少ないほど速く軽いが音質は落ちる
    numSteps: number;
    chunkSilenceSeconds: number;
    // 通し再生で TURN 同士・応答同士の切れ目に空ける間（秒。再生側で待つ）。
    turnGapSeconds: number;
    turnSplitChars: number;
    playbackStartChunkCount: number;
    responseFormat: TTSResponseFormat;
    sequentialPlayback: boolean;
    saveMergedAudio: boolean;
    volume: number;
    // 同じ PC に置いた Irodori-TTS 本体の置き場所。空なら既定（irodoriServerDirDefault）
    irodoriServerDir: string;
    // 既定の置き場所（応答だけ。保存には送らない）
    irodoriServerDirDefault?: string;
}

// TTSConfigUpdate は POST /api/tts/config の送信形。
// apiKey は「非空なら更新・空なら既存維持」。明示的に消すときだけ clearApiKey を使う。
export interface TTSConfigUpdate extends Omit<TTSConfig, 'apiKeySet' | 'apiKeySets' | 'availableProviders' | 'irodoriServerDirDefault'> {
    apiKey?: string;
    clearApiKey?: boolean;
}

// TTSConnectionTestResult は複合接続確認（要件7.2）の結果。
export interface TTSConnectionTestResult {
    success: boolean;
    message: string;
    checks: Record<string, boolean>;
    health?: unknown;
    models?: unknown;
    voices?: unknown;
    // 接続先がモデルの一覧・ダウンロード・削除に対応しているか（AlSlime 用サーバー）
    runtimeApi?: boolean;
    // ダウンロード済みのモデル数。対応サーバーで一覧を取れなかったときは -1
    downloadedModels?: number;
}

// ===== 設定 =====

export async function getTTSConfig(backendUrl: string): Promise<TTSConfig> {
    const res = await axios.get(`${backendUrl}/api/tts/config`);
    return res.data;
}

export async function saveTTSConfig(backendUrl: string, config: TTSConfigUpdate): Promise<{ success: boolean; error?: string }> {
    const res = await axios.post(`${backendUrl}/api/tts/config`, config);
    return res.data;
}

// setTTSProvider は読み上げの種類を切り替える（ほかの設定は変えない）。
export async function setTTSProvider(backendUrl: string, provider: TTSProvider): Promise<void> {
    await axios.put(`${backendUrl}/api/tts/provider`, { provider });
}

// ===== 読み仮名辞書 =====

// 辞書の言葉をどの読み上げに当てるか。fish は自前のサーバーと API の両方。
export interface ReadingDictionaryTargets {
    irodori: boolean;
    fish: boolean;
}

// ReadingDictionaryEntry は辞書の1件。読み上げのとき key を reading へ置き換えて送る。
export interface ReadingDictionaryEntry {
    key: string;
    reading: string;
    // 種類に対応していない古い読み上げモジュールでは無い
    irodori?: boolean;
    fish?: boolean;
}

// 読み仮名辞書の API はどれも辞書全体（追加した順）を返す。画面はそれで一覧を置き換える。
export async function fetchReadingDictionary(backendUrl: string): Promise<ReadingDictionaryEntry[]> {
    const res = await axios.get<{ entries: ReadingDictionaryEntry[] }>(`${backendUrl}/api/tts/reading-dictionary`);
    return res.data.entries ?? [];
}

// addReadingDictionaryEntry は1件を追加する。同じキーがあれば読み仮名と、
// 指定した印だけを置き換える（印を省くと、登録済みの言葉では今の印が残る）。
export async function addReadingDictionaryEntry(backendUrl: string, key: string, reading: string, targets: Partial<ReadingDictionaryTargets> = {}): Promise<ReadingDictionaryEntry[]> {
    const res = await axios.post<{ entries: ReadingDictionaryEntry[] }>(`${backendUrl}/api/tts/reading-dictionary/entries`, { key, reading, ...targets });
    return res.data.entries ?? [];
}

// deleteReadingDictionaryEntries は指定したキーを消す（1件も一括も同じ）。
export async function deleteReadingDictionaryEntries(backendUrl: string, keys: string[]): Promise<ReadingDictionaryEntry[]> {
    const res = await axios.post<{ entries: ReadingDictionaryEntry[] }>(`${backendUrl}/api/tts/reading-dictionary/delete`, { keys });
    return res.data.entries ?? [];
}

// ===== 接続確認 =====

// TTSConnectionTestInput は接続確認の入力。保存済み設定ではなく、画面で入力中の値を送る。
// apiKey / clearApiKey の意味は TTSConfigUpdate と同じ（空は保存済みキーを引き継ぐ）。
export interface TTSConnectionTestInput {
    provider?: TTSProvider;
    connectionUrl: string;
    connectTimeoutSeconds: number;
    apiKey?: string;
    clearApiKey?: boolean;
}

export async function testTTSConnection(backendUrl: string, input: TTSConnectionTestInput): Promise<TTSConnectionTestResult> {
    const res = await axios.post(`${backendUrl}/api/tts/connection-test`, input);
    return res.data;
}

// ===== 読み上げ実行 =====

// 会話設定側VoiceDesign（読み上げ開始時に現在の会話設定の値を同梱する）。
export interface TTSPresetVoiceDesign {
    mode: 'append' | 'replace';
    text: string;
}

// 会話設定側の声の説明のうち、v5 のモデル用のもの（声質と話し方それぞれに追記・置換を選べる）。
export interface TTSPresetVoiceDesignV5 {
    voice: TTSPresetVoiceDesign;
    style: TTSPresetVoiceDesign;
}

export interface TTSReadRequest {
    sessionId: string;
    messageId: string;
    // turnId 指定時は TURN 単位実行（再作成を含む）。省略は1応答全体。
    turnId?: string;
    presetVoiceDesign?: Record<string, TTSPresetVoiceDesign>;
    presetVoiceDesignV5?: Record<string, TTSPresetVoiceDesignV5>;
}

// 読み上げ開始の応答。empty は読み上げ対象なし（ジョブ未登録）、
// duplicate は同一対象の実行中あり（バックエンドの409を吸収して返す）。
export interface TTSReadResponse {
    jobId?: string;
    status?: string;
    empty?: boolean;
    reason?: string;
    duplicate?: boolean;
    existingJobId?: string;
}

export async function startTTSRead(backendUrl: string, body: TTSReadRequest): Promise<TTSReadResponse> {
    try {
        const res = await axios.post(`${backendUrl}/api/tts/read`, body);
        return res.data;
    } catch (error) {
        const status = (error as { response?: { status?: number; data?: { existingJobId?: string } } }).response;
        if (status?.status === 409) {
            return { duplicate: true, existingJobId: status.data?.existingJobId };
        }
        throw error;
    }
}

// ===== 実行状態（逐次再生のポーリング用） =====

// TTSProgressEntry はバックエンド jobs.ProgressEntry の受信形。
// textKey が "tts.chunk"（args: [messageId, turnId, chunkIndex, format]）、
// "tts.merged"（args: [messageId, turnId, durationSeconds]）、
// "tts.skipped"（args: [turnId, reason]）で構造情報を搬送する。
export interface TTSProgressEntry {
    seq: number;
    kind: string;
    text?: string;
    textKey?: string;
    args?: string[];
}

export interface TTSStatusResponse {
    jobId: string;
    status: 'pending' | 'processing' | 'completed' | 'error' | 'canceled';
    // messageId / turnId は画面更新後のボタン状態復元に使う（turnId 空は1応答全体）。
    messageId?: string;
    turnId?: string;
    error?: string;
    progress?: TTSProgressEntry[];
}

export async function fetchTTSStatus(backendUrl: string, jobId: string): Promise<TTSStatusResponse> {
    const res = await axios.get(`${backendUrl}/api/tts/status/${encodeURIComponent(jobId)}`);
    return res.data;
}

export async function cancelTTSJob(backendUrl: string, jobId: string): Promise<void> {
    await axios.post(`${backendUrl}/api/jobs/${encodeURIComponent(jobId)}/cancel`);
}

// ===== 作成済み音声 =====

export interface TTSIndexEntry {
    file: string;
    messageId: string;
    turnId: string;
    voiceId: string;
    format: string;
    createdAt: string;
    durationSeconds: number;
}

export interface TTSAudioIndex {
    version: number;
    entries: Record<string, TTSIndexEntry>;
}

// ttsTurnKey は index.json のエントリキー（backend の ttsaudio.TurnKey と一致させる）。
export function ttsTurnKey(messageId: string, turnId: string): string {
    return `${messageId}_${turnId}`;
}

export async function fetchTTSAudioIndex(backendUrl: string, sessionId: string): Promise<TTSAudioIndex> {
    const res = await axios.get(`${backendUrl}/api/tts/audio-index/${encodeURIComponent(sessionId)}`);
    return res.data;
}

// 1応答（メッセージ）分の生成音声を削除する（確認操作は呼び出し側の責務）。
export async function deleteTTSMessageAudio(backendUrl: string, sessionId: string, messageId: string): Promise<void> {
    await axios.delete(`${backendUrl}/api/tts/audio/${encodeURIComponent(sessionId)}/${encodeURIComponent(messageId)}`);
}

export function ttsFinalAudioPath(backendUrl: string, sessionId: string, messageId: string, turnId: string): string {
    return `${backendUrl}/api/tts/audio/${encodeURIComponent(sessionId)}/${encodeURIComponent(messageId)}/${encodeURIComponent(turnId)}`;
}

export function ttsChunkAudioPath(backendUrl: string, sessionId: string, messageId: string, turnId: string, index: number, format: string): string {
    return `${backendUrl}/api/tts/audio/${encodeURIComponent(sessionId)}/${encodeURIComponent(messageId)}/${encodeURIComponent(turnId)}/chunks/${index}?format=${encodeURIComponent(format)}`;
}

// ===== ボイス管理（Irodori-TTS への中継。P2#1） =====

export interface TTSVoice {
    id: string;
    // 画面に出す名前（無ければ id）と、参照音声の書き起こし
    name?: string;
    text?: string;
    // 参照音声・Latent・話者埋め込みのどれかを持つ声か。v5 のモデルでは、
    // こうした声と声質の説明を同時に使えない
    hasReference: boolean;
}

// fetchTTSVoices は指定した種類の声の一覧を取る。種類を省くと、種類に対応していない
// 古い読み上げモジュール用の窓口（Irodori-TTS への中継）を使う。
export async function fetchTTSVoices(backendUrl: string, provider?: TTSProvider): Promise<TTSVoice[]> {
    if (provider) {
        const list = await axios.get<{ voices: TTSVoice[] }>(`${backendUrl}/api/tts/voices`, { params: { provider } });
        return list.data.voices ?? [];
    }
    const res = await axios.get(`${backendUrl}/api/tts/proxy/v1/audio/voices`);
    const data = (res.data?.data ?? []) as {
        id?: string;
        ref_wav?: string | null;
        ref_wavs?: string[] | null;
        ref_latent?: string | null;
        ref_latents?: string[] | null;
        ref_embed?: string | null;
    }[];
    return data
        .filter(v => Boolean(v.id))
        .map(v => ({
            id: v.id as string,
            hasReference: Boolean(v.ref_wav || v.ref_wavs?.length || v.ref_latent || v.ref_latents?.length || v.ref_embed),
        }));
}

export async function uploadTTSVoice(backendUrl: string, voiceId: string, file: File): Promise<void> {
    const form = new FormData();
    form.append('voice_id', voiceId);
    form.append('file', file);
    await axios.post(`${backendUrl}/api/tts/proxy/v1/audio/voices`, form);
}

export async function deleteTTSVoice(backendUrl: string, voiceId: string): Promise<void> {
    await axios.delete(`${backendUrl}/api/tts/proxy/v1/audio/voices/${encodeURIComponent(voiceId)}`);
}

// 接続先サーバーの Voice ファイル API 拡張能力（フォーク版判定）。
// checked=false は接続不可などで判定できていない状態（能力は保守的に false）。
export interface TTSServerCapabilities {
    latentUpload: boolean;
    unicodeVoiceId: boolean;
}

export interface TTSServerCapabilitiesResult {
    checked: boolean;
    capabilities: TTSServerCapabilities;
}

export async function getTTSServerCapabilities(backendUrl: string): Promise<TTSServerCapabilitiesResult> {
    const res = await axios.get(`${backendUrl}/api/tts/server-capabilities`);
    return res.data;
}

// 接続先で選ばれているモデルの世代など。checked=false は接続先から取れておらず、
// 前に取れたときの控えの値が入っている（meanflow は控えに無いため false）。
export interface TTSModelInfo {
    generation: 'v4' | 'v5';
    // 声質の説明を使えるモデルか
    voiceCaptionSupported: boolean;
    // 少ないステップで生成する速いモデルか
    meanflow: boolean;
    checked: boolean;
}

export async function getTTSModelInfo(backendUrl: string): Promise<TTSModelInfo> {
    const res = await axios.get(`${backendUrl}/api/tts/model-info`);
    return res.data;
}

// 文体指示の対応絵文字一覧（P3#2。絵文字説明ファイルのパース結果）と、
// v5 のモデル用の範囲を囲むタグの名前の一覧。
// 表示・画像生成分析の常時除去に使う（未配置・未導入は空一覧）。
export interface TTSMarkupList {
    emojis: string[];
    tags: string[];
}

export async function getTTSEmojiList(backendUrl: string): Promise<TTSMarkupList> {
    const res = await axios.get(`${backendUrl}/api/tts/emoji-list`);
    return {
        emojis: (res.data?.emojis ?? []) as string[],
        tags: (res.data?.tags ?? []) as string[],
    };
}

// ===== エンジン管理（P3#5。runtime系APIを持つサーバーのみ・プロキシ経由） =====

export interface TTSRuntimeModel {
    checkpoint: string;
    name: string;
    // 以下は AlSlime 用サーバーの一覧だけが返す（古い形では undefined）
    // おおよその容量（GB）。手動指定のモデルは null
    approx_size_gb?: number | null;
    downloaded?: boolean;
    loaded?: boolean;
    // 一覧に無いモデル（ローカルパスや手で指定したリポジトリ）
    custom?: boolean;
    // モデルの世代・声質の説明を使えるか・速いモデルか（世代を返すサーバーだけが返す）
    generation?: 'v4' | 'v5';
    voice_caption_supported?: boolean;
    meanflow?: boolean;
}

// TTSRuntimeState は GET /v1/runtime/models の runtime ブロック（現在のモデル状態）。
export interface TTSRuntimeState {
    selected_checkpoint?: string;
    loaded?: boolean;
    loading?: boolean;
    checkpoint_path?: string;
    // 選んでいるモデルの世代など（世代を返すサーバーだけが返す）
    generation?: 'v4' | 'v5';
    voice_caption_supported?: boolean;
    meanflow?: boolean;
}

// TTSModelDownloadState はモデルのダウンロードの進み具合（サーバーは最後の結果を次の開始まで残す）。
export interface TTSModelDownloadState {
    active: boolean;
    checkpoint?: string | null;
    phase: 'idle' | 'codec' | 'model' | 'done' | 'error';
    downloaded_bytes: number;
    total_bytes: number;
    // 合計がまだ分からない間は null
    percent?: number | null;
    error?: string | null;
}

export interface TTSRuntimeCodecState {
    repo: string;
    approx_size_gb: number;
    downloaded: boolean;
}

export interface TTSRuntimeModelsResult {
    models: TTSRuntimeModel[];
    runtime: TTSRuntimeState;
    // 以下は AlSlime 用サーバーだけが返す
    codec?: TTSRuntimeCodecState;
    downloadedCount?: number;
    download?: TTSModelDownloadState;
}

function toRuntimeModelsResult(data: Record<string, unknown> | undefined): TTSRuntimeModelsResult {
    return {
        models: (data?.data ?? []) as TTSRuntimeModel[],
        runtime: (data?.runtime ?? {}) as TTSRuntimeState,
        codec: data?.codec as TTSRuntimeCodecState | undefined,
        downloadedCount: typeof data?.downloaded_count === 'number' ? data.downloaded_count : undefined,
        download: data?.download as TTSModelDownloadState | undefined,
    };
}

export async function fetchTTSRuntimeModels(backendUrl: string): Promise<TTSRuntimeModelsResult> {
    const res = await axios.get(`${backendUrl}/api/tts/proxy/v1/runtime/models`);
    return toRuntimeModelsResult(res.data);
}

// startTTSModelDownload は一覧のモデルのダウンロードを始める。status は started（開始）か already_downloaded（済み）。
export async function startTTSModelDownload(backendUrl: string, checkpoint: string): Promise<{ status: 'started' | 'already_downloaded'; download: TTSModelDownloadState }> {
    const res = await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/models/download`, { checkpoint });
    return res.data;
}

export async function fetchTTSModelDownloadStatus(backendUrl: string): Promise<TTSModelDownloadState> {
    const res = await axios.get(`${backendUrl}/api/tts/proxy/v1/runtime/models/download/status`);
    return res.data as TTSModelDownloadState;
}

// deleteTTSModel は保存場所からモデルを消し、消した後の一覧を返す。読み込み中・取得中は 409。
export async function deleteTTSModel(backendUrl: string, checkpoint: string): Promise<TTSRuntimeModelsResult> {
    const res = await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/models/delete`, { checkpoint });
    return toRuntimeModelsResult(res.data);
}

// ===== Irodori-TTS 本体（同じ PC に置いたもの）の取得・起動・停止 =====

export interface TTSIrodoriDownloadState {
    active: boolean;
    phase: 'idle' | 'downloading' | 'extracting' | 'done' | 'error';
    downloadedBytes: number;
    // 合計が分からないときは -1
    totalBytes: number;
    error: string;
}

// TTSIrodoriServerStatus は GET /api/tts/irodori/status の応答。
export interface TTSIrodoriServerStatus {
    // 接続先がこの PC か。偽なら本体の操作は出さない
    localHost: boolean;
    dir: string;
    dirDefault: string;
    // 起動スクリプトがあるか／初回準備（Python 環境）が済んでいるか
    installed: boolean;
    prepared: boolean;
    // AlSlime が起動した子が動いているか
    running: boolean;
    pid: number;
    // AlSlime の外で起動している（手で起動した・前回の後始末が走らなかった）
    externalRunning: boolean;
    os: string;
    // 直近に終わった子の終了コード（無ければ null）と出力の末尾
    lastExit: number | null;
    lastLog: string[];
    download: TTSIrodoriDownloadState;
}

export async function fetchIrodoriServerStatus(backendUrl: string): Promise<TTSIrodoriServerStatus> {
    const res = await axios.get(`${backendUrl}/api/tts/irodori/status`);
    return res.data as TTSIrodoriServerStatus;
}

// startIrodoriServerDownload は本体（GitHub の main）の取得を始める。進み具合は状態で追う。
export async function startIrodoriServerDownload(backendUrl: string): Promise<TTSIrodoriServerStatus> {
    const res = await axios.post(`${backendUrl}/api/tts/irodori/download`);
    return res.data as TTSIrodoriServerStatus;
}

// setIrodoriServerDir は置き場所を保存する。空は既定に戻す。起動中は 409。
export async function setIrodoriServerDir(backendUrl: string, dir: string): Promise<TTSIrodoriServerStatus> {
    const res = await axios.put(`${backendUrl}/api/tts/irodori/dir`, { dir });
    return res.data as TTSIrodoriServerStatus;
}

// startIrodoriServer は起動スクリプトを起動する。起動の成否は /health で確かめる。
export async function startIrodoriServer(backendUrl: string): Promise<TTSIrodoriServerStatus> {
    const res = await axios.post(`${backendUrl}/api/tts/irodori/start`);
    return res.data as TTSIrodoriServerStatus;
}

// stopIrodoriServer はモデルを解放してからプロセス木ごと止める。AlSlime の外で起動したものは止めない。
export async function stopIrodoriServer(backendUrl: string): Promise<TTSIrodoriServerStatus> {
    const res = await axios.post(`${backendUrl}/api/tts/irodori/stop`);
    return res.data as TTSIrodoriServerStatus;
}

// setTTSRuntimeModel はモデル切替（load=true で旧モデル解放→選択モデルロードまで行う）。
export async function setTTSRuntimeModel(backendUrl: string, checkpoint: string, load: boolean): Promise<TTSRuntimeState> {
    const res = await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/model`, { checkpoint, load });
    return (res.data ?? {}) as TTSRuntimeState;
}

export async function unloadTTSRuntimeModel(backendUrl: string): Promise<TTSRuntimeState> {
    const res = await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/unload`);
    return (res.data ?? {}) as TTSRuntimeState;
}

export interface TTSRuntimeProfile {
    id: string;
    label: string;
}

export interface TTSRuntimeProfilesResult {
    profiles: TTSRuntimeProfile[];
    selectedProfile: string;
    activeProfile: string;
    // 本体の計算精度の選択肢。計算精度の切り替えに対応していないサーバーでは空
    precisions: TTSRuntimeProfile[];
    selectedPrecision: string;
    activePrecision: string;
    restartRequired: boolean;
}

export async function fetchTTSRuntimeProfiles(backendUrl: string): Promise<TTSRuntimeProfilesResult> {
    const res = await axios.get(`${backendUrl}/api/tts/proxy/v1/runtime/profiles`);
    return {
        profiles: (res.data?.profiles ?? []) as TTSRuntimeProfile[],
        selectedProfile: res.data?.selected_profile ?? '',
        activeProfile: res.data?.active_profile ?? '',
        precisions: (res.data?.precisions ?? []) as TTSRuntimeProfile[],
        selectedPrecision: res.data?.selected_precision ?? '',
        activePrecision: res.data?.active_precision ?? '',
        restartRequired: Boolean(res.data?.restart_required),
    };
}

// modelPrecision は計算精度に対応したサーバーのときだけ渡す（空なら送らない）。
export async function setTTSRuntimeProfile(backendUrl: string, profile: string, modelPrecision?: string): Promise<void> {
    await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/profile`, {
        profile,
        ...(modelPrecision ? { model_precision: modelPrecision } : {}),
    });
}

export async function restartTTSRuntime(backendUrl: string): Promise<void> {
    await axios.post(`${backendUrl}/api/tts/proxy/v1/runtime/restart`);
}

// fetchTTSHealth は接続先の /health（再起動完了のポーリング等に使う）。
export async function fetchTTSHealth(backendUrl: string): Promise<Record<string, unknown>> {
    const res = await axios.get(`${backendUrl}/api/tts/proxy/health`);
    return (res.data ?? {}) as Record<string, unknown>;
}

// キャラクターとVoiceの紐づけ（P2#3）。保存場所はキャラ設定ディレクトリの tts_config.json。
export interface TTSCharacterConfig {
    characterName: string;
    voiceId: string;
    voiceDesignCaption: string;
    cfgScaleCaption: number | null;
    cfgScaleSpeaker: number | null;
    // v5 のモデル用の、声質の説明・話し方の説明と、その効き具合の上書き（null は全体既定値）。
    // voiceDesignCaption と cfgScaleCaption は v4 のモデル用
    voiceCaption: string;
    styleCaption: string;
    cfgScaleVoice: number | null;
    cfgScaleStyle: number | null;
    // Fish Audio で使う声（種類ごと）。voiceId と声の説明は Irodori-TTS 用
    fishLocal?: { voiceId: string };
    fishApi?: { voiceId: string };
    readEnabled: boolean;
    volumeGain: number;
}

export async function getTTSCharacterConfig(backendUrl: string, dirName: string): Promise<TTSCharacterConfig> {
    const res = await axios.get(`${backendUrl}/api/tts/character-config/${encodeURIComponent(dirName)}`);
    return res.data;
}

export async function saveTTSCharacterConfig(backendUrl: string, dirName: string, config: TTSCharacterConfig): Promise<void> {
    await axios.put(`${backendUrl}/api/tts/character-config/${encodeURIComponent(dirName)}`, config);
}

// Latent変換（P2#2）。参照音声(wav)または既存latent(.pt/.pth)を渡し、
// mode=register で Irodori へ登録、mode=download で .pt Blob を受け取る。
export interface TTSLatentEncodeParams {
    file: File;
    mode: 'register' | 'download';
    voiceId?: string;
    displayName?: string;
    startSeconds?: number;
    endSeconds?: number;
    normalizeDb?: number | null;
    device?: string;
    precision?: string;
}

export async function encodeTTSLatent(backendUrl: string, params: TTSLatentEncodeParams): Promise<Blob | null> {
    const form = new FormData();
    form.append('file', params.file);
    form.append('mode', params.mode);
    if (params.voiceId) form.append('voiceId', params.voiceId);
    if (params.displayName) form.append('displayName', params.displayName);
    if (params.startSeconds !== undefined) form.append('startSeconds', String(params.startSeconds));
    if (params.endSeconds !== undefined) form.append('endSeconds', String(params.endSeconds));
    if (params.normalizeDb !== undefined && params.normalizeDb !== null) form.append('normalizeDb', String(params.normalizeDb));
    if (params.device) form.append('device', params.device);
    if (params.precision) form.append('precision', params.precision);
    if (params.mode === 'download') {
        const res = await axios.post(`${backendUrl}/api/tts/latent-encode`, form, { responseType: 'blob' });
        return res.data;
    }
    await axios.post(`${backendUrl}/api/tts/latent-encode`, form);
    return null;
}

// previewTTS は試聴の単発合成（音声 Blob を返す。キャンセルはリクエスト中断＝signal）。
export async function previewTTS(
    backendUrl: string,
    body: { text: string; voiceId?: string; characterName?: string; provider?: TTSProvider },
    signal?: AbortSignal,
): Promise<Blob> {
    const res = await axios.post(`${backendUrl}/api/tts/preview`, body, { responseType: 'blob', signal });
    return res.data;
}

// 認証付き音声URLの解決。<audio src> の直接GETには Authorization が付かず
// 公開ビルドで401になるため、blob 取得 → objectURL 化する
// （resolveAuthedImageUrl と同じ方式。モジュールスコープでキャッシュしてリークを抑える）。
const audioObjectUrls = new Map<string, string>();
// 会話ごとの、音声を手放した回数。取得中に手放されたかどうかを見分ける。
const audioReleaseCounts = new Map<string, number>();

const ttsSessionAudioPrefix = (backendUrl: string, sessionId: string) =>
    `${backendUrl}/api/tts/audio/${encodeURIComponent(sessionId)}/`;

// 音声はサーバーが no-store で返すが、再作成で同じURLの中身が差し替わるため、
// ブラウザ側の経験的キャッシュにも掛からないよう取得時に no-cache を明示する。
const AUDIO_FETCH_HEADERS = { 'Cache-Control': 'no-cache', Pragma: 'no-cache' } as const;

export async function resolveAuthedAudioUrl(url: string): Promise<string> {
    const cached = audioObjectUrls.get(url);
    if (cached) return cached;
    const releaseCounts = new Map(audioReleaseCounts);
    const res = await axios.get(url, { responseType: 'blob', headers: AUDIO_FETCH_HEADERS });
    for (const [prefix, count] of audioReleaseCounts) {
        if (url.startsWith(prefix) && releaseCounts.get(prefix) !== count) throw new Error('audio released');
    }
    // 同じ音声を同時に取得していたら、先に届いた方を使う（後の分で上書きすると手放せなくなる）。
    const arrived = audioObjectUrls.get(url);
    if (arrived) return arrived;
    const objectUrl = URL.createObjectURL(res.data);
    audioObjectUrls.set(url, objectUrl);
    return objectUrl;
}

// fetchAudioObjectUrlOnce は一度きりの再生用に objectURL を作る（キャッシュに載せない）。
// 逐次再生のチャンクは再作成のたびに中身が変わる使い捨てのため、こちらを使う。
// 返した objectURL の解放は呼び出し側（再生終了時）が行う。
export async function fetchAudioObjectUrlOnce(url: string): Promise<string> {
    const res = await axios.get(url, { responseType: 'blob', headers: AUDIO_FETCH_HEADERS });
    return URL.createObjectURL(res.data);
}

// releaseAuthedAudioUrl はキャッシュ済み objectURL を破棄する（再作成時の差し替え用）。
export function releaseAuthedAudioUrl(url: string): void {
    const cached = audioObjectUrls.get(url);
    if (cached) {
        URL.revokeObjectURL(cached);
        audioObjectUrls.delete(url);
    }
}

// 会話の音声をメモリから手放す。取得中のものは、届いても控えに残さない。
export function releaseSessionAudio(backendUrl: string, sessionId: string): void {
    const prefix = ttsSessionAudioPrefix(backendUrl, sessionId);
    audioReleaseCounts.set(prefix, (audioReleaseCounts.get(prefix) ?? 0) + 1);
    for (const url of Array.from(audioObjectUrls.keys())) {
        if (url.startsWith(prefix)) releaseAuthedAudioUrl(url);
    }
}
