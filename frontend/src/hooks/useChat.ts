/**
 * useChat.ts - チャット機能コアロジック
 * 
 * チャットのメインロジックを提供するカスタムフック。
 * - メッセージの送受信
 * - リジェネレート
 * - メッセージ編集
 * - ファイル参照展開
 * - 状態管理（メッセージ、入力、モデル選択など）
 */

import { useState, useRef, useEffect, useCallback } from 'react';
import axios from '../lib/axios';
import { showAlert } from '../components/AppDialogHost';
import { cancelJob } from '../api/jobs';
import { getGlobalSettings, updateGlobalSettings } from '../api/global-settings';
import {
    DEFAULT_REGENERATE_CLAUDE_EFFORT,
    normalizeClaudeEffort,
    normalizeRegenerateClaudeEffort,
    type ClaudeEffort,
    type RegenerateClaudeEffort,
} from '../constants/claude';
import {
    cleanMuseEffort,
    museEffortsOf,
    normalizeMuseEffort,
    normalizeRegenerateMuseEffort,
    type MuseEffort,
} from '../constants/muse';
import {
    DEFAULT_ANTIGRAVITY_STREAM_GUARD_LIMIT,
    DEFAULT_ANTIGRAVITY_THINKING,
    antigravityThinkingLevelsOf,
    normalizeAntigravityStreamGuardLimit,
    normalizeAntigravityThinking,
    type AntigravityThinking,
} from '../constants/antigravity';
import {
    CHAT_RESPONSE_TIMEOUT_GRACE_SECONDS,
    DEFAULT_CHAT_RESPONSE_TIMEOUT_MINUTES,
    normalizeChatResponseTimeoutMinutes,
} from '../constants/chatTimeout';
import type { Settings as SettingsType } from '../types/Settings';
import { isModelProvider, type ModelProvider } from '../constants/providers';
import { CHAT_VIEW_I18N_KEYS, CHAT_VIEW_LOCALIZED_TEXT, CHAT_VIEW_TEXT_FALLBACK_JA } from '../constants/i18n';
import { formatNested, resolveBackendError, resolveMessage, type I18NCatalog } from '../api/i18n';
import type { ConversationSummary } from '../api/summary';

// 型定義
export interface Message {
    id?: string;
    role: 'user' | 'agent';
    content: string;
    model?: string;
    errorType?: string;
    sessionTime?: { year: number; month: number; day: number; hour: number; minute: number; second?: number };
    /** TURN単位の絶対時刻（content内の[TURN]出現順。各TURNバブルの時刻表示に使用） */
    turnTimes?: { year: number; month: number; day: number; hour: number; minute: number; second?: number }[];
    /** 本体が発言を保存した日時（履歴から読んだ発言だけが持つ） */
    timestamp?: string;
}

export interface Model {
    id: string;
    name: string;
    description: string;
    /** 経路種別（サーバのマージ結果が確定値を持つ。旧レスポンス互換のため任意） */
    provider?: ModelProvider;
    /** openai_compatの利用者表示用メタデータ。送信にはidを使う。 */
    connectionId?: string;
    connectionLabel?: string;
    remoteModelId?: string;
    /** Antigravity で選べる Thinking レベル（サーバ正本）。無ければ選択 UI を出さない */
    thinkingLevels?: string[];
    /** Muse Code で選べる推論の深さ（サーバ正本。本体のモデル一覧の段階） */
    efforts?: string[];
}

export type { ModelProvider };

/** 別モデル再生成の詳細指定。省略した項目は再生成用に保持している値を使う。 */
export interface RegenerateModelOptions {
    claudeEffort?: RegenerateClaudeEffort;
    antigravityThinking?: AntigravityThinking;
    museEffort?: MuseEffort;
}

/**
 * ID プレフィックスによる予備判定。判定の正本はサーバの provider フィールド
 * （modelProviderOf が優先する）。新規の判定分岐をここへ足さず、サーバ正本に
 * 寄せること。
 */
export const getModelProvider = (modelId: string): ModelProvider => {
    if (modelId.startsWith('antigravity')) return 'antigravity';
    if (modelId.startsWith('claude-')) return 'claude';
    if (modelId === 'muse' || modelId.startsWith('muse-')) return 'muse';
    if (modelId.startsWith('openai_compat:')) return 'openai_compat';
    return 'gemini';
};

/** モデルの実効プロバイダ。サーバ確定値（ユーザーの明示指定を反映済み）を優先し、無ければ ID 推定。 */
export const modelProviderOf = (model: { id: string; provider?: ModelProvider }): ModelProvider => {
    return model.provider || getModelProvider(model.id);
};

/** 内部IDを露出せず、API接続は「接続表示名 ＞ Remote Model ID」で表示する（区切りは表示言語の辞書から引く）。 */
export const modelDisplayLabel = (model: Model, catalog: I18NCatalog | null = null): string => {
    if (modelProviderOf(model) === 'openai_compat') {
        const connection = model.connectionLabel || model.connectionId;
        const remoteModel = model.remoteModelId || model.description || model.name;
        if (connection && remoteModel) return formatNested(catalog, connection, remoteModel);
    }
    return model.description || model.name || model.id;
};

// モデルリストの正本はサーバの AVAILABLE_MODELS (/api/models)。
// クライアントはベタ書きを持たず、取得できるまでは空のまま扱う。

/**
 * TURNタグ内のコンテンツを置換するヘルパー関数
 */
