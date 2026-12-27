/**
 * MessageList.tsx - メッセージ一覧表示コンポーネント
 * 
 * チャットの履歴を表示するコンポーネント。
 * - ユーザー/エージェントのメッセージ表示
 * - 添付ファイル/参照ファイルの展開表示
 * - メッセージ編集UI
 * - リッチなUI表現（吹き出し、アイコン等）
 */

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { useDeferredAlign } from './useDeferredAlign';
import { resolveAttachmentTurn } from './attachmentTurn';
import type { Settings as SettingsType } from '../../types/Settings';
import { parseMultiCharacterResponse } from '../../lib/multiCharacterParser';
import { splitLinesIntoSegments, type TurnSegment } from '../../lib/imageMarkdownLine';
import type { Message, Model, ModelProvider, RegenerateModelOptions } from '../../hooks/useChat';
import { modelDisplayLabel, modelProviderOf } from '../../hooks/useChat';
import {
    REGENERATE_CLAUDE_EFFORT_VALUES,
    normalizeRegenerateClaudeEffort,
    type RegenerateClaudeEffort,
} from '../../constants/claude';
import {
    museEffortsOf,
    normalizeRegenerateMuseEffort,
    type MuseEffort,
} from '../../constants/muse';
import { providerOptions as buildProviderOptions } from '../../constants/providers';
import {
    antigravityThinkingLevelsOf,
    normalizeAntigravityThinking,
    type AntigravityThinking,
} from '../../constants/antigravity';
import { Edit2, RefreshCw, Palette, Loader2, FileText, X, ImageIcon, Clock, Trash2, Play, Square, Volume2, Music, Eraser } from 'lucide-react';
import { useTTSReading, ttsHasFinalAudio, ttsFinalAudioDuration, ttsTurnActiveKey, ttsMessageActiveKey } from './useTTSReading';
import { ConfirmDialog } from '../ConfirmDialog';
import type { TTSPlaylistEntry } from './useTTSReading';
import { getTTSConfig } from '../../api/tts';
import type { TTSAudioIndex, TTSPresetVoiceDesignV5 } from '../../api/tts';
import { stripTTSTags } from './ttsMarkup';
import type { TTSNotice } from './useTTSReading';
import axiosLib from '../../lib/axios';
import { generateFromChat, getAllImageAttachments, getImageUrl, releaseSessionImages, resolveAuthedImageUrl, deleteImageAttachment, getComfyUIConfig, testComfyUIConnection, getApiServiceBalance, getImageAnalysisStatus, deleteImageAnalysis, imageAnalysisTurnKey } from '../../api/comfyui';
import type { ApiServiceId, ImageAnalysisStatus, ImageBackend } from '../../api/comfyui';
import type { ImageAttachment } from '../../api/comfyui';
import { SoundEffectsSummary } from '../comfyui/apiservice/SoundEffectsSummary';
import { FEATURE_ACTION_CHOICE, isFeatureEnabled } from '../../constants/features';
import { Toast, useToast } from '../common/Toast';
import { resolveBackendError, resolveMessage, type I18NCatalog } from '../../api/i18n';
import {
    ANTIGRAVITY_THINKING_I18N_KEY_BY_VALUE,
    CHAT_INPUT_I18N_KEYS,
    CHAT_INPUT_TEXT_FALLBACK_JA,
    CLAUDE_EFFORT_I18N_KEY_BY_VALUE,
    MUSE_EFFORT_I18N_KEY_BY_VALUE,
    COMMON_I18N_KEYS,
    COMMON_TEXT_FALLBACK_JA,
    MESSAGE_LIST_I18N_KEYS,
    MESSAGE_LIST_TEXT_FALLBACK_JA,
    CHAT_VIEW_I18N_KEYS,
    CHAT_VIEW_TEXT_FALLBACK_JA,
} from '../../constants/i18n';
import { resolvePersistedChatMessage } from './messageError';
import {
    buildCharacterImageDirectoryMap,
    resolveCharacterImageDirectory,
} from './characterImagePath';
import {
    buildCharacterIconUrlMap,
    resolveCharacterIconUrl,
    type CharacterIconUrlsByDirectory,
} from './characterIconUrls';
import { authFetch } from '../../lib/authFetch';
import { CHARACTER_IMAGES_UPDATED_EVENT } from '../../lib/characterImageEvents';
import { IMAGE_MODEL_CHANGED_EVENT } from '../../lib/imageModelEvents';

interface MessageListProps {
    messages: Message[];
    /** セッション画面が表示中か（既定は表示中）。隠れている間に来た位置合わせは、表示されたときに行う */
    active?: boolean;
    settings: SettingsType;
    editingState: {
        messageId: string;
        turnIndex: number;
        content: string;
    } | null;
    onEditStart: (msgId: string, turnIndex: number, content: string) => void;
    onEditCancel: () => void;
    onEditSave: () => void;
    onEditChange: (content: string) => void;
    onRegenerate: () => void;
    /** 指定モデルで再生成（プロバイダ跨ぎ可。options は詳細指定時の Effort / Thinking） */
    onRegenerateWithModel: (modelId: string, options?: RegenerateModelOptions) => void;
    /** 再生成用に保持している Claude effort（詳細指定の初期値） */
    regenerateClaudeEffort: RegenerateClaudeEffort;
    /** 再生成用に保持している Antigravity Thinking（詳細指定の初期値） */
    regenerateAntigravityThinking: AntigravityThinking;
    /** 再生成用に保持している Muse Code の推論の深さ（詳細指定の初期値） */
    regenerateMuseEffort: MuseEffort;
    /** Muse Code 未サインインのエラー吹き出しからサインインの小窓を開く（親が持つ） */
    onOpenMuseLogin?: () => void;
    models: Model[];
    selectedModel: string;
    selectedModelProvider: ModelProvider;
    isLoading: boolean;
    /** 開いている会話の応答を作り直している最中か */
    isRegenerating?: boolean;
    backendUrl?: string;
    sessionId?: string;
    /** セッションで選択中のキャラクター設定ファイルパス。画像の物理保存先解決に使う。 */
    characterPaths?: string[];
    onActiveBackgroundChange?: (url: string | null) => void;
    /** 要約した位置の目印。index は要約に含めた最後の発言の位置 */
    summaryMarker?: { index: number; label: string; editNote: string; onOpen: () => void } | null;
    /** 会話の要約中。作り直しの操作を隠す */
    isSummarizing?: boolean;
    uiCatalog?: I18NCatalog | null;
    // backend の tier gate（機能フラグ）。Chat が一度だけ取得して配布する
    //（再マウントのたびの /api/system/health 取得をやめる。04調査 中#4）。
    enabledFeatures?: Record<string, boolean> | null;
    // 行動選択肢（支援者向け）。最新応答の選択肢と選択状態（useChat が管理）。
    actionChoices?: string[] | null;
    selectedChoice?: string | null;
    onSelectChoice?: (choice: string | null) => void;
    // 画像生成（支援者向け）。Tier充足かつ ComfyUI 実体連携済みのときのみ true（Chat が判定）。
    imageGenEnabled?: boolean;
    // 画像生成方式（ComfyUI / API）の選択。クイック設定の切替タブから受け取り、変わったら
    // AI 分析結果の保持状況を取り直す（破棄ボタンが今の方式の保持を見るため）。未取得は null。
    imageBackend?: ImageBackend | null;
    // TTS 読み上げ（支援者向け）。Tier充足かつ TTS 実体連携済みのときのみ true（Chat が判定）。
    ttsEnabled?: boolean;
    // 読み上げ開始時に同梱する会話設定側VoiceDesign（キーはキャラクター名。Chat が現セッション設定から供給）。
    getTTSPresetVoiceDesign?: () => Record<string, { mode: 'append' | 'replace'; text: string }> | undefined;
    // 同じく同梱する、v5 のモデル用の会話設定側の声の説明（キーはキャラクター名）。
    getTTSPresetVoiceDesignV5?: () => Record<string, TTSPresetVoiceDesignV5> | undefined;
    // 文体指示の対応絵文字一覧（Chat が起動時に取得して配布）。表示から常時除去する。
    ttsEmojiList?: string[];
    // v5 のモデル用の範囲を囲むタグの名前の一覧（同じく Chat が配布）。表示から常時除去する。
    ttsTagList?: string[];
    // 自動画像生成の対象外キャラクター名（TURN の character 名）。Chat が現セッション設定から供給。
    getAutoImageExcludedCharacters?: () => ReadonlySet<string>;
}

/**
 * 認証付き生成画像コンポーネント
 * /api/comfyui/images/* は公開ビルドで Bearer 認証必須のため、<img src> の
 * ブラウザ直接GET（Authorizationヘッダなし）では 401 になり表示できない。
 * axios（認証インターセプタ）で blob を取得し objectURL で表示する。
 * lazy を付けると、会話の表示範囲に近づくまで取得しない（取得した後は離れても残す）。
 */
const AuthImg: React.FC<{
    backendUrl: string;
    sessionId: string;
    filename: string;
    alt: string;
    className?: string;
    onClick?: (e: React.MouseEvent<HTMLImageElement>) => void;
    lazy?: boolean;
}> = ({ backendUrl, sessionId, filename, alt, className, onClick, lazy = false }) => {
    const [src, setSrc] = useState<string | null>(null);
    const [isNear, setIsNear] = useState(!lazy || typeof IntersectionObserver === 'undefined');
    const placeholderRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const placeholder = placeholderRef.current;
        if (isNear || !placeholder) return;
        // 上下それぞれ、表示範囲 1 つ分まで近づいたら取得する
        const observer = new IntersectionObserver(
            entries => { if (entries.some(entry => entry.isIntersecting)) setIsNear(true); },
            { root: placeholder.closest(`[${MESSAGE_SCROLL_ATTRIBUTE}]`), rootMargin: '100% 0px' }
        );
        observer.observe(placeholder);
        return () => observer.disconnect();
    }, [isNear]);
    useEffect(() => {
        if (!isNear) return;
        let canceled = false;
        resolveAuthedImageUrl(backendUrl, sessionId, filename)
            .then(url => { if (!canceled) setSrc(url); })
            .catch(() => { /* 取得失敗時はプレースホルダのまま */ });
        return () => { canceled = true; };
    }, [backendUrl, sessionId, filename, isNear]);
    if (!src) {
        return <div ref={placeholderRef} className={`${className || ''} bg-surface animate-pulse`} role="img" aria-label={alt} />;
    }
    return <img src={src} alt={alt} className={className} onClick={onClick} />;
};

/**
 * 本文の画像記法行（![alt](URL)）を表示する外部画像。
 * 認証は不要なので通常の <img> で読む。読み込み失敗は親へ伝え、親が表示対象から外す
 * （枠も alt 文字も残さない）。referrerPolicy で外部サイトへアプリの URL を送らない。
 */
const ExternalImage: React.FC<{
    url: string;
    alt: string;
    className?: string;
    onClick?: () => void;
    onLoadFailed: () => void;
}> = ({ url, alt, className, onClick, onLoadFailed }) => (
    <img
        src={url}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        className={className}
        onClick={onClick}
        onError={onLoadFailed}
    />
);

/**
 * キャラクターアイコンのフォールバックロジック付きコンポーネント
 * 心情画像→default画像→非表示の順でフォールバック
 * size: 表示サイズ（px）
 */
const CharacterIconWithFallback: React.FC<{
    iconUrl: string;
    defaultIconUrl: string | null;
    characterName: string;
    emotion: string;
    size?: number;  // px単位のサイズ
    /** 心情名の表示を呼び出し側から抑止する（バブル左配置では出さない） */
    hideEmotionBadge?: boolean;
}> = ({ iconUrl, defaultIconUrl, characterName, emotion, size = 40, hideEmotionBadge = false }) => {
    const [currentUrl, setCurrentUrl] = useState(iconUrl);
    const [errorCount, setErrorCount] = useState(0);
    const [isHidden, setIsHidden] = useState(false);

    // iconUrlが変わったらリセット
    useEffect(() => {
        setCurrentUrl(iconUrl);
        setErrorCount(0);
        setIsHidden(false);
    }, [iconUrl]);

    const handleError = () => {
        if (errorCount === 0 && defaultIconUrl) {
            // 1回目のエラー: defaultへフォールバック
            setCurrentUrl(defaultIconUrl);
            setErrorCount(1);
        } else {
            // defaultもない、または2回目のエラー: アイコン非表示
            setIsHidden(true);
        }
    };

    if (isHidden) {
        return null;
    }

    // サイズに応じたスタイル
    const isSmall = size <= 40;
    const baseStyles = isSmall
        ? 'rounded-full border-2 border-line-strong bg-surface'
        : 'rounded-lg border-2 border-line-strong bg-surface';

    // バッジスタイル（サイズに応じて調整）。アイコンの右隣に置くため位置指定は持たせない。
    const getBadgeStyles = () => {
        if (size <= 100) return 'text-xs bg-panel/90 px-1 py-0.5 rounded text-fg-muted border border-line-strong';
        if (size <= 200) return 'text-xs bg-panel/90 px-1.5 py-0.5 rounded text-fg-muted border border-line-strong';
        return 'text-sm bg-panel/90 px-2 py-1 rounded text-fg border border-line-strong';
    };

    // 心情バッジはアイコンの右隣、下端に揃えて出す。
    // アイコン小（40px以下）では文字が窮屈になるため出さない。
    const showEmotionBadge = emotion !== 'default' && !isSmall && !hideEmotionBadge;

    return (
        <div className="flex items-end gap-1.5 group/icon">
            <img
                src={currentUrl}
                alt={`${characterName} - ${emotion}`}
                className={`object-cover shrink-0 ${baseStyles}`}
                style={{ width: `${size}px`, height: `${size}px` }}
                onError={handleError}
            />
            {/* 心情のバッジ */}
            {showEmotionBadge && (
                <span className={`whitespace-nowrap ${getBadgeStyles()}`}>
                    {emotion}
                </span>
            )}
        </div>
    );
};

/**
 * メッセージ解析: ファイル参照とテキストを分離、ディレクティブを除去
 * （純関数。結果はMessageItem内でuseMemoによりキャッシュされる）
 */
