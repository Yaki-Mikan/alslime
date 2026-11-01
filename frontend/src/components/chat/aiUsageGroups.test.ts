import { describe, expect, it } from 'vitest';
import type { AIUsageResult } from '../../api/system';
import { chatFiveHourWindow, fillSlots, formatResetTime, remainingPercent } from './aiUsageGroups';

const usage: AIUsageResult = {
    providers: [
        {
            provider: 'antigravity',
            groups: [
                { kind: 'gemini', label: 'Gemini Models', windows: [
                    { window: 'weekly', remaining: 0.99 },
                    { window: '5h', remaining: 0.8, resetsAt: '2026-10-17T01:39:33Z' },
                ] },
                { kind: 'claude_gpt', label: 'Claude and GPT models', windows: [{ window: '5h', remaining: 0.5 }] },
                { kind: 'argon', label: 'Gemini 4 Argon', windows: [{ window: 'weekly', remaining: 0.9 }] },
            ],
        },
        {
            provider: 'claude',
            groups: [
                { kind: 'all', label: '', windows: [{ window: '5h', remaining: 0.98 }, { window: 'weekly', remaining: 1 }] },
                { kind: 'model', label: 'Fable', windows: [{ window: 'weekly', remaining: 0.7 }] },
            ],
        },
    ],
};

describe('chatFiveHourWindow', () => {
    it.each([
        ['claude', 'claude-opus-5-5', 0.98],
        ['claude', 'claude-fable-5-1', 0.98],
        ['antigravity', 'antigravity:Gemini 3.8 Flash', 0.8],
        ['antigravity', 'antigravity:Gemini 4 Argon', 0.8],
        ['antigravity', 'antigravity', 0.8],
        ['antigravity', 'claude-opus-5-5', 0.5],
        ['antigravity', 'antigravity:GPT-OSS 120B', 0.5],
    ] as const)('%s / %s は残り %s の 5 時間制限', (provider, modelId, remaining) => {
        expect(chatFiveHourWindow(usage, provider, modelId)?.remaining).toBe(remaining);
    });

    it('Gemini・API 接続では出さない', () => {
        expect(chatFiveHourWindow(usage, 'gemini', 'gemini-2.5-pro')).toBeNull();
        expect(chatFiveHourWindow(usage, 'openai_compat', 'x')).toBeNull();
    });

    it('取れていない CLI では出さない', () => {
        expect(chatFiveHourWindow({ providers: [usage.providers[0]] }, 'claude', 'claude-opus-5-5')).toBeNull();
        expect(chatFiveHourWindow(null, 'claude', 'claude-opus-5-5')).toBeNull();
    });
});

describe('表示の書き方', () => {
    it('残りの割合は四捨五入した百分率', () => {
        expect(remainingPercent({ window: '5h', remaining: 0.947 })).toBe(95);
        expect(remainingPercent({ window: '5h', remaining: 1.2 })).toBe(100);
    });

    it('回復する日時は利用者の時刻で「月/日 時:分」', () => {
        const date = new Date(2026, 9, 17, 10, 5);
        expect(formatResetTime(date.toISOString())).toBe('10/17 10:05');
        expect(formatResetTime(undefined)).toBe('');
        expect(formatResetTime('bad')).toBe('');
    });

    it('{{名前}} へ値を差し込む', () => {
        expect(fillSlots('残り{{percent}}%', { percent: '98' })).toBe('残り98%');
    });
});
