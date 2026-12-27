/**
 * global-settings.ts - グローバル設定APIクライアント
 *
 * デフォルト設定.jsonへのアクセスを提供する。
 * - ロック機能の設定
 * - カレンダー最終更新日時
 * など
 */

import axios from '../lib/axios';
import type { ClaudeEffort, RegenerateClaudeEffort } from '../constants/claude';
import type { AntigravityReadMethod, AntigravityThinking } from '../constants/antigravity';
import type { MuseEffort } from '../constants/muse';

// グローバル設定の型定義
export interface GlobalSettings {
    dateTimeEnabledLocked?: boolean;   // 日付時刻をプロンプトに含める設定のロック
    calendarLastUpdate?: string;       // カレンダー最終更新日時（ISO 8601形式）
    isMenuPinned?: boolean;            // メニューのピン留め状態（固定表示かどうか）
    defaultSSRPPresetName?: string;    // デフォルトSSRPプリセット名
    antigravityDirectConnection?: boolean; // Antigravity直接接続モード（HTTP直接 vs agy.exe）
    antigravityStreamOutput?: boolean;     // Antigravityストリーム出力（stream vs non-stream）
    defaultModels?: Record<string, string>; // プロバイダ別デフォルトモデル（gemini/claude/antigravity → モデルID）
    defaultProvider?: string;          // チャット欄の初期プロバイダ（空 = antigravity）
    claudeChatEffort?: ClaudeEffort;   // 通常チャットでClaudeへ渡すeffort（空 = CLI既定）
    antigravityChatThinking?: AntigravityThinking; // 通常チャットでAntigravityへ渡すThinkingレベル
    regenerateClaudeEffort?: RegenerateClaudeEffort; // 別モデル再生成でClaudeへ渡すeffort（未保持 = Low）
    museChatEffort?: MuseEffort;       // 通常チャットでMuse Codeへ渡す推論の深さ（空 = CLI既定）
    regenerateMuseEffort?: MuseEffort; // 別モデル再生成でMuse Codeへ渡す推論の深さ（未保持 = そのモデルの一番低い段階）
    museContributorMode?: boolean;     // Muse Code の Contributor Mode（true = on。無い・false = off。既定 off）
    museResponseMode?: 'file' | 'stdout'; // Muse Code の応答の受け取り方（'file' = ファイル出力。それ以外・無い = 標準出力。既定は標準出力）
    regenerateAntigravityThinking?: AntigravityThinking; // 別モデル再生成でAntigravityへ渡すThinkingレベル（未保持 = Low）
    antigravityReadMethod?: AntigravityReadMethod; // Antigravityへ設定を渡すときの読み込みツールの方式（無い = read_file）
    antigravityStreamGuardLimit?: number; // Antigravity streamGenerateContent 呼び出し上限
    chatResponseTimeoutMinutes?: number;  // 会話の応答を待つ時間（分）
    [key: string]: any;                // その他の設定
}

// 起動時に Chat / useChat / RolePlaySettings / 設定画面の AI と接続がそれぞれ独立に
// 取得して重複リクエストになるため、TTL 付きでキャッシュする。同時要求は in-flight の
// Promise を共有して 1 リクエストにまとめ、updateGlobalSettings 成功時は無効化して
// 次回取得で最新を読み直す。
let settingsCache: { promise: Promise<GlobalSettings>; fetchedAt: number; backendUrl: string } | null = null;
const SETTINGS_CACHE_TTL_MS = 30_000;

/**
 * グローバル設定を取得
 */
export async function getGlobalSettings(backendUrl: string): Promise<GlobalSettings> {
    const now = Date.now();
    if (!settingsCache || settingsCache.backendUrl !== backendUrl || now - settingsCache.fetchedAt >= SETTINGS_CACHE_TTL_MS) {
        const promise = axios.get(`${backendUrl}/api/settings/global`).then(res => res.data as GlobalSettings);
        const entry = { promise, fetchedAt: now, backendUrl };
        settingsCache = entry;
        // 失敗はキャッシュに残さない（次回呼び出しで再試行する）
        promise.catch(() => {
            if (settingsCache === entry) settingsCache = null;
        });
    }
    try {
        return await settingsCache.promise;
    } catch (error) {
        console.error('[GlobalSettings] Error fetching settings:', error);
        return {};
    }
}

/**
 * グローバル設定を更新（パーシャルアップデート）
 */
export async function updateGlobalSettings(
    backendUrl: string,
    updates: Partial<GlobalSettings>
): Promise<boolean> {
    try {
        await axios.post(`${backendUrl}/api/settings/global`, updates);
        settingsCache = null; // 書き込み後は次回取得で最新を読み直す
        console.log('[GlobalSettings] Settings updated:', Object.keys(updates));
        return true;
    } catch (error) {
        console.error('[GlobalSettings] Error updating settings:', error);
        return false;
    }
}