export const replaceTurnContent = (fullContent: string, turnIndex: number, newTurnContent: string): string => {
    // character以降の属性部（emotion/scene/id/未知属性）を丸ごとキャプチャして保持する。
    // 個別属性を組み直す方式だとid等が編集で消え、画像添付との紐づけが切れるため。
    const TURN_REGEX = /\[TURN\s+character="([^"]+)"((?:\s+\w+="[^"]*")*)\]([\s\S]*?)\[\/TURN\]/g;

    // TURNタグが存在するか確認
    if (TURN_REGEX.test(fullContent)) {
        TURN_REGEX.lastIndex = 0; // Reset
        let currentValidIndex = 0; // 空でないTURNのカウント用

        return fullContent.replace(TURN_REGEX, (match, charName, attrs, content) => {
            // パーサー(multiCharacterParser.ts)と同様に、空白のみのコンテンツはスキップしてカウントしない
            if (content.trim().length === 0) {
                return match;
            }

            if (currentValidIndex === turnIndex) {
                currentValidIndex++;
                // 属性部（emotion/scene/id等）は丸ごと保持する
                return `[TURN character="${charName}"${attrs}]
${newTurnContent}
[/TURN]`;
            }
            currentValidIndex++;
            return match;
        });
    }

    // TURNタグがない場合（ユーザー発言など）は、全体を置換
    return newTurnContent;
};

import type { SSRPSettings } from '../api/ssrp';

// JA固定のフォールバック（catalog未取得時と、過去メッセージのローカルエラー判定用）。
/** 応答の完成を確かめる間隔（秒） */
const CHAT_POLL_INTERVAL_SECONDS = 1;

const LOCAL_ERROR_PREFIX_JA = CHAT_VIEW_TEXT_FALLBACK_JA[CHAT_VIEW_I18N_KEYS.errorPrefix];
const localizedChatViewText = (lang: string | undefined, text: Record<'ja' | 'en', string>) => (
    lang?.startsWith('en') ? text.en : text.ja
);

interface UseChatProps {
    backendUrl: string;
    settings: SettingsType;
    currentSessionId: string | null;
    onSessionCreated?: (sessionId: string) => void;
    // 表示中の会話に応答が届いたとき（本体が応答の確定で進めた会話の設定を読み直すのに使う）
    onResponseCompleted?: (sessionId: string) => void;
    // 見ていない会話の応答が届いたか失敗したとき（履歴の一覧を読み直すのに使う）
    onHiddenJobFinished?: () => void;
    // 履歴の自動ロードを無効化するフラグ（useSession側で管理する場合など）
    disableAutoLoadHistory?: boolean;
    // SSRP設定 (初回メッセージ注入用)
    ssrpSettings?: SSRPSettings | null;
    // UI辞書。ジョブエラー等の messageKey を表示言語へ解決するのに使う。
    catalog?: I18NCatalog | null;
}

interface ChatSubmitPayload {
    message: string;
    model: string;
    sessionId: string | null;
    temperature: number;
    directiveMode: string;
    ssrpSettings: SSRPSettings | null | undefined;
    antigravityTempFileMode: boolean;
    geminiTempFileMode: boolean;
    claudeEffort: ClaudeEffort;
    antigravityThinking: AntigravityThinking;
    museEffort: MuseEffort;
    antigravityMaxStreamCalls: number;
    responseTimeoutMinutes: number;
    enableResponseBackup: boolean;
}

interface LastSubmitAttempt {
    payload: ChatSubmitPayload;
    displayMessage: string;
}