const parseMessage = (content: string | null | undefined) => {
    const safeContent = typeof content === 'string' ? content : '';
    let currentContent = safeContent.replace(/\\n/g, '\n');
    const files: { fileName: string, filePath: string, content: string }[] = [];

    const newRegex = /\[FILE_CONTEXT path="([^"]+)"\]\n([\s\S]*?)\n\[\/FILE_CONTEXT\]/g;
    const oldRegex = /(?:^|\n)(?:以下のファイルを参照してください:\n+)?--- ([^\n]+) ---\n([\s\S]*?)\n---(?:\n|$)/g;
    const combinedRegex = new RegExp(newRegex.source + '|' + oldRegex.source, 'g');

    let text = currentContent.replace(combinedRegex, (_match, p1, p2, p3, p4) => {
        const filePath = p1 || p3;
        const fileContent = p2 || p4;
        if (filePath && fileContent) {
            const fileName = filePath.split(/[/\\]/).pop() || filePath;
            files.push({ fileName, filePath, content: fileContent });
        }
        return '';
    }).trim();

    // ディレクティブパターンを除去（表示時にユーザーに見せない）
    const directivePatterns = [
        // 時刻ディレクティブ（新形式: [CurrentDateTime]タグとその説明文）
        /\[CurrentDateTime\][\s\S]*?\[\/CurrentDateTime\]\nCurrentDateTime[\s\S]*?---\s*\n\n/g,
        // 時刻ディレクティブ（新形式: 別パターン - 行末の違いに対応）
        /\[CurrentDateTime\][\s\S]*?\[\/CurrentDateTime\]\n[\s\S]*?禁止されています。\n[\s\S]*?です。\s*\n\n---\s*\n\n/g,
        // 時刻ディレクティブ（新形式: シンプルなパターン - 説明文なしの場合もカバー）
        /\[CurrentDateTime\][^\[]*\[\/CurrentDateTime\]\n[^\[]*?(?:---\s*\n\n|\n\n)/g,
        // 時刻ディレクティブ（旧形式）
        /【重要：現在時刻情報】[\s\S]*?---\s*\n\n/g,
        // 好感度/パラメータディレクティブ
        /【重要：キャラクター感情パラメータ】[\s\S]*?---\s*\n\n/g,
        // 方式Bディレクティブ（新）
        /【ロールプレイ設定ファイル参照】[\s\S]*?設定を混同せず[^。]*。\s*\n\n/g,
        // 方式Bディレクティブ（旧）
        /【キャラクター\/シチュエーション設定ファイル参照】[\s\S]*?設定を混同せず[^。]*。\s*\n\n/g,
        // 複数キャラクター設定ブロック（方式A）
        /【複数キャラクター設定[^】]*】[\s\S]*?設定を混同せず[^。]*。\s*---\s*\n\n/g,
        // シチュエーション設定ブロック（方式A）
        /【シチュエーション設定】[\s\S]*?---\s*\n\n/g,
        // SSRP用: ロールプレイ定義
        /【以下はロールプレイの定義です[^】]*】[\s\S]*?---\s*\n\n/g,
        // SSRP用: 各セクション
        /【世界観設定】[\s\S]*?---\s*\n\n/g,
        /【舞台設定】[\s\S]*?---\s*\n\n/g,
        /【登場キャラクター設定】[\s\S]*?---\s*\n\n/g,
        /【ユーザー設定】[\s\S]*?---\s*\n\n/g,
        // SSRP用: 新形式パラメータブロック（XMLタグ形式）
        /<キャラクター別パラメータ情報>[\s\S]*?<\/キャラクター別パラメータ情報>\s*\n*/g,
        // SSRP用: 旧形式パラメータブロック（後方互換）
        /\[キャラクター別パラメータ情報\][\s\S]*?---\s*\n*/g,
    ];

    for (const pattern of directivePatterns) {
        text = text.replace(pattern, '');
    }

    return { files, text: text.trim() };
};

// キャラクターアイコンURLの決定は characterIconUrls.ts に集約する。
// チャット側で拡張子とキャッシュ更新を独自に組み立てると、
// 会話設定で差し替えた画像が反映されないため。

/**
 * 常に最新の関数を呼ぶ安定参照ラッパー（useEventCallbackパターン）
 * React.memo化した子に渡すコールバックの参照を固定するために使う
 */
function useStableCallback<T extends (...args: any[]) => any>(fn: T): T {
    const ref = useRef(fn);
    useEffect(() => {
        ref.current = fn;
    });
    return useCallback(((...args: any[]) => ref.current(...args)) as T, []);
}

// 会話のスクロールする入れ物に付ける印（中の画像が、近づいたかどうかを測る基準に使う）
const MESSAGE_SCROLL_ATTRIBUTE = 'data-message-scroll';

// 一覧が渡されないときの既定値。毎回新しい配列を作ると、中身が同じでも吹き出しを描き直してしまう
const NO_ITEMS: string[] = [];

// 背景画像の判定に使う、バブルの並びと、どのバブルにどの画像が付くかの控え
interface BackgroundLayout {
    /** DOM順の全バブル要素（遡りは画面外のバブルも対象にするため全量を持つ） */
    turnEls: HTMLElement[];
    indexesByTurnKey: Map<string, number[]>;
    attachmentsByTurnKey: Map<string, ImageAttachment[]>;
}

function buildBackgroundLayout(container: HTMLElement, imageAttachments: Record<string, ImageAttachment[]>, messages: Message[]): BackgroundLayout {
    const turnEls = Array.from(container.querySelectorAll<HTMLElement>('[data-turn-key]'));
    const indexesByTurnKey = new Map<string, number[]>();
    const turnElsByMsg = new Map<string, HTMLElement[]>();
    turnEls.forEach((el, i) => {
        const { turnKey, msgId } = el.dataset;
        if (turnKey) indexesByTurnKey.set(turnKey, [...(indexesByTurnKey.get(turnKey) ?? []), i]);
        if (msgId) turnElsByMsg.set(msgId, [...(turnElsByMsg.get(msgId) ?? []), el]);
    });
    // 添付をバブルへ解決（縮小表示側と同じ判定を使う）
    const attachmentsByTurnKey = new Map<string, ImageAttachment[]>();
    for (const [msgId, atts] of Object.entries(imageAttachments)) {
        const els = turnElsByMsg.get(msgId);
        if (!els || els.length === 0) continue;
        const turns = els.map(el => ({ turnId: el.dataset.turnId, index: Number(el.dataset.turnIndex) }));
        const timestamp = messages.find(m => m.id === msgId)?.timestamp;
        for (const att of atts) {
            const resolved = resolveAttachmentTurn(att, turns, timestamp);
            if (resolved === null) continue;
            const target = resolved === 'last' ? els[els.length - 1] : els[turns.findIndex(turn => turn.index === resolved)];
            const key = target.dataset.turnKey;
            if (!key) continue;
            attachmentsByTurnKey.set(key, [...(attachmentsByTurnKey.get(key) ?? []), att]);
        }
    }
    return { turnEls, indexesByTurnKey, attachmentsByTurnKey };
}

interface EditingState {
    messageId: string;
    turnIndex: number;
    content: string;
}

// stripTTSEmojis は文体指示の対応絵文字を表示用文字列から取り除く（要件9.8の常時除去）。
// 結合絵文字（ゼロ幅接合子連結）が単体絵文字を部分文字列として含むため、長い順に除去する。
const stripTTSEmojis = (text: string, emojis: string[]): string => {
    if (!emojis.length || !text) return text;
    let out = text;
    for (const emoji of [...emojis].sort((a, b) => b.length - a.length)) {
        out = out.split(emoji).join('');
    }
    return out;
};

/**
 * 画像生成の進行段階（バブルのボタン表示用）。
 * reserved: 待機中（予約）、analyzing: 分析中、render-waiting: 生成待ち、rendering: 生成中、
 * processing: 統合ジョブの実行中（段階の区別なし）。
 */
type ImageJobStage = 'reserved' | 'analyzing' | 'render-waiting' | 'rendering' | 'processing';

function imageStageLabel(stage: ImageJobStage, t: (key: string) => string): string {
    switch (stage) {
        case 'reserved': return t(MESSAGE_LIST_I18N_KEYS.imageStageReserved);
        case 'analyzing': return t(MESSAGE_LIST_I18N_KEYS.imageStageAnalyzing);
        case 'render-waiting': return t(MESSAGE_LIST_I18N_KEYS.imageStageRenderWaiting);
        case 'rendering': return t(MESSAGE_LIST_I18N_KEYS.imageStageRendering);
        default: return t(MESSAGE_LIST_I18N_KEYS.generating);
    }
}

// Muse Code 未サインインのエラー本文（履歴には文言キーのまま残る。backend i18n の error.muse.loginRequired と同じ値）
const MUSE_LOGIN_REQUIRED_ERROR_KEY = 'error.muse.loginRequired';

interface MessageItemProps {
    msg: Message;
    isLast: boolean;
    settings: SettingsType;
    /** このメッセージが編集対象の場合のみ非null（親で絞り込み済み） */
    editingState: EditingState | null;
    attachments: ImageAttachment[] | undefined;
    /** 進行中のTURNキー（`${msgId}::${turnId ?? turnIndex}`）→ 段階。進行中でないTURNは含まれない */
    /** この発言の画像生成の段階（バブルのキーごと）。無ければ undefined */
    generating: Record<string, ImageJobStage> | undefined;
    /** ComfyUI 画像生成機能が有効か */
    canUseComfyUI: boolean;
    isLoading: boolean;
    /** 作り直している最中の応答か。無くなる文章なので、画像生成と読み上げを新しく予約できない */
    isRemaking: boolean;
    isSummarizing: boolean;
    /** 要約済みの発言を書き直すときの注意書き。要約済みでなければ undefined */
    editNote?: string;
    backendUrl: string;
    sessionId?: string;
    characterImageDirectoryMap: ReadonlyMap<string, string>;
    /** 物理ディレクトリ名→心情ごとのアイコンURL（バックエンド解決済み）。 */
    characterIconUrls: CharacterIconUrlsByDirectory;
    /** 背景画像が表示中か（バブルの塗り分けに使用。URL自体には依存させない） */
    hasActiveBackground: boolean;
    onEditStart: (msgId: string, turnIndex: number, content: string) => void;
    onEditCancel: () => void;
    onEditSave: () => void;
    onEditChange: (content: string) => void;
    onRegenerate: () => void;
    onRegenerateWithModel: (modelId: string, options?: RegenerateModelOptions) => void;
    regenerateClaudeEffort: RegenerateClaudeEffort;
    regenerateAntigravityThinking: AntigravityThinking;
    regenerateMuseEffort: MuseEffort;
    /** Muse Code 未サインインのエラー吹き出しからサインインの小窓を開く（親が持つ） */
    onOpenMuseLogin?: () => void;
    models: Model[];
    selectedModel: string;
    selectedModelProvider: ModelProvider;
    onGenerate: (msgId: string, turnId: string | null, turnIndex: number) => void;
    /** このメッセージで、今の生成方式の AI 分析結果を保持しているチャットバブルの鍵（imageAnalysisTurnKey の規則） */
    analysisTurnKeys?: string[];
    /** チャットバブルの AI 分析結果の破棄（今の生成方式の分だけ） */
    onDiscardAnalysis: (msgId: string, turnId: string | null, turnIndex: number) => void;
    /** turnKey は画像が属するチャットバブルのキー（`${msgId}::${turnId ?? turnIndex}`）。背景の手動選択に使う */
    onOpenImage: (att: ImageAttachment, msgId?: string, turnKey?: string) => void;
    /** 本文の画像記法行で表示した外部画像の拡大表示 */
    onOpenExternalImage: (url: string, alt: string) => void;
    uiCatalog: I18NCatalog | null;
    /** TTS 読み上げ機能が有効か（Tier充足かつサイドカー/in-process連携済み） */
    ttsEnabled: boolean;
    /** 文体指示の対応絵文字一覧（表示からの常時除去用） */
    ttsEmojiList: string[];
    /** v5 のモデル用の範囲を囲むタグの名前の一覧（表示からの常時除去用） */
    ttsTagList: string[];
    ttsIndex: TTSAudioIndex | null;
    /** 実行中（生成中）の読み上げ対象キー集合（turn:.../msg:...）。応答ごとに並行しうる */
    ttsActiveKeys: ReadonlySet<string>;
    /** キャンセル要求済みで終端待ちの対象キー集合 */
    ttsCancellingKeys: ReadonlySet<string>;
    /** 実行中ジョブが対象とする応答IDの集合（同一応答内の相互排他に使う） */
    ttsActiveMessageIds: ReadonlySet<string>;
    ttsNotice: TTSNotice | null;
    ttsPlayingFinalKey: string | null;
    /** 通し再生（全体読み上げ・自動継続）の実行中。停止してからでないと他の個別再生は押せない */
    ttsSequenceActive: boolean;
    /** 通し再生で今鳴っている TURN のキー（そのTURNのボタンだけ「停止」として押せる） */
    ttsSequenceCurrentKey: string | null;
    onTTSStart: (messageId: string, turnId?: string) => void;
    /** 対象キー（turn:.../msg:...）の生成ジョブをキャンセルする */
    onTTSCancel: (targetKey: string) => void;
    onTTSPlayFinal: (messageId: string, turnId: string) => void;
    onTTSStopFinal: () => void;
    /** 通し再生の停止（再生中TURNの「停止」ボタン用） */
    onTTSStopPlayback: () => void;
    onTTSDeleteAudio: (messageId: string) => void;
}

/** 別モデル再生成の簡易選択で先頭に置く「詳細...」の値。モデルIDと衝突しない値にする */
const ALT_MODEL_DETAIL_VALUE = '__regenerate_detail__';
const ALT_MODEL_SELECT_CLASS = 'bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1 outline-none focus:border-accent cursor-pointer hover:bg-surface-2 transition-colors max-w-[260px]';

/**
 * メッセージ1件の表示コンポーネント
 * React.memo + useMemoにより、メッセージ内容が変わらない限り
 * 重いパース処理（正規表現・TURN分割・行処理）の再実行と再レンダーを回避する
 */
const MessageItem = React.memo<MessageItemProps>(({
    msg,
    isLast,
    settings,
    editingState,
    attachments,
    generating,
    canUseComfyUI,
    isLoading,
    isRemaking,
    isSummarizing,
    editNote,
    backendUrl,
    sessionId,
    characterImageDirectoryMap,
    characterIconUrls,
    hasActiveBackground,
    onEditStart,
    onEditCancel,
    onEditSave,
    onEditChange,
    onRegenerate,
    onRegenerateWithModel,
    regenerateClaudeEffort,
    regenerateAntigravityThinking,
    regenerateMuseEffort,
    onOpenMuseLogin,
    models,
    selectedModel,
    selectedModelProvider,
    onGenerate,
    analysisTurnKeys,
    onDiscardAnalysis,
    onOpenImage,
    onOpenExternalImage,
    uiCatalog,
    ttsEnabled,
    ttsEmojiList,
    ttsTagList,
    ttsIndex,
    ttsActiveKeys,
    ttsCancellingKeys,
    ttsActiveMessageIds,
    ttsNotice,
    ttsPlayingFinalKey,
    ttsSequenceActive,
    ttsSequenceCurrentKey,
    onTTSStart,
    onTTSCancel,
    onTTSPlayFinal,
    onTTSStopFinal,
    onTTSStopPlayback,
    onTTSDeleteAudio
}) => {
    const t = (key: string) => resolveMessage(
        uiCatalog,
        key,
        MESSAGE_LIST_TEXT_FALLBACK_JA[key] || COMMON_TEXT_FALLBACK_JA[key] || CHAT_INPUT_TEXT_FALLBACK_JA[key] || key
    );
    // 別モデル再生成の展開状態と選択内容。簡易モードは現在のプロバイダ内のモデルだけを
    // 並べ、先頭の「詳細...」を選ぶとプロバイダ・モデル・Effort/Thinking を個別に選べる。
    // 簡易モードの Effort/Thinking は再生成用の保持値（props）が使われる。
    const [altModelOpen, setAltModelOpen] = useState(false);
    const [altDetailOpen, setAltDetailOpen] = useState(false);
    const [altProvider, setAltProvider] = useState<ModelProvider>(selectedModelProvider);
    const [altModelId, setAltModelId] = useState('');
    const [altClaudeEffort, setAltClaudeEffort] = useState<RegenerateClaudeEffort>(regenerateClaudeEffort);
    const [altAntigravityThinking, setAltAntigravityThinking] = useState<AntigravityThinking>(regenerateAntigravityThinking);
    const [altMuseEffort, setAltMuseEffort] = useState<MuseEffort>(regenerateMuseEffort);
    const altQuickChoices = models.filter(m => modelProviderOf(m) === selectedModelProvider);
    const altDetailChoices = models.filter(m => modelProviderOf(m) === altProvider);
    const altThinkingLevels = altProvider === 'antigravity'
        ? antigravityThinkingLevelsOf(altDetailChoices.find(m => m.id === altModelId))
        : [];
    // Muse Code の推論の深さもそのモデルの efforts（サーバ正本）から出し、選べない値は一番低い段階へ落とす。
    const altMuseEfforts = altProvider === 'muse'
        ? museEffortsOf(altDetailChoices.find(m => m.id === altModelId))
        : [];
    const altMuseValue = normalizeRegenerateMuseEffort(altMuseEffort, altMuseEfforts);
    // そのモデルで選べないレベルは表示・送信とも Low へ落とす（保持値は useChat 側で維持）。
    const altThinkingValue = altThinkingLevels.length > 0
        ? normalizeAntigravityThinking(altAntigravityThinking, altThinkingLevels)
        : altAntigravityThinking;
    // 並びと表示名の正本は constants/providers.ts。モデルが 1 つも無い AI は出さない
    const altProviderChoices = buildProviderOptions(uiCatalog, p => models.some(m => modelProviderOf(m) === p));
    // プロバイダ切替時の初期モデル。入力欄で選択中のモデルがそのプロバイダなら優先する。
    const altPickModelFor = (provider: ModelProvider): string => {
        const choices = models.filter(m => modelProviderOf(m) === provider);
        if (choices.some(m => m.id === selectedModel)) return selectedModel;
        return choices[0]?.id ?? '';
    };
    const closeAltModel = () => {
        setAltModelOpen(false);
        setAltDetailOpen(false);
    };
    // TTS 文言はインライン fallback 方式（catalog.go の tts.* キー）。
    const tt = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);
    const displayContent = React.useMemo(
        () => resolvePersistedChatMessage(msg, uiCatalog),
        [msg, uiCatalog]
    );

    // パース結果をメモ化: 表示本文が変わらない限り再計算しない
    const { files, text } = React.useMemo(() => parseMessage(displayContent), [displayContent]);

    // agentメッセージのTURN分割と行処理（連続空行まとめ）もメモ化
    const processedTurns = React.useMemo(() => {
        if (msg.role !== 'agent' || !text) return null;
        return parseMultiCharacterResponse(text).map(turn => {
            // 対応絵文字（文体指示）は表示行の生成時にだけ除去する。
            // turn.content 自体は無加工に保つ（編集開始の初期値に使うため、
            // ここで除去すると編集保存で本文から絵文字が消えてしまう）。
            let lines = stripTTSTags(stripTTSEmojis(turn.content, ttsEmojiList), ttsTagList).split(/\r?\n/);
            if (settings.collapseEmptyLines) {
                lines = lines.reduce((acc: string[], line) => {
                    const isEmptyLine = line.trim() === '';
                    const lastWasEmpty = acc.length > 0 && acc[acc.length - 1].trim() === '';
                    if (isEmptyLine && lastWasEmpty) {
                        return acc; // 連続空行をスキップ
                    }
                    return [...acc, line];
                }, []);
            }
            // 行全体が画像記法の行を区切りに、文章（吹き出し）と画像（吹き出しの外）へ分ける。
            // 画像行が無ければ文章セグメント 1 つになり、表示は従来と同じ。
            return { turn, lines, segments: splitLinesIntoSegments(lines) };
        });
    }, [msg.role, text, settings.collapseEmptyLines, ttsEmojiList, ttsTagList]);

    // 読み込みに失敗した本文画像の URL。失敗した画像は表示対象から外す（枠も alt も出さない）。
    const [failedImageUrls, setFailedImageUrls] = useState<ReadonlySet<string>>(() => new Set());
    const markImageFailed = useCallback((url: string) => {
        setFailedImageUrls(prev => {
            if (prev.has(url)) return prev;
            const next = new Set(prev);
            next.add(url);
            return next;
        });
    }, []);

    // 添付画像を表示先TURNへ解決する（未照合は末尾表示。前の応答の画像は出さない）。
    const { attachmentsByTurn, unresolvedAttachments } = React.useMemo(() => {
        const byTurn = new Map<number, ImageAttachment[]>();
        const unresolved: ImageAttachment[] = [];
        const turns = (processedTurns ?? []).map(pt => pt.turn);
        for (const att of attachments ?? []) {
            const resolved = resolveAttachmentTurn(att, turns, msg.timestamp);
            if (resolved === null) continue;
            if (resolved === 'last') {
                unresolved.push(att);
            } else {
                byTurn.set(resolved, [...(byTurn.get(resolved) ?? []), att]);
            }
        }
        return { attachmentsByTurn: byTurn, unresolvedAttachments: unresolved };
    }, [attachments, processedTurns, msg.timestamp]);

    // TURNへ照合できなかった添付は末尾TURN扱い（背景の手動選択キーも末尾TURNへ揃える）
    const lastTurnKey = React.useMemo(() => {
        if (!msg.id || !processedTurns || processedTurns.length === 0) return undefined;
        const last = processedTurns[processedTurns.length - 1].turn;
        return `${msg.id}::${last.turnId ?? last.index}`;
    }, [msg.id, processedTurns]);

    return (
        <div
            data-msg-id={msg.id}
            data-msg-last={isLast ? 'true' : undefined}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'} relative z-[1] scroll-mt-4`}
        >
            {/* ファイル参照 (バブル外) */}
            {files.length > 0 && (
                <div className={`flex flex-col gap-2 mb-2 w-full max-w-[85%] ${msg.role === 'user' ? 'items-end' : 'items-start'}`}>
                    {files.map((file, idx) => (
                        <div key={idx} className="bg-panel/50 border border-line-strong rounded-lg overflow-hidden w-fit max-w-full shadow-sm">
                            <details className="group">
                                <summary className="px-3 py-2 text-xs text-fg-muted cursor-pointer hover:bg-surface flex items-center gap-2 select-none">
                                    <FileText size={14} className="text-accent shrink-0" />
                                    <span className="font-medium text-fg-muted group-open:text-fg">{file.fileName}</span>
                                    <span className="text-fg-muted ml-auto text-xs truncate max-w-[200px]">{file.filePath}</span>
                                </summary>
                                <div className="p-3 bg-bg/80 border-t border-line-strong overflow-x-auto">
                                    <div className="text-xs font-mono text-fg-muted leading-normal w-full flex flex-col">
                                        {file.content.split(/\r?\n/).map((line, lineIdx) => (
                                            <div
                                                key={lineIdx}
                                                className="min-h-[1.25em] w-full break-all whitespace-pre-wrap"
                                                style={{ wordBreak: 'break-all', overflowWrap: 'break-word' }}
                                            >
                                                {line || ' '}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </details>
                        </div>
                    ))}
                </div>
            )}

            {/* メッセージ本文 */}
            {text && (() => {
                // agentメッセージの場合、複数キャラクター形式をパース（パース済み）
                if (msg.role === 'agent' && processedTurns) {
                    return (
                        <div className="flex flex-col gap-3 w-full">
                            {processedTurns.map(({ turn, lines, segments }, turnIdx) => {
                                // 背景画像判定用のバブル識別キー（生成中キーと同じ規約）
                                const turnKey = msg.id ? `${msg.id}::${turn.turnId ?? turn.index}` : undefined;
                                // 編集モード判定（editingStateは親でこのメッセージ分のみに絞り込み済み）
                                const isEditing = editingState !== null && editingState.turnIndex === turn.index;

                                if (isEditing && editingState) {
                                    return (
                                        <div
                                            key={turnIdx}
                                            data-turn-key={turnKey}
                                            data-msg-id={msg.id}
                                            data-turn-id={turn.turnId ?? undefined}
                                            data-turn-index={turn.index}
                                            className="w-full max-w-[85%] bg-surface p-3 rounded-lg border border-accent/50"
                                        >
                                            <textarea
                                                className="w-full bg-surface text-fg p-3 rounded-ui border border-line-strong focus:border-accent outline-none resize-none font-read text-sm leading-relaxed"
                                                value={editingState.content}
                                                onChange={(e) => onEditChange(e.target.value)}
                                                rows={Math.max(3, editingState.content.split('\n').length)}
                                                autoFocus
                                            />
                                            {editNote && <p className="mt-2 text-xs text-fg-muted">{editNote}</p>}
                                            <div className="flex justify-end gap-2 mt-2">
                                                <button
                                                    onClick={onEditCancel}
                                                    className="px-3 py-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
                                                >
                                                    {t(COMMON_I18N_KEYS.cancel)}
                                                </button>
                                                <button
                                                    onClick={onEditSave}
                                                    className="px-3 py-1.5 text-xs bg-accent hover:brightness-110 text-on-accent rounded transition-colors flex items-center gap-1"
                                                >
                                                    {t(COMMON_I18N_KEYS.save)}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                }

                                // 各TURNの時刻: turnTimes[turnIdx]を優先、無ければsessionTimeにフォールバック（後方互換）
                                const turnTime = msg.turnTimes?.[turnIdx] ?? msg.sessionTime;
                                const emotion = turn.emotion || 'default';
                                const iconSize = settings.characterIconSize || 40;
                                // アイコンをバブル左へ置くのは 100px 以上のときだけ。
                                // 小サイズでは横幅を取られてバブルが潰れるため適用しない。
                                const iconOnBubbleLeft = !!settings.characterIconOnBubbleLeft && iconSize >= 100;

                                const timeLabel = turnTime ? (
                                    <div className="flex items-center gap-1.5 text-sm text-fg-muted mb-1 ml-1 font-mono">
                                        <Clock size={14} />
                                        {turnTime.year}/{String(turnTime.month).padStart(2, '0')}/{String(turnTime.day).padStart(2, '0')} {String(turnTime.hour).padStart(2, '0')}:{String(turnTime.minute).padStart(2, '0')}:{String(turnTime.second || 0).padStart(2, '0')}
                                    </div>
                                ) : null;

                                // このバブルが進行中かどうかと、その段階（スピナー・段階文言の表示用）
                                const turnStage = generating?.[`${msg.id}::${turn.turnId ?? turn.index}`];
                                const isTurnGenerating = turnStage !== undefined;
                                const hasTurnAnalysis = analysisTurnKeys?.includes(imageAnalysisTurnKey(turn.turnId, turn.index)) ?? false;
                                // このTURNに紐づく生成画像（バブル直下へ表示）
                                const turnAttachments = attachmentsByTurn.get(turn.index);
                                const turnAttachmentRow = msg.id && turnAttachments && turnAttachments.length > 0 ? (
                                    <div className="flex flex-wrap gap-2 ml-1 mt-1">
                                        {turnAttachments.map((att) => (
                                            <AuthImg
                                                key={att.id}
                                                backendUrl={backendUrl}
                                                sessionId={sessionId!}
                                                filename={att.filename}
                                                alt={t(MESSAGE_LIST_I18N_KEYS.generatedImageAlt)}
                                                className="w-24 h-24 object-cover rounded-lg border border-line-strong cursor-pointer hover:border-accent transition-colors"
                                                lazy
                                                onClick={() => onOpenImage(att, msg.id, turnKey)}
                                            />
                                        ))}
                                    </div>
                                ) : null;

                                const characterName = turn.character;
                                const characterIcon = characterName ? (() => {
                                    const imageDirectory = resolveCharacterImageDirectory(characterName, characterImageDirectoryMap);
                                    const iconUrlsForCharacter = characterIconUrls[imageDirectory];
                                    const iconUrl = resolveCharacterIconUrl(backendUrl, imageDirectory, emotion, iconUrlsForCharacter);
                                    const defaultIconUrl = emotion !== 'default'
                                        ? resolveCharacterIconUrl(backendUrl, imageDirectory, 'default', iconUrlsForCharacter)
                                        : null;
                                    return (
                                        <CharacterIconWithFallback
                                            iconUrl={iconUrl}
                                            defaultIconUrl={defaultIconUrl}
                                            characterName={characterName}
                                            emotion={emotion}
                                            size={iconSize}
                                            hideEmotionBadge={iconOnBubbleLeft}
                                        />
                                    );
                                })() : null;

                                const characterNameLabel = characterName ? (
                                    <div className="text-base font-bold text-fg font-head tracking-wide">
                                        {characterName}
                                    </div>
                                ) : null;

                                // 編集ボタン（モバイル: 常時表示、デスクトップ: ホバー時表示）。
                                // 吹き出しでも本文画像でも、TURN の先頭セグメントにだけ置く。
                                const editButton = (
                                    <button
                                        onClick={() => onEditStart(msg.id!, turn.index, turn.content)}
                                        className="absolute top-2 right-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity p-1 hover:bg-surface-2 rounded text-fg-muted hover:text-fg"
                                        title={t(MESSAGE_LIST_I18N_KEYS.editThisMessage)}
                                    >
                                        <Edit2 size={12} />
                                    </button>
                                );

                                const renderTextBubble = (bubbleLines: string[], showEditButton: boolean, key: number) => (
                                        <div
                                            key={key}
                                            className="app-bubble group relative p-4 rounded-xl shadow-md border border-line-strong text-fg transition-all"
                                            style={{
                                                // 色はデザインの設計値。濃さは背景画像があれば設定値、無ければデザインの既定。
                                                // 背景画像があるときの色を別に持つデザインでは、そちらを使う
                                                backgroundColor: hasActiveBackground
                                                    ? `rgb(var(${turn.character ? '--c-bubble-char-on-image, var(--c-bubble-char)' : '--c-bubble-narration-on-image, var(--c-bubble-narration)'}) / ${settings.messageBubbleOpacity ?? 0.8})`
                                                    : `rgb(var(${turn.character ? '--c-bubble-char' : '--c-bubble-narration'}) / var(--bubble-alpha))`,
                                            }}
                                        >
                                            {showEditButton && editButton}

                                            <div
                                                className="whitespace-pre-wrap leading-relaxed font-read"
                                                style={{
                                                    fontSize: `${settings.fontSize}px`,
                                                    lineHeight: settings.lineHeight || 1.625
                                                }}
                                            >
                                                {bubbleLines.map((line, idx) => {
                                                    const isEmpty = line.trim() === '';
                                                    return (
                                                        <div
                                                            key={idx}
                                                            style={{
                                                                height: isEmpty ? `${settings.emptyLineHeight}em` : 'auto',
                                                                minHeight: isEmpty ? '0' : '1em',
                                                                lineHeight: isEmpty ? '0' : (settings.lineHeight || 1.625)
                                                            }}
                                                        >
                                                            {isEmpty ? <br /> : (line || ' ')}
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                );

                                // 読み込みに失敗した本文画像は表示対象から外す。
                                // 全セグメントが外れた（画像だけの TURN で全部失敗した）場合は、
                                // 編集手段を残すため本文全行を従来どおり 1 つの吹き出しで出す。
                                let displaySegments: TurnSegment[] = segments.filter(
                                    seg => seg.kind !== 'image' || !failedImageUrls.has(seg.url)
                                );
                                if (displaySegments.length === 0) {
                                    displaySegments = [{ kind: 'text', lines }];
                                }

                                // 文章は吹き出し、画像は吹き出しの外に、本文の順で縦に並べる。
                                const segmentColumn = (
                                    <div className="flex flex-col gap-2">
                                        {displaySegments.map((seg, segIdx) => {
                                            const showEditButton = segIdx === 0;
                                            if (seg.kind === 'text') {
                                                return renderTextBubble(seg.lines, showEditButton, segIdx);
                                            }
                                            const altLabel = seg.alt || t(MESSAGE_LIST_I18N_KEYS.externalImageAlt);
                                            return (
                                                <div key={segIdx} className="group relative w-fit max-w-full">
                                                    <ExternalImage
                                                        url={seg.url}
                                                        alt={altLabel}
                                                        className="max-w-full max-h-[60vh] object-contain rounded-lg border border-line-strong cursor-pointer hover:border-accent transition-colors"
                                                        onClick={() => onOpenExternalImage(seg.url, altLabel)}
                                                        onLoadFailed={() => markImageFailed(seg.url)}
                                                    />
                                                    {showEditButton && editButton}
                                                </div>
                                            );
                                        })}
                                    </div>
                                );

                                // TURN毎の読み上げ・再生ボタン（要件9.3。作成済みは再作成へ切替、再生ボタンは作成済みのみ）
                                const ttsTurnButtons = (() => {
                                    if (!ttsEnabled || !msg.id || !turn.turnId || !sessionId) return null;
                                    const turnActiveKey = ttsTurnActiveKey(msg.id, turn.turnId);
                                    const isTurnReading = ttsActiveKeys.has(turnActiveKey);
                                    const isTurnCancelling = ttsCancellingKeys.has(turnActiveKey);
                                    const hasAudio = ttsHasFinalAudio(ttsIndex, msg.id, turn.turnId);
                                    const audioDuration = ttsFinalAudioDuration(ttsIndex, msg.id, turn.turnId);
                                    const isFinalPlaying = ttsPlayingFinalKey === turnActiveKey;
                                    const noticeHere = ttsNotice !== null && ttsNotice.targetKey === turnActiveKey;
                                    // 同じ音声の重複開始の拒否（要件9.7）: 同じ応答の全体読み上げ中は、その中のバブルを
                                    // 開始できない。同じ応答の別のバブルが生成中でも開始できる（再生は順番待ちになる）。
                                    const otherActive = ttsActiveKeys.has(ttsMessageActiveKey(msg.id)) && !isTurnReading;
                                    return (
                                        <>
                                            {noticeHere && (
                                                <span className="text-xs text-danger">
                                                    {tt(`tts.skip.${ttsNotice.reason}`, tt('tts.skip.generic', '読み上げできませんでした'))}
                                                    {ttsNotice.detail ? tt('tts.skip.detail', '（{{detail}}）').split('{{detail}}').join(ttsNotice.detail) : null}
                                                </span>
                                            )}
                                            {hasAudio && (() => {
                                                // 通し再生中: 今鳴っているTURNのボタンだけ「停止」として押せる。他は停止するまで押せない。
                                                const isSequencePlayingHere = ttsSequenceActive && ttsSequenceCurrentKey === turnActiveKey;
                                                const showStop = isFinalPlaying || isSequencePlayingHere;
                                                const lockedBySequence = ttsSequenceActive && !isSequencePlayingHere;
                                                return (
                                                <button
                                                    onClick={() => {
                                                        if (isSequencePlayingHere) onTTSStopPlayback();
                                                        else if (isFinalPlaying) onTTSStopFinal();
                                                        else onTTSPlayFinal(msg.id!, turn.turnId!);
                                                    }}
                                                    disabled={lockedBySequence}
                                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-fg bg-media-btn border border-line-strong hover:brightness-110 rounded-full shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                    title={lockedBySequence
                                                        ? tt('tts.button.playLockedBySequence', '全体再生中は停止してから操作できます')
                                                        : showStop ? tt('tts.button.stop', '停止') : tt('tts.button.play', '再生')}
                                                >
                                                    {showStop ? <Square size={14} /> : <Play size={14} />}
                                                    <span>{showStop ? tt('tts.button.stop', '停止') : tt('tts.button.play', '再生')}</span>
                                                    {audioDuration && (
                                                        <span className="text-fg-muted">{audioDuration}</span>
                                                    )}
                                                </button>
                                                );
                                            })()}
                                            <button
                                                onClick={() => isTurnReading ? onTTSCancel(turnActiveKey) : onTTSStart(msg.id!, turn.turnId!)}
                                                disabled={otherActive || (isTurnReading ? isTurnCancelling : isRemaking)}
                                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-fg bg-media-btn border border-line-strong hover:brightness-110 rounded-full shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                title={isTurnReading
                                                    ? tt('tts.button.cancel', 'キャンセル')
                                                    : isRemaking ? t(MESSAGE_LIST_I18N_KEYS.reserveUnavailableRegenerating)
                                                    : hasAudio ? tt('tts.button.recreate', '再作成') : tt('tts.button.read', '読み上げ')}
                                            >
                                                {isTurnReading ? (
                                                    <Loader2 size={14} className="animate-spin" />
                                                ) : hasAudio ? (
                                                    // 「再作成」は言葉で伝わるので、アイコンは何を作り直すか（音声）を示す♪にする
                                                    <Music size={14} />
                                                ) : (
                                                    <Volume2 size={14} />
                                                )}
                                                <span>{isTurnReading
                                                    ? (isTurnCancelling ? tt('tts.button.cancelling', 'キャンセル中...') : tt('tts.button.cancel', 'キャンセル'))
                                                    : hasAudio ? tt('tts.button.recreate', '再作成') : tt('tts.button.read', '読み上げ')}</span>
                                            </button>
                                        </>
                                    );
                                })();

                                // 画像生成ボタン（TURN毎。バブル直下に文字ラベル付きで常時表示。timeLabelの有無とは独立）
                                const generateButtonRow = (canUseComfyUI || ttsTurnButtons !== null) && msg.id && sessionId ? (
                                    <div className="mt-1.5 flex justify-end items-center gap-1.5">
                                        {ttsTurnButtons}
                                        {/* AI分析破棄（今の生成方式の保持があり、生成中でないときだけ押せる） */}
                                        {canUseComfyUI && (
                                            <button
                                                onClick={() => onDiscardAnalysis(msg.id!, turn.turnId, turn.index)}
                                                disabled={isTurnGenerating || !hasTurnAnalysis}
                                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-fg bg-media-btn border border-image-gen-edge hover:brightness-110 rounded-full shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                title={t(MESSAGE_LIST_I18N_KEYS.imageAnalysisDiscardTitle)}
                                            >
                                                <Eraser size={14} className="text-image-gen-icon" />
                                                <span>{t(MESSAGE_LIST_I18N_KEYS.imageAnalysisDiscard)}</span>
                                            </button>
                                        )}
                                        {canUseComfyUI && (
                                            <button
                                                onClick={() => onGenerate(msg.id!, turn.turnId, turn.index)}
                                                disabled={isTurnGenerating || isRemaking}
                                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-fg bg-media-btn border border-image-gen-edge hover:brightness-110 rounded-full shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                title={t(isRemaking ? MESSAGE_LIST_I18N_KEYS.reserveUnavailableRegenerating : MESSAGE_LIST_I18N_KEYS.imageGenerate)}
                                            >
                                                {isTurnGenerating ? (
                                                    <Loader2 size={14} className="animate-spin text-image-gen-icon" />
                                                ) : (
                                                    <Palette size={14} className="text-image-gen-icon" />
                                                )}
                                                <span>{isTurnGenerating ? imageStageLabel(turnStage, t) : t(MESSAGE_LIST_I18N_KEYS.imageGenerate)}</span>
                                            </button>
                                        )}
                                    </div>
                                ) : null;

                                // アイコンをバブル左へ置く配置。アイコンとバブルの下端を揃える。
                                if (iconOnBubbleLeft && characterName) {
                                    return (
                                        <div
                                            key={turnIdx}
                                            data-turn-key={turnKey}
                                            data-msg-id={msg.id}
                                            data-turn-id={turn.turnId ?? undefined}
                                            data-turn-index={turn.index}
                                            className="flex flex-col w-fit max-w-[85%]"
                                        >
                                            {timeLabel}
                                            <div className="flex items-end gap-2">
                                                <div className="shrink-0">{characterIcon}</div>
                                                <div className="flex flex-col min-w-0">
                                                    <div className="mb-1">{characterNameLabel}</div>
                                                    {segmentColumn}
                                                </div>
                                            </div>
                                            {generateButtonRow}
                                            {turnAttachmentRow}
                                        </div>
                                    );
                                }

                                return (
                                    <div
                                        key={turnIdx}
                                        data-turn-key={turnKey}
                                        data-msg-id={msg.id}
                                        data-turn-id={turn.turnId ?? undefined}
                                        data-turn-index={turn.index}
                                        className="flex flex-col w-fit max-w-[85%]"
                                    >
                                        {/* セッション時刻（各TURN個別の絶対時刻） */}
                                        {timeLabel}
                                        {/* キャラクター名ラベル（バブル外、アイコン付き） */}
                                        {characterName && (
                                            iconSize > 40 ? (
                                                // 大サイズ: キャラ名の下にアイコン
                                                <div className="flex flex-col items-start mb-2">
                                                    <div className="mb-1">{characterNameLabel}</div>
                                                    {characterIcon}
                                                </div>
                                            ) : (
                                                // 小サイズ（デフォルト）: 横並び
                                                <div className="flex items-center gap-2 mb-1">
                                                    {characterIcon}
                                                    {characterNameLabel}
                                                </div>
                                            )
                                        )}

                                        {/* メッセージバブル（本文画像の前後で分かれる） */}
                                        {segmentColumn}
                                        {generateButtonRow}
                                        {turnAttachmentRow}
                                    </div>
                                );
                            })}

                            {/* 画像添付サムネイル（TURNへ照合できなかった分: 旧データ・編集でTURN消失分） */}
                            {msg.id && unresolvedAttachments.length > 0 && (
                                <div className="flex flex-wrap gap-2 ml-1 mt-1">
                                    {unresolvedAttachments.map((att) => (
                                        <AuthImg
                                            key={att.id}
                                            backendUrl={backendUrl}
                                            sessionId={sessionId!}
                                            filename={att.filename}
                                            alt={t(MESSAGE_LIST_I18N_KEYS.generatedImageAlt)}
                                            className="w-24 h-24 object-cover rounded-lg border border-line-strong cursor-pointer hover:border-accent transition-colors"
                                            lazy
                                            onClick={() => onOpenImage(att, msg.id, lastTurnKey)}
                                        />
                                    ))}
                                </div>
                            )}

                            {/* モデル名の下に再生成・別モデル再生成・1応答全体読み上げボタンを並べる (画像生成ボタンはTURN毎のバブル内へ移設) */}
                            <div className="flex flex-col items-start gap-1 ml-1 mt-[-4px]">
                                {msg.model && (
                                    <div className="text-xs text-fg-muted">
                                        Generated by {msg.model}
                                    </div>
                                )}
                                <div className="flex flex-wrap items-center gap-3">
                                    {isLast && !isLoading && !isSummarizing && (
                                        <button
                                            onClick={onRegenerate}
                                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-fg-muted hover:text-fg hover:bg-surface rounded-full transition-colors"
                                            title={t(MESSAGE_LIST_I18N_KEYS.regenerate)}
                                        >
                                            <RefreshCw size={12} />
                                            <span>{t(MESSAGE_LIST_I18N_KEYS.regenerate)}</span>
                                        </button>
                                    )}
                                    {isLast && !isLoading && !isSummarizing && sessionId && models.length > 0 && !altModelOpen && (
                                        <button
                                            onClick={() => {
                                                setAltProvider(selectedModelProvider);
                                                setAltModelId(altPickModelFor(selectedModelProvider));
                                                setAltClaudeEffort(regenerateClaudeEffort);
                                                setAltAntigravityThinking(regenerateAntigravityThinking);
                                                setAltMuseEffort(regenerateMuseEffort);
                                                setAltDetailOpen(false);
                                                setAltModelOpen(true);
                                            }}
                                            className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-fg-muted hover:text-fg hover:bg-surface rounded-full transition-colors"
                                            title={t(MESSAGE_LIST_I18N_KEYS.regenerateWithModel)}
                                        >
                                            <RefreshCw size={12} />
                                            <span>{t(MESSAGE_LIST_I18N_KEYS.regenerateWithModel)}</span>
                                        </button>
                                    )}
                                    {isLast && !isLoading && !isSummarizing && sessionId && altModelOpen && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {altDetailOpen ? (
                                                <>
                                                    <select
                                                        value={altProvider}
                                                        onChange={(e) => {
                                                            const provider = e.target.value as ModelProvider;
                                                            setAltProvider(provider);
                                                            setAltModelId(altPickModelFor(provider));
                                                        }}
                                                        className={ALT_MODEL_SELECT_CLASS}
                                                        title={t(MESSAGE_LIST_I18N_KEYS.regenerateWithModelProvider)}
                                                        aria-label={t(MESSAGE_LIST_I18N_KEYS.regenerateWithModelProvider)}
                                                    >
                                                        {altProviderChoices.map(p => (
                                                            <option key={p.value} value={p.value}>{p.label}</option>
                                                        ))}
                                                    </select>
                                                    <select
                                                        value={altModelId}
                                                        onChange={(e) => setAltModelId(e.target.value)}
                                                        className={ALT_MODEL_SELECT_CLASS}
                                                        title={t(MESSAGE_LIST_I18N_KEYS.regenerateWithModel)}
                                                    >
                                                        {altDetailChoices.map(m => (
                                                            <option key={m.id} value={m.id}>{modelDisplayLabel(m, uiCatalog)}</option>
                                                        ))}
                                                    </select>
                                                    {altProvider === 'claude' && (
                                                        <select
                                                            value={altClaudeEffort}
                                                            onChange={(e) => setAltClaudeEffort(normalizeRegenerateClaudeEffort(e.target.value))}
                                                            className={ALT_MODEL_SELECT_CLASS}
                                                            title={t(CHAT_INPUT_I18N_KEYS.claudeEffort)}
                                                            aria-label={t(CHAT_INPUT_I18N_KEYS.claudeEffort)}
                                                        >
                                                            {REGENERATE_CLAUDE_EFFORT_VALUES.map(effort => (
                                                                <option key={effort} value={effort}>{t(CLAUDE_EFFORT_I18N_KEY_BY_VALUE[effort])}</option>
                                                            ))}
                                                        </select>
                                                    )}
                                                    {altProvider === 'muse' && altMuseEfforts.length > 0 && (
                                                        <select
                                                            value={altMuseValue}
                                                            onChange={(e) => setAltMuseEffort(normalizeRegenerateMuseEffort(e.target.value, altMuseEfforts))}
                                                            className={ALT_MODEL_SELECT_CLASS}
                                                            title={t(CHAT_INPUT_I18N_KEYS.museEffort)}
                                                            aria-label={t(CHAT_INPUT_I18N_KEYS.museEffort)}
                                                        >
                                                            {altMuseEfforts.map(effort => {
                                                                // 訳語の無い段階（本体の更新で増えたもの）は値をそのまま出す
                                                                const key = MUSE_EFFORT_I18N_KEY_BY_VALUE[effort];
                                                                return <option key={effort} value={effort}>{key ? t(key) : effort}</option>;
                                                            })}
                                                        </select>
                                                    )}
                                                    {altProvider === 'antigravity' && altThinkingLevels.length > 0 && (
                                                        <select
                                                            value={altThinkingValue}
                                                            onChange={(e) => setAltAntigravityThinking(normalizeAntigravityThinking(e.target.value, altThinkingLevels))}
                                                            className={ALT_MODEL_SELECT_CLASS}
                                                            title={t(CHAT_INPUT_I18N_KEYS.antigravityThinking)}
                                                            aria-label={t(CHAT_INPUT_I18N_KEYS.antigravityThinking)}
                                                        >
                                                            {altThinkingLevels.map(level => (
                                                                <option key={level} value={level}>{t(ANTIGRAVITY_THINKING_I18N_KEY_BY_VALUE[level])}</option>
                                                            ))}
                                                        </select>
                                                    )}
                                                </>
                                            ) : (
                                                <select
                                                    value={altModelId}
                                                    onChange={(e) => {
                                                        if (e.target.value === ALT_MODEL_DETAIL_VALUE) {
                                                            setAltDetailOpen(true);
                                                            return;
                                                        }
                                                        setAltModelId(e.target.value);
                                                    }}
                                                    className={ALT_MODEL_SELECT_CLASS}
                                                    title={t(MESSAGE_LIST_I18N_KEYS.regenerateWithModel)}
                                                >
                                                    <option value={ALT_MODEL_DETAIL_VALUE}>{t(MESSAGE_LIST_I18N_KEYS.regenerateWithModelDetail)}</option>
                                                    {altQuickChoices.map(m => (
                                                        <option key={m.id} value={m.id}>{modelDisplayLabel(m, uiCatalog)}</option>
                                                    ))}
                                                </select>
                                            )}
                                            <button
                                                onClick={() => {
                                                    if (!altModelId) return;
                                                    const detail = altDetailOpen;
                                                    closeAltModel();
                                                    if (detail) {
                                                        onRegenerateWithModel(altModelId, {
                                                            claudeEffort: altClaudeEffort,
                                                            antigravityThinking: altThinkingValue,
                                                            museEffort: altMuseValue,
                                                        });
                                                    } else {
                                                        onRegenerateWithModel(altModelId);
                                                    }
                                                }}
                                                disabled={!altModelId}
                                                className="flex items-center gap-1 px-3 py-1 text-xs text-on-accent bg-accent hover:brightness-110 disabled:bg-surface-2 disabled:text-fg-muted rounded-full transition-colors"
                                            >
                                                <RefreshCw size={12} />
                                                <span>{t(MESSAGE_LIST_I18N_KEYS.regenerateWithModelRun)}</span>
                                            </button>
                                            <button
                                                onClick={closeAltModel}
                                                className="px-2 py-1 text-xs text-fg-muted hover:text-fg hover:bg-surface rounded-full transition-colors"
                                                title={t(MESSAGE_LIST_I18N_KEYS.close)}
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    )}
                                    {ttsEnabled && msg.id && sessionId && (() => {
                                        const messageKey = ttsMessageActiveKey(msg.id);
                                        const isMessageReading = ttsActiveKeys.has(messageKey);
                                        const isMessageCancelling = ttsCancellingKeys.has(messageKey);
                                        // 同一応答内の相互排他: 同じ応答のTURN個別が生成中なら全体は開始できない。
                                        const otherActive = ttsActiveMessageIds.has(msg.id) && !isMessageReading;
                                        const noticeHere = ttsNotice !== null && ttsNotice.targetKey === messageKey;
                                        const hasAnyAudio = ttsIndex !== null
                                            && Object.values(ttsIndex.entries).some(entry => entry.messageId === msg.id);
                                        return (
                                            <>
                                                {noticeHere && (
                                                    <span className="text-xs text-danger">
                                                        {tt(`tts.skip.${ttsNotice.reason}`, tt('tts.skip.generic', '読み上げできませんでした'))}
                                                        {ttsNotice.detail ? tt('tts.skip.detail', '（{{detail}}）').split('{{detail}}').join(ttsNotice.detail) : null}
                                                    </span>
                                                )}
                                                <button
                                                    onClick={() => isMessageReading ? onTTSCancel(messageKey) : onTTSStart(msg.id!)}
                                                    disabled={otherActive || (isMessageReading ? isMessageCancelling : isRemaking)}
                                                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-fg bg-media-btn border border-line-strong hover:brightness-110 rounded-full shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed"
                                                    title={isMessageReading ? tt('tts.button.cancel', 'キャンセル') : isRemaking ? t(MESSAGE_LIST_I18N_KEYS.reserveUnavailableRegenerating) : tt('tts.button.readAll', '全体読み上げ')}
                                                >
                                                    {isMessageReading ? (
                                                        <Loader2 size={12} className="animate-spin" />
                                                    ) : (
                                                        <Volume2 size={12} />
                                                    )}
                                                    <span>{isMessageReading
                                                        ? (isMessageCancelling ? tt('tts.button.cancelling', 'キャンセル中...') : tt('tts.button.cancel', 'キャンセル'))
                                                        : tt('tts.button.readAll', '全体読み上げ')}</span>
                                                </button>
                                                {hasAnyAudio && (
                                                    <button
                                                        onClick={() => onTTSDeleteAudio(msg.id!)}
                                                        disabled={ttsActiveMessageIds.has(msg.id)}
                                                        className="flex items-center gap-1.5 px-3 py-1.5 text-xs text-fg bg-surface-solid hover:bg-surface-2 border border-line-strong rounded-full shadow-sm transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                                        title={tt('tts.button.deleteAudio', '音声を削除')}
                                                    >
                                                        <Trash2 size={12} />
                                                        <span>{tt('tts.button.deleteAudio', '音声を削除')}</span>
                                                    </button>
                                                )}
                                            </>
                                        );
                                    })()}
                                    </div>
                            </div>
                        </div>
                    );
                }

                // ユーザーメッセージの編集モード判定（turnIndex=0、editingStateは絞り込み済み）
                const isUserEditing = editingState !== null && editingState.turnIndex === 0;

                if (isUserEditing && editingState) {
                    return (
                        <div
                            data-turn-key={msg.id ? `${msg.id}::0` : undefined}
                            data-msg-id={msg.id}
                            className="w-full max-w-[85%] bg-surface p-3 rounded-lg border border-accent/50"
                        >
                            <textarea
                                className="w-full bg-surface text-fg p-3 rounded-ui border border-line-strong focus:border-accent outline-none resize-none font-read text-sm leading-relaxed"
                                value={editingState.content}
                                onChange={(e) => onEditChange(e.target.value)}
                                rows={Math.max(3, editingState.content.split('\n').length)}
                                autoFocus
                            />
                            {editNote && <p className="mt-2 text-xs text-fg-muted">{editNote}</p>}
                            <div className="flex justify-end gap-2 mt-2">
                                <button
                                    onClick={onEditCancel}
                                    className="px-3 py-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
                                >
                                    {t(COMMON_I18N_KEYS.cancel)}
                                </button>
                                <button
                                    onClick={onEditSave}
                                    disabled={!editingState.content.trim()}
                                    className="px-3 py-1.5 text-xs bg-accent hover:brightness-110 text-on-accent rounded transition-colors flex items-center gap-1 disabled:opacity-60 disabled:cursor-not-allowed"
                                >
                                    {t(COMMON_I18N_KEYS.save)}
                                </button>
                            </div>
                        </div>
                    );
                }

                return (
                    <div
                        data-turn-key={msg.id ? `${msg.id}::0` : undefined}
                        data-msg-id={msg.id}
                        className="app-bubble group relative p-4 rounded-xl max-w-[85%] shadow-md border border-line-strong text-fg"
                        style={{
                            backgroundColor: hasActiveBackground
                                ? `rgb(var(--c-bubble-user-on-image, var(--c-bubble-user)) / ${settings.messageBubbleOpacity ?? 0.8})`
                                : 'rgb(var(--c-bubble-user) / var(--bubble-alpha-user))',
                        }}
                    >
                        {/* ユーザーメッセージ編集ボタン（モバイル: 常時表示、デスクトップ: ホバー時表示） */}
                        <button
                            onClick={() => onEditStart(msg.id!, 0, text)}
                            className="absolute top-2 right-2 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity p-1 hover:bg-surface-2 rounded text-fg-muted hover:text-fg"
                            title={t(MESSAGE_LIST_I18N_KEYS.editThisMessage)}
                        >
                            <Edit2 size={12} />
                        </button>
                        <div
                            className="whitespace-pre-wrap leading-relaxed font-read"
                            style={{
                                fontSize: `${settings.fontSize}px`,
                                lineHeight: settings.lineHeight || 1.625
                            }}
                        >
                            {text}
                        </div>
                    </div>
                );
            })()}
            {/* Muse Code 未サインインのエラーなら、吹き出しのすぐ下からサインインの小窓を開ける */}
            {msg.errorType && msg.content === MUSE_LOGIN_REQUIRED_ERROR_KEY && onOpenMuseLogin && (
                <button
                    type="button"
                    onClick={onOpenMuseLogin}
                    className="self-start ml-1 px-3 py-1.5 text-xs rounded border border-line-strong text-fg hover:bg-surface-2 transition-colors"
                >
                    {resolveMessage(uiCatalog, CHAT_VIEW_I18N_KEYS.errorMuseSignIn, CHAT_VIEW_TEXT_FALLBACK_JA[CHAT_VIEW_I18N_KEYS.errorMuseSignIn])}
                </button>
            )}
        </div>
    );
});
MessageItem.displayName = 'MessageItem';

export const MessageList: React.FC<MessageListProps> = ({
    messages,
    active = true,
    settings,
    editingState,
    onEditStart,
    onEditCancel,
    onEditSave,
    onEditChange,
    onRegenerate,
    onRegenerateWithModel,
    regenerateClaudeEffort,
    regenerateAntigravityThinking,
    regenerateMuseEffort,
    onOpenMuseLogin,
    models,
    selectedModel,
    selectedModelProvider,
    isLoading,
    isRegenerating = false,
    backendUrl = '',
    sessionId,
    characterPaths = NO_ITEMS,
    onActiveBackgroundChange,
    summaryMarker = null,
    isSummarizing = false,
    uiCatalog = null,
    enabledFeatures = null,
    actionChoices = null,
    selectedChoice = null,
    imageGenEnabled = false,
    imageBackend = null,
    ttsEnabled = false,
    ttsEmojiList = NO_ITEMS,
    ttsTagList = NO_ITEMS,
    getTTSPresetVoiceDesign,
    getTTSPresetVoiceDesignV5,
    getAutoImageExcludedCharacters,
    onSelectChoice
}) => {
    const t = (key: string) => resolveMessage(
        uiCatalog,
        key,
        MESSAGE_LIST_TEXT_FALLBACK_JA[key] || COMMON_TEXT_FALLBACK_JA[key] || key
    );
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const characterImageDirectoryMap = React.useMemo(
        () => buildCharacterImageDirectoryMap(characterPaths),
        [characterPaths]
    );
    // 画像を取得すべき物理ディレクトリ名。参照が毎回変わると再取得が止まらないため
    // 並びを固定したキーに畳んでから配列へ戻す。
    const characterImageDirectoriesKey = React.useMemo(
        () => Array.from(new Set(characterImageDirectoryMap.values())).sort().join('\n'),
        [characterImageDirectoryMap]
    );
    // 物理ディレクトリ名→心情ごとのアイコンURL。
    // 拡張子の実在解決とハッシュ付与はバックエンドの /api/characters/{name}/images に任せる。
    const [characterIconUrls, setCharacterIconUrls] = useState<CharacterIconUrlsByDirectory>({});
    // 画像管理側での差し替え通知を受けてアイコンURLを取り直すための再取得キー
    const [iconRefreshKey, setIconRefreshKey] = useState(0);

    useEffect(() => {
        const handler = () => setIconRefreshKey(k => k + 1);
        window.addEventListener(CHARACTER_IMAGES_UPDATED_EVENT, handler);
        return () => window.removeEventListener(CHARACTER_IMAGES_UPDATED_EVENT, handler);
    }, []);

    useEffect(() => {
        // backendUrl の空文字は同一オリジン（Go 同梱フロント）を意味するため、
        // 未設定扱いにして取得を止めない。
        const directories = characterImageDirectoriesKey ? characterImageDirectoriesKey.split('\n') : [];
        if (directories.length === 0) {
            setCharacterIconUrls({});
            return;
        }

        let cancelled = false;
        (async () => {
            const entries = await Promise.all(directories.map(async (directory) => {
                try {
                    const response = await authFetch(
                        `${backendUrl}/api/characters/${encodeURIComponent(directory)}/images`
                    );
                    const data = await response.json();
                    if (!data?.success) return null;
                    return [directory, buildCharacterIconUrlMap(data.data?.images)] as const;
                } catch (error) {
                    console.error('[MessageList] Failed to fetch character icon URLs:', directory, error);
                    return null;
                }
            }));
            if (cancelled) return;

            const next: CharacterIconUrlsByDirectory = {};
            for (const entry of entries) {
                if (entry) next[entry[0]] = entry[1];
            }
            setCharacterIconUrls(next);
        })();

        return () => { cancelled = true; };
    }, [characterImageDirectoriesKey, backendUrl, iconRefreshKey]);

    // 画像生成
    // 進行中バブルのキー（`${msgId}::${turnId ?? turnIndex}`）→ 段階。複数 TURN を同時に持てる
    //（後から押した分は待機中＝予約として並ぶ。同一 TURN の二重投入だけを弾く）。
    // 表示用は発言IDごとに分けて持つ（段階が変わった発言だけを描き直すため）。
    const [generating, setGenerating] = useState<Record<string, Record<string, ImageJobStage>>>({});
    // useCallback の依存に入れずに最新値を参照するための写し。
    const generatingRef = useRef<Record<string, ImageJobStage>>({});
    const updateGeneratingStage = useCallback((messageId: string, key: string, stage: ImageJobStage | null) => {
        // 完了待ちの確認のたびに呼ばれるため、段階が同じなら何もしない。
        if ((generatingRef.current[key] ?? null) === stage) return;
        const next = { ...generatingRef.current };
        if (stage) {
            next[key] = stage;
        } else {
            delete next[key];
        }
        generatingRef.current = next;
        setGenerating(prev => {
            const stages = { ...prev[messageId] };
            if (stage) {
                stages[key] = stage;
            } else {
                delete stages[key];
            }
            return { ...prev, [messageId]: stages };
        });
    }, []);
    const [imageAttachments, setImageAttachments] = useState<Record<string, ImageAttachment[]>>({});
    const [expandedAttachment, setExpandedAttachment] = useState<ImageAttachment | null>(null);
    const [expandedMsgId, setExpandedMsgId] = useState<string | null>(null);
    // 本文の画像記法行で表示した外部画像の拡大表示（生成画像の拡大表示とは別。削除や背景設定は持たない）
    const [expandedExternalImage, setExpandedExternalImage] = useState<{ url: string; alt: string } | null>(null);
    // 拡大表示中の画像が属するバブルキー（背景の手動選択をTURN単位で保存するため）
    const [expandedTurnKey, setExpandedTurnKey] = useState<string | null>(null);
    // 拡大表示中の画像の削除確認モーダル表示・削除実行中
    const [confirmingDeleteImage, setConfirmingDeleteImage] = useState(false);
    const [deletingImage, setDeletingImage] = useState(false);
    const [showExpandedPrompt, setShowExpandedPrompt] = useState(false);
    // アンマウント後のポーリング継続・setState を止めるフラグ（04調査 中#3）。
    const disposedRef = useRef(false);
    useEffect(() => {
        disposedRef.current = false;
        return () => { disposedRef.current = true; };
    }, []);

    // トースト通知
    const { messages: toastMessages, showToast, dismissToast } = useToast();

    // 背景画像用state
    const [activeBackgroundUrl, setActiveBackgroundUrl] = useState<string | null>(null);
    // 可視中のチャットバブル（TURN）キー集合（`${msgId}::${turnId ?? turnIndex}`）。
    // スクロールのたびに変わるため、描き直しが起きないよう state では持たない。
    const visibleTurnKeysRef = useRef<Set<string>>(new Set());
    const backgroundLayoutRef = useRef<BackgroundLayout | null>(null);
    // 背景に出している（取得中を含む）画像と、その取得の番号
    const backgroundTargetRef = useRef<string | null>(null);
    const backgroundRequestRef = useRef(0);
    // バブルごとの背景画像手動選択（turnKey → attachmentのfilename。旧データはmsgIdキー）- sessionId単位でlocalStorageに永続化
    const [backgroundOverrides, setBackgroundOverrides] = useState<Record<string, string>>({});

    // sessionId変更時にlocalStorageから背景オーバーライドを読み込む
    useEffect(() => {
        if (!sessionId) {
            setBackgroundOverrides({});
            return;
        }
        try {
            const stored = localStorage.getItem(`bg-overrides-${sessionId}`);
            setBackgroundOverrides(stored ? JSON.parse(stored) : {});
        } catch {
            setBackgroundOverrides({});
        }
    }, [sessionId]);
    const containerRef = useRef<HTMLDivElement>(null);
    const useChatAreaBackground =
        settings.enableBackgroundImage &&
        (settings.backgroundImageFit ?? 'cover') === 'cover' &&
        (settings.backgroundImageScope ?? 'history') === 'chat';
    const canUseComfyUI = imageGenEnabled;
    const canUseActionChoice = isFeatureEnabled(enabledFeatures, FEATURE_ACTION_CHOICE);
    // TTS 読み上げの実行状態（開始・ポーリング・逐次再生・キャンセル・作成済み索引）。
    const buildTTSPlaylist = useStableCallback((): TTSPlaylistEntry[] =>
        messages
            .filter(m => m.role === 'agent' && m.id)
            .map(m => ({
                messageId: m.id!,
                turnIds: parseMultiCharacterResponse(m.content)
                    .map(turn => turn.turnId)
                    .filter((id): id is string => Boolean(id)),
            })));
    const tts = useTTSReading(backendUrl, sessionId ?? null, ttsEnabled, getTTSPresetVoiceDesign, buildTTSPlaylist, getTTSPresetVoiceDesignV5);
    // Sticky 停止ボタンの表示設定（tts_config.json の stopButtonEnabled）。
    // マウント時と再生開始時に読み、トグル変更は次の再生開始時に追随する。
    const [stopButtonVisible, setStopButtonVisible] = useState(false);
    // 応答単位の音声削除の確認対象（messageId。null は非表示）。
    const [ttsDeleteTarget, setTtsDeleteTarget] = useState<string | null>(null);
    useEffect(() => {
        if (!ttsEnabled) {
            setStopButtonVisible(false);
            return;
        }
        let disposed = false;
        getTTSConfig(backendUrl)
            .then(cfg => { if (!disposed) setStopButtonVisible(cfg.stopButtonEnabled); })
            .catch(() => { /* 未接続時は非表示のまま */ });
        return () => { disposed = true; };
    }, [ttsEnabled, backendUrl, tts.sequenceActive]);

    // 自動読み上げ: 応答受信の正常完了時に1応答全体を生成し、設定に従って再生する。
    // isLoading の true→false 遷移で待ちフラグを立て、
    // 履歴再読み込みで最後の agent メッセージへ ID が付いた時点で一度だけ発火する。
    // エラー応答・ユーザーの次送信・セッション切替ではフラグを破棄する。
    const autoReadArmedRef = useRef(false);
    const prevTtsLoadingRef = useRef(isLoading);
    useEffect(() => {
        if (prevTtsLoadingRef.current && !isLoading) {
            autoReadArmedRef.current = true;
        }
        prevTtsLoadingRef.current = isLoading;
    }, [isLoading]);
    useEffect(() => {
        autoReadArmedRef.current = false;
    }, [sessionId]);
    useEffect(() => {
        if (!autoReadArmedRef.current || !ttsEnabled) return;
        const last = messages[messages.length - 1];
        if (!last) return;
        if (last.role !== 'agent' || last.errorType) {
            autoReadArmedRef.current = false;
            return;
        }
        if (!last.id) return; // 履歴再読み込みによる ID 付与を待つ（フラグ維持）
        autoReadArmedRef.current = false;
        const messageId = last.id;
        // 設定取得中も生成予定として扱い、通し再生の追い越しを防ぐ。
        void tts.readMessage(messageId, true);
        // messages の更新（ID付与）を発火契機にする。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages, ttsEnabled, backendUrl]);

    // 最後がAI応答ならその先頭へ、それ以外（自分の送信直後など）は末尾へスクロールする。
    // 応答の受信後はID付与のための履歴再読み込みで messages が再度変わるため、
    // セッション・件数・本文のいずれかが変わったときだけ先頭へ動かし、読んでいる途中の引き戻しを防ぐ。
    const lastAgentScrollRef = useRef<{ sessionId: string | null | undefined; count: number; content: string } | null>(null);
    // 直前のコミットまで編集中だったセッション。編集の保存による本文変化を見分けるために使う。
    const editingSessionRef = useRef<{ sessionId: string | null | undefined } | null>(null);
    // セッション画面が隠れている間（ほかの画面を開いている間）はスクロールが効かないため、
    // そのときの位置合わせは保留し、表示されたときに 1 回だけ行う。
    const alignTo = useDeferredAlign<'end' | 'last'>(active, (target) => {
        if (target === 'end') {
            messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
            return;
        }
        containerRef.current
            ?.querySelector('[data-msg-last="true"]')
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    useEffect(() => {
        const last = messages[messages.length - 1];
        // 編集の保存で本文が変わっただけなら、編集していたバブルの位置に留めるため動かさない。
        const editing = editingSessionRef.current;
        if (!editingState && editing && editing.sessionId === sessionId) {
            if (last?.role === 'agent') {
                lastAgentScrollRef.current = { sessionId, count: messages.length, content: last.content };
            }
            return;
        }
        if (last?.role !== 'agent') {
            lastAgentScrollRef.current = null;
            alignTo('end');
            return;
        }
        const prev = lastAgentScrollRef.current;
        if (prev && prev.sessionId === sessionId && prev.count === messages.length && prev.content === last.content) return;
        lastAgentScrollRef.current = { sessionId, count: messages.length, content: last.content };
        alignTo('last');
        // 編集の開始・取り消しでは動かさないため、editingState は発火契機にしない。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages, sessionId]);

    // 上のスクロール処理より後に置き、保存と同じコミットでは更新前の値を読ませる。
    useEffect(() => {
        editingSessionRef.current = editingState ? { sessionId } : null;
    }, [editingState, sessionId]);

    useEffect(() => {
        onActiveBackgroundChange?.(useChatAreaBackground ? activeBackgroundUrl : null);
        return () => onActiveBackgroundChange?.(null);
    }, [activeBackgroundUrl, onActiveBackgroundChange, useChatAreaBackground]);

    // セッション変更時に添付画像を読み込む
    useEffect(() => {
        if (!sessionId) return;
        if (!canUseComfyUI) {
            setImageAttachments({});
            return;
        }
        (async () => {
            try {
                const all = await getAllImageAttachments(backendUrl, sessionId);
                setImageAttachments(all);
            } catch { /* 無視 */ }
        })();
    }, [sessionId, backendUrl, canUseComfyUI]);

    // AI 分析結果の保持状況（サーバーが今選んでいる生成方式とモデルの世代の分）。破棄ボタンの押せる・押せないに使う。
    // 取れないときは保持なしとして扱う（破棄ボタンは押せないだけで、画像生成には影響しない）。
    const [imageAnalysis, setImageAnalysis] = useState<ImageAnalysisStatus | null>(null);
    // 取り直しの途中でセッションが切り替わったら、古いセッションの結果で上書きしない。
    const sessionIdRef = useRef(sessionId);
    sessionIdRef.current = sessionId;
    const refreshImageAnalysis = useStableCallback(async () => {
        if (!sessionId || !canUseComfyUI) {
            setImageAnalysis(null);
            return;
        }
        const requestedSessionId = sessionId;
        try {
            const status = await getImageAnalysisStatus(backendUrl, requestedSessionId);
            if (!disposedRef.current && sessionIdRef.current === requestedSessionId) setImageAnalysis(status);
        } catch {
            if (!disposedRef.current && sessionIdRef.current === requestedSessionId) setImageAnalysis(null);
        }
    });

    // セッション変更・生成方式の切り替え時に保持状況を読み込む。
    useEffect(() => {
        setImageAnalysis(null);
        void refreshImageAnalysis();
    }, [sessionId, backendUrl, canUseComfyUI, imageBackend, refreshImageAnalysis]);

    // 保持はモデルの世代ごとに分かれているため、使用モデルが変わったときも取り直す。
    useEffect(() => {
        const handler = () => { void refreshImageAnalysis(); };
        window.addEventListener(IMAGE_MODEL_CHANGED_EVENT, handler);
        return () => window.removeEventListener(IMAGE_MODEL_CHANGED_EVENT, handler);
    }, [refreshImageAnalysis]);

    // 背景画像の判定。スクロール中に何度も呼ばれるため、描き直しを起こさずに調べ、
    // 出す画像が変わったときだけ切り替える。
    // 画面中央に最も近いチャットバブル（TURN）を基準にし、中央バブルに画像がなければ
    // メッセージ境界を越えて上のバブルへ遡り、最初に画像を持つバブルの画像を表示する
    //（下方向へは探さない）。
    const evaluateBackground = useStableCallback(() => {
        const clearBackground = () => {
            backgroundTargetRef.current = null;
            backgroundRequestRef.current += 1;
            setActiveBackgroundUrl(null);
        };
        if (!settings.enableBackgroundImage || visibleTurnKeysRef.current.size === 0) {
            clearBackground();
            return;
        }
        const container = containerRef.current;
        if (!container) return;

        let layout = backgroundLayoutRef.current;
        // 編集などでバブルの要素が入れ替わっていたら作り直す
        const isStale = () => Array.from(visibleTurnKeysRef.current).some(key =>
            layout?.indexesByTurnKey.get(key)?.some(i => !layout?.turnEls[i].isConnected));
        if (!layout || isStale()) {
            layout = buildBackgroundLayout(container, imageAttachments, messages);
            backgroundLayoutRef.current = layout;
        }
        const { turnEls, indexesByTurnKey, attachmentsByTurnKey } = layout;

        // 可視バブルのうち中央に最も近いもの（画像の有無は問わない。同じ近さなら上のバブル）
        const containerRect = container.getBoundingClientRect();
        const containerCenter = containerRect.top + containerRect.height / 2;
        let centerIdx = -1;
        let closestDistance = Infinity;
        for (const key of visibleTurnKeysRef.current) {
            for (const i of indexesByTurnKey.get(key) ?? []) {
                const rect = turnEls[i].getBoundingClientRect();
                const distance = Math.abs(rect.top + rect.height / 2 - containerCenter);
                if (distance < closestDistance || (distance === closestDistance && i < centerIdx)) {
                    closestDistance = distance;
                    centerIdx = i;
                }
            }
        }

        // 中央バブルから上方向へ遡り、最初に画像を持つバブルを採用
        let targetEl: HTMLElement | null = null;
        for (let i = centerIdx; i >= 0; i--) {
            const key = turnEls[i].dataset.turnKey;
            if (key && (attachmentsByTurnKey.get(key)?.length ?? 0) > 0) {
                targetEl = turnEls[i];
                break;
            }
        }

        const targetKey = targetEl?.dataset.turnKey;
        if (!targetKey || !sessionId) {
            clearBackground();
            return;
        }
        const attachments = attachmentsByTurnKey.get(targetKey)!;
        // 手動選択はバブルキー優先、旧形式（msgId単位）へフォールバック
        const targetMsgId = targetEl?.dataset.msgId;
        const overrideFilename = backgroundOverrides[targetKey]
            ?? (targetMsgId ? backgroundOverrides[targetMsgId] : undefined);
        const targetAtt = overrideFilename
            ? attachments.find(a => a.filename === overrideFilename) || attachments[0]
            : attachments[0];
        const target = getImageUrl(backendUrl, sessionId, targetAtt.filename);
        if (backgroundTargetRef.current === target) return;
        backgroundTargetRef.current = target;
        // 認証付き取得（<img> と同じ理由で直URLは公開ビルドで401になる）。
        // 非同期解決のため、対象が変わった後の遅延反映は番号で見分けて捨てる。
        const request = ++backgroundRequestRef.current;
        resolveAuthedImageUrl(backendUrl, sessionId, targetAtt.filename)
            .then(url => { if (backgroundRequestRef.current === request) setActiveBackgroundUrl(url); })
            .catch(() => {
                // 取得失敗時は現在の背景を維持し、次の判定でもう一度取得する
                if (backgroundRequestRef.current === request) backgroundTargetRef.current = null;
            });
    });

    // バブルの並びは描き直しで変わりうるため、控えは描き直すたびに捨てる（次の判定で作り直す）。
    useEffect(() => {
        backgroundLayoutRef.current = null;
    });

    // IntersectionObserver: チャットバブル（TURN）の可視判定
    useEffect(() => {
        if (!settings.enableBackgroundImage) return;
        const container = containerRef.current;
        if (!container) return;

        const observer = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    const turnKey = (entry.target as HTMLElement).dataset.turnKey;
                    if (!turnKey) continue;
                    if (entry.isIntersecting) {
                        visibleTurnKeysRef.current.add(turnKey);
                    } else {
                        visibleTurnKeysRef.current.delete(turnKey);
                    }
                }
                evaluateBackground();
            },
            { root: container, threshold: 0 }
        );

        // 現在のバブル要素を全て監視
        for (const el of container.querySelectorAll('[data-turn-key]')) {
            observer.observe(el);
        }

        return () => observer.disconnect();
    }, [settings.enableBackgroundImage, messages, imageAttachments, evaluateBackground]);

    useEffect(() => {
        evaluateBackground();
    }, [imageAttachments, settings.enableBackgroundImage, backendUrl, sessionId, backgroundOverrides, evaluateBackground]);

    // スクロール時に背景を再評価（IntersectionObserverのコールバック外）
    useEffect(() => {
        if (!settings.enableBackgroundImage) return;
        const container = containerRef.current;
        if (!container) return;

        let ticking = false;
        const handleScroll = () => {
            if (!ticking) {
                requestAnimationFrame(() => {
                    evaluateBackground();
                    ticking = false;
                });
                ticking = true;
            }
        };

        container.addEventListener('scroll', handleScroll, { passive: true });
        return () => container.removeEventListener('scroll', handleScroll);
    }, [settings.enableBackgroundImage, evaluateBackground]);

    // ほかの会話へ移ったときと画面を閉じたときに、前の会話の画像を手放す（背景を先に消す）。
    useEffect(() => {
        if (!sessionId) return;
        return () => {
            backgroundTargetRef.current = null;
            backgroundRequestRef.current += 1;
            setActiveBackgroundUrl(null);
            releaseSessionImages(backendUrl, sessionId);
        };
    }, [backendUrl, sessionId]);

    // 画像生成の投入（ジョブ送信のみ。返る jobId で完了待ちへ続ける）。
    // turnId / turnIndex は対象のチャットバブル（TURN）の指定（turnId優先）。
    // 同一 TURN の二重投入だけを防ぎ、別 TURN は待機中（予約）として続けて投入できる。
    // 二重投入と 409（サーバー側で処理中）は null を返し、それ以外の投入失敗は投げる。
    // 投入と完了待ちを分けているのは、応答時の自動投入で「投入だけを上から順に待ち、
    // 完了待ちは TURN ごとに並行させる」ため（完了まで順に待つと 1 枚目の完了後に
    // 2 枚目を投入する形になり、順序は守れても大幅に遅くなる）。
    const submitGenerate = useCallback(async (messageId: string, turnId: string | null, turnIndex: number): Promise<string | null> => {
        // backendUrl は同梱ビルドでは空文字（同一オリジン相対）なのでガード対象にしない
        const key = `${messageId}::${turnId ?? turnIndex}`;
        if (!canUseComfyUI || !sessionId || generatingRef.current[key]) return null;
        updateGeneratingStage(messageId, key, 'reserved');
        try {
            // ジョブ送信（即座にjobIdが返る）
            const submitted = await generateFromChat(backendUrl, sessionId, messageId, turnId, turnIndex);
            console.log('[Frontend] Image-generate job submitted:', submitted.jobId);
            return submitted.jobId;
        } catch (e: any) {
            if (!disposedRef.current) {
                updateGeneratingStage(messageId, key, null);
            }
            // 409: 既に処理中 → 重複扱い（何もしない）
            if (e.response?.status === 409) {
                console.log('[Frontend] Image-generate already in progress');
                return null;
            }
            throw e;
        }
    }, [canUseComfyUI, sessionId, backendUrl, updateGeneratingStage]);

    // 画像生成の完了待ち（ポーリング。添付の反映・失敗の通知・進行表示の解除まで行う）。
    const pollGenerate = useCallback(async (key: string, messageId: string, submittedJobId: string) => {
        let jobId = submittedJobId;
        try {
            // ポーリング（2秒間隔）。試行回数は実行中の段階だけ数え（最大5分）、
            // 待機中（予約・生成待ち）は時間を消費しない。分析ジョブが完了して
            // 後続の生成ジョブが返ったら、そちらのポーリングへ乗り換える。
            const maxAttempts = 150;
            let attempts = 0;
            while (attempts < maxAttempts) {
                await new Promise(r => setTimeout(r, 2000));
                // アンマウント後はポーリングを打ち切る（04調査 中#3）。
                if (disposedRef.current) return;
                let statusData: any;
                try {
                    const statusRes = await axiosLib.get(`${backendUrl}/api/chat/status/${jobId}`);
                    statusData = statusRes.data;
                } catch {
                    attempts++;
                    continue;
                }
                const { status, stage, nextJobId, imageAttachment, error } = statusData;
                if (status === 'pending') {
                    updateGeneratingStage(messageId, key, stage === 'render-waiting' ? 'render-waiting' : 'reserved');
                    continue;
                }
                if (status === 'processing') {
                    updateGeneratingStage(messageId, key, stage === 'analyzing' || stage === 'rendering' ? stage : 'processing');
                    attempts++;
                    continue;
                }
                if (status === 'completed') {
                    if (nextJobId) {
                        // 分析完了 → 後続の生成ジョブへ乗り換える
                        jobId = nextJobId;
                        attempts = 0;
                        updateGeneratingStage(messageId, key, 'render-waiting');
                        continue;
                    }
                    if (imageAttachment) {
                        setImageAttachments(prev => ({
                            ...prev,
                            [messageId]: [...(prev[messageId] || []), imageAttachment],
                        }));
                    }
                    return;
                } else if (status === 'error') {
                    console.error('[Frontend] Image-generate job failed:', error);
                    showToast(resolveBackendError(uiCatalog, error) || t(MESSAGE_LIST_I18N_KEYS.imageGenerateFailed));
                    return;
                } else if (status === 'canceled') {
                    // キャンセル済みジョブはタイムアウトまで回さず即終了する（04調査 中#3）。
                    console.log('[Frontend] Image-generate job canceled:', jobId);
                    return;
                }
                attempts++;
            }
            showToast(t(MESSAGE_LIST_I18N_KEYS.imageGenerateTimeout));
        } catch (e: any) {
            console.error('[Frontend] Image-generate polling failed:', e);
            if (!disposedRef.current) {
                showToast(e.message || t(MESSAGE_LIST_I18N_KEYS.imageGenerateError));
            }
        } finally {
            if (!disposedRef.current) {
                updateGeneratingStage(messageId, key, null);
                // 分析が保持されたかを反映する（分析後に生成で失敗しても保持は残るため、成否を問わず取り直す）。
                void refreshImageAnalysis();
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [backendUrl, showToast, uiCatalog, updateGeneratingStage, refreshImageAnalysis]);

    // 画像生成ハンドラ（手動押下: 投入 → 完了待ち）
    const handleGenerate = useCallback(async (messageId: string, turnId: string | null, turnIndex: number) => {
        const key = `${messageId}::${turnId ?? turnIndex}`;
        try {
            const jobId = await submitGenerate(messageId, turnId, turnIndex);
            if (jobId === null) return;
            await pollGenerate(key, messageId, jobId);
        } catch (e: any) {
            console.error('[Frontend] Image-generate request failed:', e);
            if (!disposedRef.current) {
                showToast(e.message || t(MESSAGE_LIST_I18N_KEYS.imageGenerateError));
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [submitGenerate, pollGenerate, showToast, uiCatalog]);

    // 自動画像生成（応答受信の正常完了時に、その応答の各 TURN へ上から順に画像生成を投入する）。
    // 発火判定は自動読み上げと同じ: isLoading の true→false 遷移で待ちフラグを立て、
    // 履歴再読み込みで最後の agent メッセージへ ID が付いた時点で一度だけ発火する。
    // エラー応答・セッション切替ではフラグを破棄する。
    // 投入前に ComfyUI の死活を確認し、応答が無ければトーストを一度出して何も積まない。
    // 投入だけを上から順に待ち（ジョブキューは投入順に処理するため上から順に生成される）、
    // 完了待ちは TURN ごとに並行させる。
    const autoImageArmedRef = useRef(false);
    const prevImageLoadingRef = useRef(isLoading);
    // 発火時点の会話設定を読むため、最新の供給関数を ref で保持する（effect の依存に入れない）。
    const getAutoImageExcludedCharactersRef = useRef(getAutoImageExcludedCharacters);
    getAutoImageExcludedCharactersRef.current = getAutoImageExcludedCharacters;
    useEffect(() => {
        if (prevImageLoadingRef.current && !isLoading) {
            autoImageArmedRef.current = true;
        }
        prevImageLoadingRef.current = isLoading;
    }, [isLoading]);
    useEffect(() => {
        autoImageArmedRef.current = false;
    }, [sessionId]);
    useEffect(() => {
        if (!autoImageArmedRef.current || !canUseComfyUI) return;
        const last = messages[messages.length - 1];
        if (!last) return;
        if (last.role !== 'agent' || last.errorType) {
            autoImageArmedRef.current = false;
            return;
        }
        if (!last.id) return; // 履歴再読み込みによる ID 付与を待つ（フラグ維持）
        autoImageArmedRef.current = false;
        const messageId = last.id;
        // キャラクター毎に対象外へ設定された TURN は予約しない（従来形式の character 無し TURN は対象）。
        // 対象の TURN が一つも無ければ、死活チェックもトーストも行わない。
        const excludedCharacters = getAutoImageExcludedCharactersRef.current?.() ?? new Set<string>();
        const targetTurns = parseMultiCharacterResponse(last.content)
            .filter(turn => !turn.character || !excludedCharacters.has(turn.character));
        if (targetTurns.length === 0) return;
        void (async () => {
            // トグルはドロワーで随時変わるため、発火のたびに現在値を確認する。
            // 設定が読めない（連携モジュール未稼働など）ときは静かに何もしない。
            let connectionUrl = '';
            let useApiService = false;
            let apiService: ApiServiceId = 'novelai';
            try {
                const cfg = await getComfyUIConfig(backendUrl);
                if (!cfg.autoGenerateEnabled) return;
                connectionUrl = (cfg.connectionUrl || '').trim();
                useApiService = cfg.imageBackend === 'api';
                apiService = (cfg.apiService as ApiServiceId) || 'novelai';
            } catch (error) {
                console.error('[MessageList] auto image generate config check failed:', error);
                return;
            }
            if (disposedRef.current) return;
            // 死活チェック（選択中のバックエンドに応じて分岐。応答が無ければ予約しない）。
            // API サービスはアカウント情報の取得で確かめる（トークン未設定・接続不可はここで止まる）。
            let alive = false;
            if (useApiService) {
                try {
                    alive = (await getApiServiceBalance(backendUrl, apiService)).success;
                } catch (error) {
                    console.error('[MessageList] auto image generate api service check failed:', error);
                }
            } else if (connectionUrl) {
                try {
                    alive = (await testComfyUIConnection(backendUrl, connectionUrl)).success;
                } catch (error) {
                    console.error('[MessageList] auto image generate connection check failed:', error);
                }
            }
            if (disposedRef.current) return;
            if (!alive) {
                showToast(t(useApiService ? MESSAGE_LIST_I18N_KEYS.imageAutoSkippedApi : MESSAGE_LIST_I18N_KEYS.imageAutoSkipped));
                return;
            }
            // 各 TURN へ上から順に投入。二重投入・409 の TURN は飛ばし、
            // それ以外の投入失敗は残りを打ち切る（ComfyUI 側が途中で落ちた場合に積み続けないため）。
            try {
                for (const turn of targetTurns) {
                    if (disposedRef.current) return;
                    const jobId = await submitGenerate(messageId, turn.turnId, turn.index);
                    if (jobId === null) continue;
                    void pollGenerate(`${messageId}::${turn.turnId ?? turn.index}`, messageId, jobId);
                }
            } catch (error: any) {
                console.error('[MessageList] auto image generate submit failed:', error);
                if (!disposedRef.current) {
                    showToast(error?.message || t(MESSAGE_LIST_I18N_KEYS.imageGenerateError));
                }
            }
        })();
        // submitGenerate / pollGenerate は useCallback 済み。messages の更新（ID付与）を発火契機にする。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages, canUseComfyUI, backendUrl]);

    const openExpandedImage = (attachment: ImageAttachment, msgId?: string, turnKey?: string) => {
        setExpandedAttachment(attachment);
        setExpandedMsgId(msgId || null);
        setExpandedTurnKey(turnKey || null);
        setShowExpandedPrompt(false);
    };

    const closeExpandedImage = () => {
        setExpandedAttachment(null);
        setShowExpandedPrompt(false);
        setConfirmingDeleteImage(false);
    };

    // 拡大表示中の画像を削除（確認モーダルからの実行）
    const handleDeleteExpandedImage = async () => {
        if (!sessionId || !expandedMsgId || !expandedAttachment || deletingImage) return;
        const msgId = expandedMsgId;
        const attachmentId = expandedAttachment.id;
        setDeletingImage(true);
        try {
            await deleteImageAttachment(backendUrl, sessionId, msgId, attachmentId);
            // 一覧から除去（背景はimageAttachments変更で自動再評価される）
            setImageAttachments(prev => {
                const rest = (prev[msgId] ?? []).filter(a => a.id !== attachmentId);
                const next = { ...prev };
                if (rest.length === 0) {
                    delete next[msgId];
                } else {
                    next[msgId] = rest;
                }
                return next;
            });
            closeExpandedImage();
        } catch (e: any) {
            console.error('[Frontend] Image-attachment delete failed:', e);
            showToast(t(MESSAGE_LIST_I18N_KEYS.deleteImageFailed));
        } finally {
            setDeletingImage(false);
        }
    };

    // チャットバブルの AI 分析結果を破棄する（サーバーが今選んでいる生成方式の分だけ。もう一方は残る）。
    const handleDiscardAnalysis = async (messageId: string, turnId: string | null, turnIndex: number) => {
        if (!sessionId) return;
        try {
            await deleteImageAnalysis(backendUrl, sessionId, messageId, turnId, turnIndex);
        } catch (e: any) {
            console.error('[Frontend] Image-analysis discard failed:', e);
            if (!disposedRef.current) {
                showToast(t(MESSAGE_LIST_I18N_KEYS.imageAnalysisDiscardFailed));
            }
        }
        await refreshImageAnalysis();
    };

    // React.memo化したMessageItemに渡すコールバックの参照を安定化する
    // （親の再レンダーで関数が再生成されてもmemoが壊れないようにする）
    const stableOnEditStart = useStableCallback(onEditStart);
    const stableOnEditCancel = useStableCallback(onEditCancel);
    const stableOnEditSave = useStableCallback(onEditSave);
    const stableOnEditChange = useStableCallback(onEditChange);
    const stableOnRegenerate = useStableCallback(onRegenerate);
    const stableOnRegenerateWithModel = useStableCallback(onRegenerateWithModel);
    const stableOnGenerate = useStableCallback(handleGenerate);
    const stableOnDiscardAnalysis = useStableCallback(handleDiscardAnalysis);
    const stableOnOpenImage = useStableCallback(openExpandedImage);
    const stableOnOpenExternalImage = useStableCallback((url: string, alt: string) => setExpandedExternalImage({ url, alt }));
    const closeExternalImage = () => setExpandedExternalImage(null);
    // 外部画像の拡大表示中は Esc でも閉じる
    useEffect(() => {
        if (!expandedExternalImage) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setExpandedExternalImage(null);
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [expandedExternalImage]);
    // 1応答全体の読み上げ（P3拡張）: 生成を開始しつつ（生成済み・音声未紐づけTURNは
    // サーバー側スキップ）、応答ひと塊の先頭TURNから通し再生する。全部生成済みで
    // ジョブが立たない場合も通し再生は開始する。TURN単位は従来どおり。
    const handleTTSStart = (messageId: string, turnId?: string) => {
        if (turnId) {
            void tts.start(messageId, turnId);
            return;
        }
        void tts.readMessage(messageId);
    };
    const stableOnOpenMuseLogin = useStableCallback(() => onOpenMuseLogin?.());
    const stableOnTTSStart = useStableCallback(handleTTSStart);
    const stableOnTTSCancel = useStableCallback(tts.cancel);
    // 個別TURNの再生（要件14.1「続きを自動再生」）: トグルONならそのTURNから通し再生に
    // 入り、応答の区切りを跨いで後続の音声の生成待ち・探索を続ける。OFFは1本だけ。
    const handleTTSPlayFinal = (messageId: string, turnId: string) => {
        void (async () => {
            let autoAdvance = false;
            try {
                const cfg = await getTTSConfig(backendUrl);
                autoAdvance = cfg.autoAdvanceEnabled;
                setStopButtonVisible(cfg.stopButtonEnabled);
            } catch {
                // 設定が読めなくても1本再生は続行する。
            }
            if (autoAdvance) {
                // 個別の再生は人の明示操作。鳴っているものを止めて切り替える。
                tts.startSequence(messageId, buildTTSPlaylist(), { autoAdvance: true, startTurnId: turnId, mode: 'interrupt' });
            } else {
                tts.playFinal(messageId, turnId);
            }
        })();
    };
    const stableOnTTSPlayFinal = useStableCallback(handleTTSPlayFinal);
    const stableOnTTSStopFinal = useStableCallback(tts.stopFinal);
    const stableOnTTSStopPlayback = useStableCallback(tts.stopPlayback);
    const stableOnTTSDeleteAudio = useStableCallback((messageId: string) => setTtsDeleteTarget(messageId));

    // 再生成は最後のユーザーの発言より後の応答を作り直す（サーバーが切り落とす範囲と同じ）
    const remakingFrom = isRegenerating ? messages.map(m => m.role).lastIndexOf('user') + 1 : messages.length;

    return (
        <div ref={containerRef} {...{ [MESSAGE_SCROLL_ATTRIBUTE]: '' }} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 relative">
            {/* 背景画像 */}
            {!useChatAreaBackground && activeBackgroundUrl && (
                <div
                    className="fixed pointer-events-none z-0"
                    style={{
                        top: containerRef.current?.getBoundingClientRect().top ?? 0,
                        left: containerRef.current?.getBoundingClientRect().left ?? 0,
                        width: containerRef.current?.offsetWidth ?? '100%',
                        height: containerRef.current?.offsetHeight ?? '100%',
                    }}
                >
                    <img
                        src={activeBackgroundUrl}
                        alt=""
                        className={`w-full h-full ${(settings.backgroundImageFit ?? 'cover') === 'cover' ? 'object-cover' : 'object-contain'}`}
                        style={{ opacity: settings.backgroundImageOpacity ?? 1.0 }}
                    />
                </div>
            )}
            {messages.map((msg, i) => (
                <React.Fragment key={msg.id ?? `idx-${i}`}>
                    <MessageItem
                        msg={msg}
                        isLast={i === messages.length - 1}
                        settings={settings}
                        editingState={editingState && msg.id && editingState.messageId === msg.id ? editingState : null}
                        attachments={msg.id ? imageAttachments[msg.id] : undefined}
                        generating={msg.id ? generating[msg.id] : undefined}
                        canUseComfyUI={canUseComfyUI}
                        isLoading={isLoading}
                        isRemaking={i >= remakingFrom}
                        isSummarizing={isSummarizing}
                        editNote={summaryMarker && i <= summaryMarker.index ? summaryMarker.editNote : undefined}
                        backendUrl={backendUrl}
                        sessionId={sessionId}
                        characterImageDirectoryMap={characterImageDirectoryMap}
                        characterIconUrls={characterIconUrls}
                        hasActiveBackground={!!activeBackgroundUrl}
                        onEditStart={stableOnEditStart}
                        onEditCancel={stableOnEditCancel}
                        onEditSave={stableOnEditSave}
                        onEditChange={stableOnEditChange}
                        onRegenerate={stableOnRegenerate}
                        onRegenerateWithModel={stableOnRegenerateWithModel}
                        regenerateClaudeEffort={regenerateClaudeEffort}
                        regenerateAntigravityThinking={regenerateAntigravityThinking}
                        regenerateMuseEffort={regenerateMuseEffort}
                        onOpenMuseLogin={onOpenMuseLogin ? stableOnOpenMuseLogin : undefined}
                        models={models}
                        selectedModel={selectedModel}
                        selectedModelProvider={selectedModelProvider}
                        onGenerate={stableOnGenerate}
                        analysisTurnKeys={msg.id ? imageAnalysis?.turns[msg.id] : undefined}
                        onDiscardAnalysis={stableOnDiscardAnalysis}
                        onOpenImage={stableOnOpenImage}
                        onOpenExternalImage={stableOnOpenExternalImage}
                        uiCatalog={uiCatalog}
                        ttsEnabled={ttsEnabled}
                        ttsEmojiList={ttsEmojiList}
                        ttsTagList={ttsTagList}
                        ttsIndex={tts.index}
                        ttsActiveKeys={tts.activeKeys}
                        ttsCancellingKeys={tts.cancellingKeys}
                        ttsActiveMessageIds={tts.activeMessageIds}
                        ttsNotice={tts.notice}
                        ttsPlayingFinalKey={tts.playingFinalKey}
                        ttsSequenceActive={tts.sequenceActive}
                        ttsSequenceCurrentKey={tts.sequenceCurrentKey}
                        onTTSStart={stableOnTTSStart}
                        onTTSCancel={stableOnTTSCancel}
                        onTTSPlayFinal={stableOnTTSPlayFinal}
                        onTTSStopFinal={stableOnTTSStopFinal}
                        onTTSStopPlayback={stableOnTTSStopPlayback}
                        onTTSDeleteAudio={stableOnTTSDeleteAudio}
                    />
                    {summaryMarker?.index === i && (
                        <div className="relative z-[1] flex items-center gap-3">
                            <span className="flex-1 border-t border-line-strong" />
                            <button
                                type="button"
                                onClick={summaryMarker.onOpen}
                                className="px-3 py-1 rounded-full text-xs bg-surface border border-line-strong text-fg-muted hover:text-fg hover:bg-surface-2 transition-colors"
                            >
                                {summaryMarker.label}
                            </button>
                            <span className="flex-1 border-t border-line-strong" />
                        </div>
                    )}
                </React.Fragment>
            ))}

            {/* 行動選択肢（支援者向け）: 最新のAI応答直下に表示。選択して送信すると
                その行動を取ったとしてAIへ返る。「その他」は選択解除＝通常の自由入力。 */}
            {canUseActionChoice && !isLoading && actionChoices && actionChoices.length > 0 && (
                <div className="relative z-[1] max-w-3xl mr-auto pl-11 space-y-2">
                    <div className="text-xs text-fg-muted">{t(MESSAGE_LIST_I18N_KEYS.actionChoiceTitle)}</div>
                    <div className="flex flex-col gap-2">
                        {actionChoices.map((choice, i) => (
                            <button
                                key={`choice-${i}`}
                                onClick={() => onSelectChoice?.(selectedChoice === choice ? null : choice)}
                                className={`text-left px-3 py-2 rounded-lg border text-sm transition-colors ${
                                    selectedChoice === choice
                                        ? 'bg-accent-soft border-accent text-fg'
                                        : 'bg-panel/60 border-line-strong text-fg hover:border-accent hover:text-fg'
                                }`}
                            >
                                {choice}
                            </button>
                        ))}
                        <button
                            onClick={() => onSelectChoice?.(null)}
                            className={`text-left px-3 py-2 rounded-lg border text-sm transition-colors ${
                                selectedChoice === null
                                    ? 'bg-surface-2 border-line-strong text-fg'
                                    : 'bg-panel/60 border-line-strong text-fg-muted hover:border-line-strong hover:text-fg'
                            }`}
                        >
                            {t(MESSAGE_LIST_I18N_KEYS.actionChoiceOther)}
                        </button>
                    </div>
                </div>
            )}
            <div ref={messagesEndRef} />

            {/* 再生停止ボタン（P3拡張: Tier充足×TTS連携済み×停止ボタン設定ON×再生中のみ。
                押下で再生だけ止める（生成ジョブは継続）。一覧末尾に sticky で張り付き、
                チャット入力欄のすぐ上に常時見える。地は他の浮きボタンと同じ暗いガラス地で、
                縁・文字・アイコンだけ赤にして読み上げ系（オレンジ）と見分ける。
                h-0 の常設ラッパーで space-y-4 のガタつきを避ける。 */}
            <div className="sticky bottom-0 z-40 h-0 flex justify-end pointer-events-none">
                {ttsEnabled && stopButtonVisible && (tts.sequenceActive || tts.playingFinalKey !== null) && (
                    <button
                        onClick={() => tts.stopPlayback()}
                        className="pointer-events-auto -translate-y-full flex items-center gap-1.5 px-4 py-2.5 text-sm bg-panel/90 border border-danger text-danger hover:bg-danger/10 rounded-full shadow-lg transition-colors"
                        title={resolveMessage(uiCatalog, 'tts.button.stopPlayback', '再生を停止')}
                    >
                        <Square size={14} />
                        {resolveMessage(uiCatalog, 'tts.button.stopPlayback', '再生を停止')}
                    </button>
                )}
            </div>

            {/* 応答単位の音声削除の確認ダイアログ（要件10章。確認操作はフロント側の責務） */}
            <ConfirmDialog
                isOpen={ttsDeleteTarget !== null}
                title={resolveMessage(uiCatalog, 'tts.deleteAudio.confirmTitle', '生成音声の削除')}
                message={resolveMessage(uiCatalog, 'tts.deleteAudio.confirmMessage', 'この応答の生成音声を削除しますか？')}
                onYes={() => {
                    const target = ttsDeleteTarget;
                    setTtsDeleteTarget(null);
                    if (target) {
                        void tts.deleteMessageAudio(target).then(ok => {
                            // 削除の失敗は無音で流さず、その場で知らせる。
                            if (!ok) showToast(resolveMessage(uiCatalog, 'tts.deleteAudio.failed', '音声を削除できませんでした'));
                        });
                    }
                }}
                onNo={() => setTtsDeleteTarget(null)}
                onCancel={() => setTtsDeleteTarget(null)}
                uiCatalog={uiCatalog}
            />

            {/* 本文画像（画像記法行）の拡大表示。閉じる操作はボタン・背景クリック・Esc */}
            {expandedExternalImage && (
                <div
                    className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 cursor-pointer"
                    onClick={closeExternalImage}
                >
                    <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                closeExternalImage();
                            }}
                            className="p-2 rounded-lg bg-bg/80 border border-line-strong text-fg hover:text-fg hover:border-danger transition-colors"
                            title={t(MESSAGE_LIST_I18N_KEYS.close)}
                        >
                            <X size={18} />
                        </button>
                    </div>
                    <img
                        src={expandedExternalImage.url}
                        alt={expandedExternalImage.alt}
                        referrerPolicy="no-referrer"
                        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
                        onClick={e => e.stopPropagation()}
                        onError={closeExternalImage}
                    />
                </div>
            )}

            {/* 画像拡大表示モーダル */}
            {expandedAttachment && sessionId && (
                <div
                    className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 cursor-pointer"
                    onClick={closeExpandedImage}
                >
                    <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
                        {/* 背景に設定ボタン */}
                        {settings.enableBackgroundImage && expandedMsgId && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setBackgroundOverrides(prev => {
                                        // TURN単位のキーで保存（旧データのmsgIdキーは読み取り時にフォールバック参照）
                                        const next = { ...prev, [expandedTurnKey ?? expandedMsgId]: expandedAttachment.filename };
                                        if (sessionId) {
                                            try { localStorage.setItem(`bg-overrides-${sessionId}`, JSON.stringify(next)); } catch {}
                                        }
                                        return next;
                                    });
                                    closeExpandedImage();
                                }}
                                className="p-2 rounded-lg bg-bg/80 border border-line-strong text-fg hover:text-fg hover:border-accent transition-colors"
                                title={t(MESSAGE_LIST_I18N_KEYS.setAsBackground)}
                            >
                                <ImageIcon size={18} />
                            </button>
                        )}
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setShowExpandedPrompt(prev => !prev);
                            }}
                            className="p-2 rounded-lg bg-bg/80 border border-line-strong text-fg hover:text-fg hover:border-accent transition-colors"
                            title={t(MESSAGE_LIST_I18N_KEYS.showPositivePrompt)}
                        >
                            <FileText size={18} />
                        </button>
                        {/* 削除ボタン（削除にはメッセージIDが必要） */}
                        {expandedMsgId && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmingDeleteImage(true);
                                }}
                                className="p-2 rounded-lg bg-bg/80 border border-line-strong text-fg hover:text-fg hover:border-danger transition-colors"
                                title={t(MESSAGE_LIST_I18N_KEYS.deleteImage)}
                            >
                                <Trash2 size={18} />
                            </button>
                        )}
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                closeExpandedImage();
                            }}
                            className="p-2 rounded-lg bg-bg/80 border border-line-strong text-fg hover:text-fg hover:border-danger transition-colors"
                            title={t(MESSAGE_LIST_I18N_KEYS.close)}
                        >
                            <X size={18} />
                        </button>
                    </div>
                    <AuthImg
                        backendUrl={backendUrl}
                        sessionId={sessionId!}
                        filename={expandedAttachment.filename}
                        alt={t(MESSAGE_LIST_I18N_KEYS.expandedImageAlt)}
                        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
                        onClick={e => e.stopPropagation()}
                    />
                    {showExpandedPrompt && (
                        <div
                            className="absolute top-16 right-4 z-30 w-[min(560px,calc(100vw-2rem))] max-h-[70vh] overflow-auto rounded-lg border border-line-strong bg-bg/95 shadow-2xl p-4 cursor-default"
                            onClick={e => e.stopPropagation()}
                        >
                            <div className="flex items-center justify-between gap-3 mb-3">
                                <h3 className="text-sm font-semibold text-fg">{t(MESSAGE_LIST_I18N_KEYS.positivePrompt)}</h3>
                                <button
                                    onClick={() => setShowExpandedPrompt(false)}
                                    className="p-1 text-fg-muted hover:text-fg transition-colors"
                                    title={t(MESSAGE_LIST_I18N_KEYS.close)}
                                >
                                    <X size={16} />
                                </button>
                            </div>
                            <pre className="whitespace-pre-wrap break-words text-xs leading-relaxed text-fg font-mono">
                                {expandedAttachment.resolvedPrompt?.positive || t(MESSAGE_LIST_I18N_KEYS.noSavedPositivePrompt)}
                            </pre>
                            {/* API サービス生成の注意（無料枠超過・日本語・参照画像無視・人数超過など）と生成条件 */}
                            {expandedAttachment.warnings && expandedAttachment.warnings.length > 0 && (
                                <div className="mt-3 rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn space-y-0.5">
                                    <p className="font-medium">{t(MESSAGE_LIST_I18N_KEYS.imageWarnings)}</p>
                                    {expandedAttachment.warnings.map((key) => <p key={key}>{t(key)}</p>)}
                                </div>
                            )}
                            {/* 生成へ指定した効果音（種別が無い画像＝判定なし・古い画像では何も出ない） */}
                            <SoundEffectsSummary
                                soundEffects={expandedAttachment.soundEffects}
                                status={expandedAttachment.soundEffectsStatus}
                                uiCatalog={uiCatalog}
                                className="mt-3"
                            />
                            {expandedAttachment.backend === 'api' && (
                                <div className="mt-3 text-xs text-fg-muted space-y-0.5">
                                    <p className="font-medium text-fg-muted">{t(MESSAGE_LIST_I18N_KEYS.imageGenerationInfo)}</p>
                                    {expandedAttachment.model && <p>Model: <span className="text-fg">{expandedAttachment.model}</span></p>}
                                    {expandedAttachment.presetName && <p>Preset: <span className="text-fg">{expandedAttachment.presetName}</span></p>}
                                    {expandedAttachment.seed !== undefined && <p>Seed: <span className="text-fg">{expandedAttachment.seed}</span></p>}
                                    {expandedAttachment.anlasEstimated !== undefined && <p>Anlas: <span className="text-fg">{expandedAttachment.anlasEstimated}</span></p>}
                                </div>
                            )}
                        </div>
                    )}
                    {/* 削除確認モーダル */}
                    {confirmingDeleteImage && (
                        <div
                            className="absolute inset-0 z-40 flex items-center justify-center bg-black/60"
                            onClick={(e) => {
                                e.stopPropagation();
                                setConfirmingDeleteImage(false);
                            }}
                        >
                            <div
                                className="bg-surface-solid border border-line-strong rounded-xl p-5 w-[min(90vw,360px)] shadow-2xl cursor-default"
                                onClick={(e) => e.stopPropagation()}
                            >
                                <div className="text-fg font-bold mb-2">{t(MESSAGE_LIST_I18N_KEYS.deleteImageConfirmTitle)}</div>
                                <div className="text-sm text-fg-muted mb-4">{t(MESSAGE_LIST_I18N_KEYS.deleteImageConfirmMessage)}</div>
                                <div className="flex justify-end gap-2">
                                    <button
                                        onClick={() => setConfirmingDeleteImage(false)}
                                        className="px-3 py-1.5 text-xs text-fg-muted hover:text-fg transition-colors"
                                    >
                                        {t(COMMON_I18N_KEYS.cancel)}
                                    </button>
                                    <button
                                        onClick={handleDeleteExpandedImage}
                                        disabled={deletingImage}
                                        className="px-3 py-1.5 text-xs bg-danger hover:brightness-110 text-on-accent rounded transition-colors flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        {deletingImage ? (
                                            <Loader2 size={12} className="animate-spin" />
                                        ) : (
                                            <Trash2 size={12} />
                                        )}
                                        {t(COMMON_I18N_KEYS.delete)}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* エラー通知トースト */}
            <Toast messages={toastMessages} onDismiss={dismissToast} />
        </div>
    );
};
