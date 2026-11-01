/**
 * aiUsageGroups.ts - AI 利用状況の表示に使う選び方と書き方
 */

import type { AIUsageResult, AIUsageWindow } from '../../api/system';
import type { ModelProvider } from '../../hooks/useChat';

const ANTIGRAVITY_PREFIX = 'antigravity:';

/**
 * チャット横に出す、選んでいるモデルの 5 時間制限を返す。
 *
 * - Claude：全モデル共通の 5 時間制限（Fable 専用の制限は 1 週間だけなので並べない）
 * - Antigravity：Claude・GPT 系のモデルはその組、それ以外（Gemini 4 Argon・CLI 既定を含む）は
 *   Gemini の組の 5 時間制限（Argon の組には 5 時間制限が無い）
 * - Muse Code：全モデル共通の 5 時間制限（直近の送信で返った値）
 * - それ以外の AI、見る制限が結果に無いときは null
 */
export const chatFiveHourWindow = (
    usage: AIUsageResult | null,
    provider: ModelProvider,
    modelId: string,
): AIUsageWindow | null => {
    // 利用状況を持たない AI は結果に入っていないので、下の find で null になる。
    if (!usage) return null;
    const providerUsage = usage.providers.find(p => p.provider === provider);
    if (!providerUsage) return null;

    let kind: 'all' | 'claude_gpt' | 'gemini' = 'all';
    if (provider === 'antigravity') {
        const id = modelId.trim().toLowerCase();
        const base = id.startsWith(ANTIGRAVITY_PREFIX) ? id.slice(ANTIGRAVITY_PREFIX.length).trim() : id;
        kind = base.startsWith('claude') || base.startsWith('gpt') ? 'claude_gpt' : 'gemini';
    }
    const group = providerUsage.groups.find(g => g.kind === kind);
    return group?.windows.find(w => w.window === '5h') ?? null;
};

/** 残りの割合を百分率の整数にする（Antigravity CLI の表示と同じく四捨五入）。 */
export const remainingPercent = (window: AIUsageWindow): number =>
    Math.round(Math.min(1, Math.max(0, window.remaining)) * 100);

/** 回復する日時を、利用者の環境の時刻で「10/17 10:20」の形にする。読めなければ空。 */
export const formatResetTime = (resetsAt: string | undefined): string => {
    if (!resetsAt) return '';
    const date = new Date(resetsAt);
    if (Number.isNaN(date.getTime())) return '';
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${date.getMonth() + 1}/${date.getDate()} ${date.getHours()}:${minutes}`;
};

/** {{名前}} へ値を差し込む。 */
export const fillSlots = (template: string, values: Record<string, string>): string =>
    template.replace(/\{\{(\w+)\}\}/g, (slot, name: string) => (name in values ? values[name] : slot));