export const useChat = ({ backendUrl, settings, currentSessionId, onSessionCreated, onResponseCompleted, onHiddenJobFinished, disableAutoLoadHistory = false, ssrpSettings, catalog }: UseChatProps) => {
    // ローカル文言は uiLanguage の辞書で解決する（従来はJA固定だった。04調査 低#6）。
    const uiText = (key: string) => resolveMessage(catalog ?? null, key, CHAT_VIEW_TEXT_FALLBACK_JA[key] || key);
    // ローカルエラー判定は現在言語のプレフィックスとJAフォールバックの両方を見る
    //（言語切替後も過去のエラーメッセージを判定できるように）。
    const isLocalErrorMessage = (message: Message): boolean => (
        message.role === 'agent' &&
        (!!message.errorType ||
            message.content.startsWith(uiText(CHAT_VIEW_I18N_KEYS.errorPrefix)) ||
            message.content.startsWith(LOCAL_ERROR_PREFIX_JA))
    );
    const [messages, setMessages] = useState<Message[]>([]);
    const [input, setInput] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    // 会話の要約（古い順。使うのは最後の有効な 1 件）
    const [summaries, setSummaries] = useState<ConversationSummary[]>([]);
    // 要約中の会話。isLoading とは分ける。isLoading が下りると応答が届いたとみなされ、
    // 自動の読み上げと画像生成が始まってしまうため。
    const [summarizingSessionId, setSummarizingSessionId] = useState<string | null>(null);
    const summaryJobsRef = useRef(new Set<string>());
    const isSummarizing = !!currentSessionId && summarizingSessionId === currentSessionId;
    // 応答を作り直している会話。作り直している最中の応答への予約を止めるために使う
    const [regeneratingSessionId, setRegeneratingSessionId] = useState<string | null>(null);
    const isRegenerating = !!currentSessionId && regeneratingSessionId === currentSessionId;
    const clearRegenerating = (sessionId: string | null) =>
        setRegeneratingSessionId(prev => (prev === sessionId ? null : prev));
    // 完了を待っているチャット・再生成・要約のジョブ（ジョブID → 会話ID）。停止ボタンはこれだけを止める
    const waitingJobsRef = useRef(new Map<string, string | null>());

    // 編集モードState
    const [editingState, setEditingState] = useState<{
        messageId: string;
        turnIndex: number;
        content: string;
    } | null>(null);

    // モデル選択
    const [models, setModels] = useState<Model[]>([]);
    const [selectedModel, setSelectedModel] = useState<string>('antigravity');
    const [selectedModelProvider, setSelectedModelProvider] = useState<ModelProvider>('antigravity');
    // プロバイダ別デフォルトモデル（グローバル設定 defaultModels）。
    // プロバイダ切替時の初期モデル選択に使う。
    const [defaultModels, setDefaultModels] = useState<Record<string, string>>({});
    const [antigravityTempFileMode, setAntigravityTempFileMode] = useState(false);
    const [geminiTempFileMode, setGeminiTempFileMode] = useState(false);
    const [claudeEffort, setClaudeEffort] = useState<ClaudeEffort>('');
    const [antigravityThinking, setAntigravityThinking] = useState<AntigravityThinking>(DEFAULT_ANTIGRAVITY_THINKING);
    const [museEffort, setMuseEffort] = useState<MuseEffort>('');
    // 別モデル再生成用の Effort / Thinking。プロバイダ毎に最後に詳細指定した値を
    // グローバル設定へ保持し、未保持なら各プロバイダの一番低いレベルを使う。
    const [regenerateClaudeEffort, setRegenerateClaudeEffort] = useState<RegenerateClaudeEffort>(DEFAULT_REGENERATE_CLAUDE_EFFORT);
    const [regenerateAntigravityThinking, setRegenerateAntigravityThinking] = useState<AntigravityThinking>(DEFAULT_ANTIGRAVITY_THINKING);
    // 未保持（空）なら、再生成するモデルの一番低い段階を使う。
    const [regenerateMuseEffort, setRegenerateMuseEffort] = useState<MuseEffort>('');
    const [antigravityStreamGuardLimit, setAntigravityStreamGuardLimit] = useState(
        DEFAULT_ANTIGRAVITY_STREAM_GUARD_LIMIT
    );
    const [responseTimeoutMinutes, setResponseTimeoutMinutes] = useState(
        DEFAULT_CHAT_RESPONSE_TIMEOUT_MINUTES
    );
    // ポーリングは送信時点の関数が走り続けるため、待つ上限は最新値を参照で読む。
    const responseTimeoutMinutesRef = useRef(DEFAULT_CHAT_RESPONSE_TIMEOUT_MINUTES);

    // ファイル添付
    const [attachedFiles, setAttachedFiles] = useState<string[]>([]);

    // 行動選択肢（支援者向け）。最新の応答に付いた選択肢と、ユーザーの選択状態。
    // 永続化はしない（リロードで消える。設計 6.1 の v1 仕様）。
    const [actionChoices, setActionChoices] = useState<string[] | null>(null);
    const [selectedChoice, setSelectedChoice] = useState<string | null>(null);

    const currentSessionIdRef = useRef<string | null>(currentSessionId);
    // 新しい会話を始めるたびに進む印。番号の無い会話どうしを見分ける
    const conversationMarkRef = useRef(0);
    const markNewConversation = useCallback(() => { conversationMarkRef.current += 1; }, []);
    // 送信したときの会話を今も見ているか。番号の無い会話は、送信したときの印（mark）で見分ける
    const isConversationVisible = (sessionId: string | null, mark: number) => (
        sessionId
            ? currentSessionIdRef.current === sessionId
            : !currentSessionIdRef.current && conversationMarkRef.current === mark
    );
    const lastSubmitAttemptRef = useRef<LastSubmitAttempt | null>(null);
    // アンマウント後のポーリング継続・setState を止めるフラグ（04調査 中#3）。
    const disposedRef = useRef(false);

    useEffect(() => {
        disposedRef.current = false;
        return () => { disposedRef.current = true; };
    }, []);

    useEffect(() => {
        currentSessionIdRef.current = currentSessionId;
    }, [currentSessionId]);

    // モデル一覧を取得。モデル編集モーダルの保存後にも再取得する（refreshModels）。
    const refreshModels = useCallback(async () => {
        try {
            const res = await axios.get(`${backendUrl}/api/models`);
            if (res.data.models) {
                setModels(res.data.models);
            }
        } catch (error) {
            console.error('[useChat] /api/models fetch failed; model list stays empty:', error);
        }
    }, [backendUrl]);

    useEffect(() => {
        refreshModels();
    }, [refreshModels]);

    // 起動時にグローバル設定を読み、デフォルトプロバイダとプロバイダ別
    // デフォルトモデルを初期選択へ反映する（セッション復元の lastModel は
    // 会話を開いた時点で上書きされるため競合しない）。
    useEffect(() => {
        let cancelled = false;
        (async () => {
            const settings = await getGlobalSettings(backendUrl);
            if (cancelled || disposedRef.current) return;
            const dm = (settings.defaultModels || {}) as Record<string, string>;
            setDefaultModels(dm);
            setClaudeEffort(normalizeClaudeEffort(settings.claudeChatEffort));
            setAntigravityThinking(normalizeAntigravityThinking(settings.antigravityChatThinking));
            setRegenerateClaudeEffort(normalizeRegenerateClaudeEffort(settings.regenerateClaudeEffort));
            setRegenerateAntigravityThinking(normalizeAntigravityThinking(settings.regenerateAntigravityThinking));
            // 選べる段階はモデルごとに決まるため、読み込みでは形だけを整える（選択中モデルでの収め方は下の effect）。
            setMuseEffort(cleanMuseEffort(settings.museChatEffort));
            setRegenerateMuseEffort(cleanMuseEffort(settings.regenerateMuseEffort));
            setAntigravityStreamGuardLimit(
                normalizeAntigravityStreamGuardLimit(settings.antigravityStreamGuardLimit)
            );
            const timeoutMinutes = normalizeChatResponseTimeoutMinutes(settings.chatResponseTimeoutMinutes);
            setResponseTimeoutMinutes(timeoutMinutes);
            responseTimeoutMinutesRef.current = timeoutMinutes;
            const dp = settings.defaultProvider;
            if (isModelProvider(dp)) {
                setSelectedModelProvider(dp);
                if (dm[dp]) {
                    setSelectedModel(dm[dp]);
                }
            } else if (dm['antigravity']) {
                // デフォルトプロバイダ未設定でも、初期プロバイダ(antigravity)の
                // デフォルトモデルは反映する。
                setSelectedModel(dm['antigravity']);
            }
        })();
        return () => { cancelled = true; };
    }, [backendUrl]);

    const selectClaudeEffort = useCallback((effort: ClaudeEffort) => {
        const normalized = normalizeClaudeEffort(effort);
        setClaudeEffort(normalized);
        void updateGlobalSettings(backendUrl, { claudeChatEffort: normalized });
    }, [backendUrl]);

    const selectAntigravityThinking = useCallback((thinking: AntigravityThinking) => {
        const normalized = normalizeAntigravityThinking(thinking);
        setAntigravityThinking(normalized);
        void updateGlobalSettings(backendUrl, { antigravityChatThinking: normalized });
    }, [backendUrl]);

    const selectMuseEffort = useCallback((effort: MuseEffort) => {
        const normalized = cleanMuseEffort(effort);
        setMuseEffort(normalized);
        void updateGlobalSettings(backendUrl, { museChatEffort: normalized });
    }, [backendUrl]);

    // 選択中モデルで選べない Thinking レベルは Low へ落とす。
    // 保存値は触らない（他モデルへ戻したときに元のレベルへ戻れるようにする）。
    useEffect(() => {
        const levels = antigravityThinkingLevelsOf(models.find(m => m.id === selectedModel));
        if (levels.length > 0 && !levels.includes(antigravityThinking)) {
            setAntigravityThinking(normalizeAntigravityThinking(antigravityThinking, levels));
        }
    }, [models, selectedModel, antigravityThinking]);

    // 選択中モデルで選べない推論の深さは空（CLI 既定）へ落とす。
    // 保存値は触らない（他モデルへ戻したときに元の深さへ戻れるようにする）。
    useEffect(() => {
        const target = models.find(m => m.id === selectedModel);
        if (!target || modelProviderOf(target) !== 'muse' || museEffort === '') return;
        const normalized = normalizeMuseEffort(museEffort, museEffortsOf(target));
        if (normalized !== museEffort) {
            setMuseEffort(normalized);
        }
    }, [models, selectedModel, museEffort]);

    const selectAntigravityStreamGuardLimit = useCallback((limit: number) => {
        const normalized = normalizeAntigravityStreamGuardLimit(limit);
        setAntigravityStreamGuardLimit(normalized);
        void updateGlobalSettings(backendUrl, { antigravityStreamGuardLimit: normalized });
    }, [backendUrl]);

    const selectResponseTimeoutMinutes = useCallback((minutes: number) => {
        const normalized = normalizeChatResponseTimeoutMinutes(minutes);
        setResponseTimeoutMinutes(normalized);
        responseTimeoutMinutesRef.current = normalized;
        void updateGlobalSettings(backendUrl, { chatResponseTimeoutMinutes: normalized });
    }, [backendUrl]);

    useEffect(() => {
        if (models.length === 0) return;
        const current = models.find(m => m.id === selectedModel);
        const currentProvider = current ? modelProviderOf(current) : getModelProvider(selectedModel);
        if (currentProvider === selectedModelProvider) return;

        // プロバイダ別デフォルトモデルが設定されていればそれを優先し、
        // 無ければ従来どおり一覧の先頭モデルへフォールバックする。
        const preferredId = defaultModels[selectedModelProvider];
        const nextModel =
            (preferredId && models.find(m => m.id === preferredId && modelProviderOf(m) === selectedModelProvider)) ||
            models.find(m => modelProviderOf(m) === selectedModelProvider);
        if (nextModel) {
            setSelectedModel(nextModel.id);
        }
    }, [models, selectedModel, selectedModelProvider, defaultModels]);

    // provider選択と実モデル選択を同じイベント内で同期する。
    // effectだけに任せると、切替直後の送信が切替前モデルをpayloadへ載せる競合が起きる。
    const selectModelProvider = useCallback((provider: ModelProvider) => {
        setSelectedModelProvider(provider);
        const preferredId = defaultModels[provider];
        const nextModel =
            (preferredId && models.find(m => m.id === preferredId && modelProviderOf(m) === provider)) ||
            models.find(m => modelProviderOf(m) === provider);
        if (nextModel) {
            setSelectedModel(nextModel.id);
        }
    }, [models, defaultModels]);

    useEffect(() => {
        if (selectedModelProvider !== 'antigravity' && antigravityTempFileMode) {
            setAntigravityTempFileMode(false);
        }
    }, [selectedModelProvider, antigravityTempFileMode]);

    useEffect(() => {
        if (selectedModelProvider !== 'gemini' && geminiTempFileMode) {
            setGeminiTempFileMode(false);
        }
    }, [selectedModelProvider, geminiTempFileMode]);

    // セッション履歴のロード関数（再利用可能）
    const loadHistory = async (sessionId: string) => {
        try {
            const res = await axios.get(`${backendUrl}/api/chat/history/${sessionId}`);
            // アンマウント後の setState を防ぐ（遅延実行経由で呼ばれるため）。
            if (disposedRef.current) return;
            // fetch中・遅延実行（ジョブ完了1.5秒後の再読込等）の間に別セッションへ
            // 切り替わっていたら、閲覧中セッションの表示を他セッションの履歴で
            // 上書きしない（セッション混線ガード）。
            if (currentSessionIdRef.current !== sessionId) {
                console.log('[Frontend] loadHistory skipped: viewing session changed', { loaded: sessionId, visible: currentSessionIdRef.current });
                return;
            }
            if (res.data.messages) {
                setMessages(res.data.messages);
                setSummaries(res.data.summaries ?? []);
            }
        } catch (error) {
            console.error("Failed to load session history:", error);
        }
    };

    // セッション履歴の自動ロード
    useEffect(() => {
        setEditingState(null);
        // 選択肢は最新応答専用（別セッションへ持ち越さない）。
        setActionChoices(null);
        setSelectedChoice(null);
        // 自動ロードが無効、またはIDがない場合はスキップ
        if (disableAutoLoadHistory || !currentSessionId) return;
        loadHistory(currentSessionId);
    }, [currentSessionId, backendUrl, disableAutoLoadHistory]);

    // ジョブステータスをポーリングする関数
    // mode: 'append' = 新規メッセージとして追加（chat送信）
    //       'replace-last-agent' = 最後のagentメッセージを置換（regenerate）
    const pollJobStatus = async (
        jobId: string,
        mode: 'append' | 'replace-last-agent' = 'append',
        targetSessionId: string | null = currentSessionId,
        regenerating: boolean = mode === 'replace-last-agent',
        mark: number = conversationMarkRef.current
    ) => {
        setIsLoading(true); // ポーリング中はローディング状態にする
        waitingJobsRef.current.set(jobId, targetSessionId);
        if (regenerating) setRegeneratingSessionId(targetSessionId);
        const finishWaiting = () => {
            waitingJobsRef.current.delete(jobId);
            clearRegenerating(targetSessionId);
            setIsLoading(false);
        };
        // 応答の待ち時間。サーバー側の打ち切りを受け取れるよう少し長く待つ。
        const timeoutMinutes = responseTimeoutMinutesRef.current;
        const maxAttempts = Math.ceil((timeoutMinutes * 60 + CHAT_RESPONSE_TIMEOUT_GRACE_SECONDS) / CHAT_POLL_INTERVAL_SECONDS);
        let attempts = 0;

        const isTargetVisible = (finalSessionId?: string | null) => (
            isConversationVisible(targetSessionId, mark) ||
            (!!finalSessionId && currentSessionIdRef.current === finalSessionId)
        );

        const poll = async () => {
            // アンマウント後はポーリング・setState を止める（04調査 中#3）。
            if (disposedRef.current) return;
            if (attempts >= maxAttempts) {
                console.error('[Frontend] Job polling timeout');
                if (isTargetVisible()) {
                    setMessages(prev => [...prev, {
                        role: 'agent',
                        content: uiText(CHAT_VIEW_I18N_KEYS.errorTimeout).split('{{minutes}}').join(String(timeoutMinutes)),
                    }]);
                }
                finishWaiting();
                return;
            }

            try {
                const res = await axios.get(`${backendUrl}/api/chat/status/${jobId}`);
                const { status, result, error, errorType, sessionId: finalSessionId } = res.data;
                const finalSessionReplacesTarget = !!finalSessionId && !!targetSessionId && finalSessionId !== targetSessionId;

                // 別の画面で始めた要約に当たったときは、応答として扱わず要約の完了を待つ
                if (res.data.type === 'summarize' && targetSessionId) {
                    finishWaiting();
                    void pollSummaryJob(jobId, targetSessionId);
                    return;
                }
                // 既にあったジョブを待つ場合もあるため、再生成かどうかはジョブの種別に合わせる
                if (res.data.type === 'regenerate') {
                    setRegeneratingSessionId(targetSessionId);
                } else if (res.data.type) {
                    clearRegenerating(targetSessionId);
                }

                if (status === 'completed') {
                    const usedModelId = res.data.model || selectedModel;
                    const selectedModelInfo = models.find(m => m.id === usedModelId);
                    const usedModel = selectedModelInfo?.description || usedModelId || 'Default';
                    const { sessionTime } = res.data;
                    const shouldUpdateVisibleHistory = isTargetVisible(finalSessionId);

                    if (shouldUpdateVisibleHistory && mode === 'replace-last-agent') {
                        // 最後のagentメッセージを置換（regenerate用）。resultが空の場合は置換しない
                        if (result) {
                            setMessages(prev => {
                                const newMessages = [...prev];
                                for (let i = newMessages.length - 1; i >= 0; i--) {
                                    if (newMessages[i].role === 'agent') {
                                        newMessages[i] = { role: 'agent', content: result, model: usedModel, sessionTime, errorType };
                                        break;
                                    }
                                }
                                return newMessages;
                            });
                        }
                    } else if (shouldUpdateVisibleHistory) {
                        // 新規追加（通常チャット用）
                        setMessages(prev => [...prev, { role: 'agent', content: result, model: usedModel, sessionTime, errorType }]);
                    }

                    // セッション情報更新
                    if (shouldUpdateVisibleHistory && finalSessionId && (!targetSessionId || finalSessionReplacesTarget) && onSessionCreated) {
                        onSessionCreated(finalSessionId);
                        console.log('[Frontend] New session created:', finalSessionId);
                    }

                    // 履歴を再読み込み
                    if (shouldUpdateVisibleHistory && finalSessionId) {
                        setTimeout(() => loadHistory(finalSessionId), 1500);
                        onResponseCompleted?.(finalSessionId);
                    }

                    // 行動選択肢（支援者向け）。付いていれば最新応答の選択肢として差し替える。
                    if (shouldUpdateVisibleHistory) {
                        const choices = res.data.actionChoices;
                        setActionChoices(Array.isArray(choices) && choices.length > 0 ? choices : null);
                        setSelectedChoice(null);
                    } else {
                        onHiddenJobFinished?.();
                    }

                    finishWaiting();
                    return; // ポーリング終了
                } else if (status === 'error') {
                    console.error('[Frontend] Job failed:', error);
                    const persistedError = !!errorType && !!finalSessionId;
                    const targetVisible = isTargetVisible(finalSessionId);
                    if (targetVisible) {
                        // error は messageKey（i18nキー）または生文字列。
                        // catalog にキーがあれば表示言語へ解決し、無ければ元の文字列をそのまま出す。
                        const localizedError = resolveMessage(catalog ?? null, error, error);
                        if (persistedError) {
                            if (mode === 'replace-last-agent') {
                                // 再生成失敗は正本側で末尾エラーを一件へ整理済み。
                                // ローカル追加を行わず、正本を即時反映して二重表示を防ぐ。
                                await loadHistory(finalSessionId);
                            } else {
                                // 正本（履歴）と同じく文言キーのまま持つ。表示時に resolvePersistedChatMessage が
                                // 表示言語へ解決し、未サインイン等の判定にもキーをそのまま使える。
                                setMessages(prev => [...prev, {
                                    role: 'agent',
                                    content: error,
                                    model: res.data.model || selectedModel,
                                    errorType,
                                }]);
                            }
                        } else {
                            setMessages(prev => [...prev, { role: 'agent', content: `${uiText(CHAT_VIEW_I18N_KEYS.errorPrefix)} ${localizedError}` }]);
                        }
                    }
                    if (!targetVisible) {
                        onHiddenJobFinished?.();
                    } else if (persistedError && finalSessionId) {
                        if ((!targetSessionId || finalSessionReplacesTarget) && onSessionCreated) {
                            onSessionCreated(finalSessionId);
                        }
                        if (mode !== 'replace-last-agent') {
                            setTimeout(() => loadHistory(finalSessionId), 1500);
                        }
                    }
                    finishWaiting();
                    return; // ポーリング終了
                } else if (status === 'canceled') {
                    console.log('[Frontend] Job canceled:', jobId);
                    finishWaiting();
                    return;
                }

                // まだ処理中 → 間をおいて再ポーリング
                attempts++;
                setTimeout(poll, CHAT_POLL_INTERVAL_SECONDS * 1000);
            } catch (err: any) {
                if (err.response?.status === 404) {
                    console.warn('[Frontend] Job no longer exists:', jobId);
                    finishWaiting();
                    return;
                }
                console.error('[Frontend] Polling error:', err);
                attempts++;
                setTimeout(poll, CHAT_POLL_INTERVAL_SECONDS * 1000);
            }
        };

        poll();
    };

    // 要約ジョブの完了を待ち、会話を読み直して目印を出す
    const pollSummaryJob = async (jobId: string, sessionId: string) => {
        if (summaryJobsRef.current.has(jobId)) return;
        summaryJobsRef.current.add(jobId);
        waitingJobsRef.current.set(jobId, sessionId);
        setSummarizingSessionId(sessionId);
        const deadline = Date.now() + (responseTimeoutMinutesRef.current * 60 + CHAT_RESPONSE_TIMEOUT_GRACE_SECONDS) * 1000;
        let failure: string | null = uiText(CHAT_VIEW_I18N_KEYS.summaryTimeout);
        while (!disposedRef.current && Date.now() < deadline) {
            try {
                const res = await axios.get(`${backendUrl}/api/chat/status/${jobId}`);
                const { status, error } = res.data;
                if (status === 'completed' || status === 'canceled') {
                    failure = null;
                    if (status === 'completed') await loadHistory(sessionId);
                    break;
                }
                if (status === 'error') {
                    failure = `${uiText(CHAT_VIEW_I18N_KEYS.summaryFailed)}\n${resolveBackendError(catalog ?? null, error)}`;
                    break;
                }
            } catch (err: any) {
                // サーバーの再起動などでジョブが無くなった。会話を読み直して保存済みかどうかを映す
                if (err.response?.status === 404) {
                    failure = null;
                    await loadHistory(sessionId);
                    break;
                }
            }
            await new Promise(resolve => setTimeout(resolve, 2000));
        }
        summaryJobsRef.current.delete(jobId);
        waitingJobsRef.current.delete(jobId);
        if (disposedRef.current) return;
        setSummarizingSessionId(prev => (prev === sessionId ? null : prev));
        if (failure) void showAlert(failure);
    };

    const handleSummarize = async () => {
        if (isLoading || isSummarizing || !currentSessionId) return;
        const sessionId = currentSessionId;
        setSummarizingSessionId(sessionId);
        try {
            const res = await axios.post(`${backendUrl}/api/summarize`, {
                sessionId,
                model: selectedModel,
                claudeEffort,
                antigravityThinking,
                responseTimeoutMinutes,
            });
            void pollSummaryJob(res.data.jobId, sessionId);
        } catch (error: any) {
            setSummarizingSessionId(null);
            const reason = error.response?.data?.messageKey || error.response?.data?.error || error.message;
            void showAlert(`${uiText(CHAT_VIEW_I18N_KEYS.summaryFailed)}\n${resolveBackendError(catalog ?? null, reason)}`);
        }
    };

    const handleSend = async (overrideSsrpSettings?: any) => {
        // 行動選択肢を選択済みなら、入力空でも送信できる（選択肢だけの送信）。
        const choiceText = selectedChoice?.trim() ?? '';
        if (!input.trim() && attachedFiles.length === 0 && !choiceText) return;
        if (isLoading || isSummarizing) return;

        // 選択肢＋チャット入力の合成（設計 6.2）: 両方あれば「選択肢 改行 入力」で両方送る。
        const typedText = input;
        const rawUserMsg = choiceText
            ? (typedText.trim() ? `${choiceText}\n${typedText}` : choiceText)
            : typedText;
        setInput('');
        // 選択肢は送信した時点で畳む（次の応答の選択肢に置き換わる）。
        setActionChoices(null);
        setSelectedChoice(null);

        // SSRP設定の注入処理
        const activeSsrpSettings = overrideSsrpSettings || ssrpSettings;
        const mark = conversationMarkRef.current;

        const promptToProcess = rawUserMsg;

        // UI表示用
        const attachmentLabel = localizedChatViewText(settings.uiLanguage, CHAT_VIEW_LOCALIZED_TEXT.attachmentLabel);
        const displayMsg = attachedFiles.length > 0
            ? `${rawUserMsg}\n\n📎 ${attachmentLabel}: ${attachedFiles.map(f => f.split('/').pop()).join(', ')}`
            : rawUserMsg;

        // 送信直後の吹き出し。受け付けの応答で、送信・保存される本文（置換設定を当てた後）へ差し替える
        const pendingUserMessage: Message = { role: 'user', content: displayMsg };
        setMessages(prev => [...prev, pendingUserMessage]);
        setIsLoading(true);

        try {
            // 添付ファイルを展開
            const attachedContexts: string[] = [];
            for (const filePath of attachedFiles) {
                try {
                    const res = await axios.get(`${backendUrl}/api/content`, {
                        params: { path: filePath }
                    });
                    attachedContexts.push(`[FILE_CONTEXT path="${filePath}"]\n${res.data.content}\n[/FILE_CONTEXT]`);
                } catch (error) {
                    console.error(`Failed to load attached file: ${filePath}`);
                }
            }

            setAttachedFiles([]);

            // 結合
            const finalMessage = attachedContexts.length > 0
                ? `${attachedContexts.join('\n\n')}\n\n${promptToProcess}`
                : promptToProcess;

            // ジョブ送信（ジョブキュー方式）
            const submitPayload: ChatSubmitPayload = {
                message: finalMessage,
                model: selectedModel,
                sessionId: currentSessionId,
                temperature: settings.temperature,
                directiveMode: activeSsrpSettings?.directiveMode || 'C',
                ssrpSettings: activeSsrpSettings,
                antigravityTempFileMode,
                geminiTempFileMode,
                claudeEffort,
                antigravityThinking,
                museEffort,
                antigravityMaxStreamCalls: antigravityStreamGuardLimit,
                responseTimeoutMinutes,
                enableResponseBackup: settings.enableResponseBackup,
            };
            lastSubmitAttemptRef.current = { payload: submitPayload, displayMessage: displayMsg };

            const res = await axios.post(`${backendUrl}/api/chat/submit`, submitPayload);

            const { jobId, userMessage } = res.data;
            console.log('[Frontend] Job submitted:', jobId);

            // {{char}} などを置き換えた本文が返ったら、送信直後の吹き出しをすぐ差し替える
            //（添付ファイル付きは本文に FILE_CONTEXT を含み、履歴を読み直したときと同じ見え方になる）
            if (typeof userMessage === 'string' && userMessage !== '' && userMessage !== finalMessage) {
                setMessages(prev => prev.map(m => (m === pendingUserMessage ? { ...m, content: userMessage } : m)));
                // 送信失敗時のやり直しは吹き出しの本文で送った文を見分けるため、覚えている本文も合わせる
                lastSubmitAttemptRef.current = { payload: submitPayload, displayMessage: userMessage };
            }

            // ポーリング開始
            pollJobStatus(jobId, 'append', currentSessionId, false, mark);

        } catch (error: any) {
            // 409: 同セッション処理中 → 既存ジョブにアタッチしてポーリング
            if (error.response?.status === 409 && error.response.data?.existingJobId) {
                console.log('[Frontend] Already processing, attaching to existing job:', error.response.data.existingJobId);
                pollJobStatus(error.response.data.existingJobId, 'append', currentSessionId, false, mark);
                return;
            }
            console.error(error);
            const errMsg = error.response?.data?.error || error.message || uiText(CHAT_VIEW_I18N_KEYS.errorGeneric);
            if (isConversationVisible(currentSessionId, mark)) {
                setMessages(prev => [...prev, { role: 'agent', content: `${uiText(CHAT_VIEW_I18N_KEYS.errorPrefix)} ${errMsg}` }]);
            }
            setIsLoading(false);
        }
    };

    const handleStop = async () => {
        // 開いている会話のチャットだけを止める。別の会話の応答を待ったまま移ってきたときは、
        // 開いている会話のジョブが無いため、待っているものを止める。画像生成と読み上げは止めない。
        const waiting = Array.from(waitingJobsRef.current);
        const own = waiting.filter(([, sessionId]) => sessionId === currentSessionId);
        await Promise.all((own.length > 0 ? own : waiting).map(async ([jobId]) => {
            try {
                await cancelJob(backendUrl, jobId);
            } catch (error: any) {
                // 409: 既に終わっている
                if (error.response?.status !== 409) console.error('Failed to cancel chat job', error);
            }
        }));
    };

    const handleRegenerate = async () => {
        if (isLoading || isSummarizing) return;

        if (!currentSessionId) {
            const retryAttempt = lastSubmitAttemptRef.current;
            if (!retryAttempt) return;

            const canRetryVisibleError = messages.some((msg, index) => (
                index === messages.length - 1 &&
                isLocalErrorMessage(msg) &&
                messages[index - 1]?.role === 'user' &&
                messages[index - 1]?.content === retryAttempt.displayMessage
            ));
            if (!canRetryVisibleError) return;
            const mark = conversationMarkRef.current;

            setMessages(prev => (
                prev.length > 0 && isLocalErrorMessage(prev[prev.length - 1])
                    ? prev.slice(0, -1)
                    : prev
            ));
            setIsLoading(true);

            try {
                const res = await axios.post(`${backendUrl}/api/chat/submit`, retryAttempt.payload);
                const { jobId } = res.data;
                console.log('[Frontend] Retry job submitted:', jobId);
                pollJobStatus(jobId, 'append', retryAttempt.payload.sessionId, false, mark);
            } catch (error: any) {
                if (error.response?.status === 409 && error.response.data?.existingJobId) {
                    console.log('[Frontend] Already processing, attaching to existing job:', error.response.data.existingJobId);
                    pollJobStatus(error.response.data.existingJobId, 'append', retryAttempt.payload.sessionId, false, mark);
                    return;
                }
                console.error('[Frontend] Retry failed:', error);
                const errMsg = error.response?.data?.error || error.message || uiText(CHAT_VIEW_I18N_KEYS.errorGeneric);
                if (isConversationVisible(retryAttempt.payload.sessionId, mark)) {
                    setMessages(prev => [...prev, { role: 'agent', content: `${uiText(CHAT_VIEW_I18N_KEYS.errorPrefix)} ${errMsg}` }]);
                }
                setIsLoading(false);
            }
            return;
        }

        await submitRegenerate(currentSessionId);
    };

    // 別モデル指定の再生成。セッションが無い（ローカルエラーの再送）状態では対象外。
    // プロバイダ跨ぎ可。詳細指定（options）があれば、そのプロバイダの再生成用保持値として
    // 保存してから使い、無ければ保持値（未保持なら一番低いレベル）を使う。
    const handleRegenerateWithModel = async (modelId: string, options?: RegenerateModelOptions) => {
        if (isLoading || isSummarizing || !currentSessionId) return;
        const trimmed = modelId.trim();
        if (!trimmed) return;
        const target = models.find(m => m.id === trimmed);
        const provider = target ? modelProviderOf(target) : getModelProvider(trimmed);
        let effort: ClaudeEffort = regenerateClaudeEffort;
        let thinking: AntigravityThinking = regenerateAntigravityThinking;
        // そのモデルで選べる段階に収める（未保持・段階に無いときは一番低い段階）。
        const museEfforts = museEffortsOf(target);
        let museEffortValue: MuseEffort = normalizeRegenerateMuseEffort(regenerateMuseEffort, museEfforts);
        if (provider === 'muse' && options?.museEffort !== undefined) {
            const normalized = normalizeRegenerateMuseEffort(options.museEffort, museEfforts);
            museEffortValue = normalized;
            setRegenerateMuseEffort(normalized);
            void updateGlobalSettings(backendUrl, { regenerateMuseEffort: normalized });
        }
        if (provider === 'claude' && options?.claudeEffort !== undefined) {
            const normalized = normalizeRegenerateClaudeEffort(options.claudeEffort);
            effort = normalized;
            setRegenerateClaudeEffort(normalized);
            void updateGlobalSettings(backendUrl, { regenerateClaudeEffort: normalized });
        }
        if (provider === 'antigravity' && options?.antigravityThinking !== undefined) {
            const normalized = normalizeAntigravityThinking(options.antigravityThinking);
            thinking = normalized;
            setRegenerateAntigravityThinking(normalized);
            void updateGlobalSettings(backendUrl, { regenerateAntigravityThinking: normalized });
        }
        // そのモデルで選べない Thinking レベルは Low へ落とす（保存値は触らない）。
        const levels = antigravityThinkingLevelsOf(target);
        if (levels.length > 0) {
            thinking = normalizeAntigravityThinking(thinking, levels);
        }
        await submitRegenerate(currentSessionId, trimmed, { claudeEffort: effort, antigravityThinking: thinking, museEffort: museEffortValue });
    };

    // 再生成ジョブの投入。overrideModel が空なら前回モデル（サーバ側で補完）を使う。
    // overrides は別モデル再生成時の Effort / Thinking。無ければ通常チャットの値を送る。
    const submitRegenerate = async (
        sessionId: string,
        overrideModel?: string,
        overrides?: { claudeEffort: ClaudeEffort; antigravityThinking: AntigravityThinking; museEffort: MuseEffort },
    ) => {
        setRegeneratingSessionId(sessionId);
        try {
            const res = await axios.post(`${backendUrl}/api/regenerate`, {
                sessionId,
                model: overrideModel || undefined,
                temperature: settings.temperature,
                ssrpSettings: ssrpSettings || undefined,
                antigravityTempFileMode,
                geminiTempFileMode,
                claudeEffort: overrides?.claudeEffort ?? claudeEffort,
                antigravityThinking: overrides?.antigravityThinking ?? antigravityThinking,
                museEffort: overrides?.museEffort ?? museEffort,
                antigravityMaxStreamCalls: antigravityStreamGuardLimit,
                responseTimeoutMinutes,
                enableResponseBackup: settings.enableResponseBackup,
            });

            const { jobId } = res.data;
            console.log('[Frontend] Regenerate job submitted:', jobId);

            // ポーリング開始（最後のagentメッセージを置換）
            pollJobStatus(jobId, 'replace-last-agent', sessionId);
        } catch (error: any) {
            // 409: 同セッション処理中 → 既存ジョブにアタッチしてポーリング
            if (error.response?.status === 409 && error.response.data?.existingJobId) {
                console.log('[Frontend] Already processing, attaching to existing job:', error.response.data.existingJobId);
                pollJobStatus(error.response.data.existingJobId, 'replace-last-agent', sessionId);
                return;
            }
            clearRegenerating(sessionId);
            console.error('[Frontend] Regenerate failed:', error);
            const errMsg = error.response?.data?.error || error.message || uiText(CHAT_VIEW_I18N_KEYS.errorGeneric);
            if (currentSessionIdRef.current === sessionId) {
                setMessages(prev => [...prev, { role: 'agent', content: `${uiText(CHAT_VIEW_I18N_KEYS.errorPrefix)} ${errMsg}` }]);
            }
        }
    };

    const handleSaveEdit = async () => {
        if (!editingState || !currentSessionId) return;

        try {
            const targetMessage = messages.find(m => m.id === editingState.messageId);
            if (!targetMessage) return;

            const newContent = replaceTurnContent(targetMessage.content, editingState.turnIndex, editingState.content);
            // 自分の発言を空にすると、作り直すときに送る内容が無くなるため保存しない
            if (targetMessage.role === 'user' && !newContent.trim()) return;

            await axios.post(`${backendUrl}/api/chat/history/update`, {
                sessionId: currentSessionId,
                messageId: editingState.messageId,
                content: newContent
            });

            setMessages(prev => prev.map(m =>
                m.id === editingState.messageId
                    ? { ...m, content: newContent }
                    : m
            ));

            setEditingState(null);

        } catch (error: any) {
            console.error('Failed to update message:', error);
            const errMsg = error.response?.data?.error || error.message || uiText(CHAT_VIEW_I18N_KEYS.errorUnknown);
            void showAlert(`${uiText(CHAT_VIEW_I18N_KEYS.saveFailedPrefix)}: ${errMsg}`);
        }
    };

    return {
        messages,
        setMessages,
        input,
        setInput,
        isLoading,
        editingState,
        setEditingState,
        models,
        refreshModels,
        selectedModel,
        setSelectedModel,
        selectedModelProvider,
        setSelectedModelProvider: selectModelProvider,
        antigravityTempFileMode,
        setAntigravityTempFileMode,
        geminiTempFileMode,
        setGeminiTempFileMode,
        claudeEffort,
        selectClaudeEffort,
        antigravityThinking,
        selectAntigravityThinking,
        museEffort,
        selectMuseEffort,
        antigravityStreamGuardLimit,
        selectAntigravityStreamGuardLimit,
        responseTimeoutMinutes,
        selectResponseTimeoutMinutes,
        attachedFiles,
        setAttachedFiles,
        actionChoices,
        selectedChoice,
        setSelectedChoice,
        handleSend,
        handleStop,
        handleRegenerate,
        handleRegenerateWithModel,
        regenerateClaudeEffort,
        regenerateAntigravityThinking,
        regenerateMuseEffort,
        handleSaveEdit,
        summaries,
        setSummaries,
        isSummarizing,
        isRegenerating,
        handleSummarize,
        pollSummaryJob,
        markNewConversation,
        pollJobStatus, // ポーリング関数をエクスポート
        loadHistory // 履歴読み込み関数もエクスポート（ジョブ完了後に使用）
    };
};
