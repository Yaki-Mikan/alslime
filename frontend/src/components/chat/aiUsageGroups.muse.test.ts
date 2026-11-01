import { describe, expect, it } from 'vitest';
import type { AIUsageResult } from '../../api/system';
import { chatFiveHourWindow } from './aiUsageGroups';

const usage: AIUsageResult = {
    providers: [
        {
            provider: 'muse',
            groups: [
                { kind: 'all', label: '', windows: [
                    { window: '5h', remaining: 0.45, resetsAt: '2026-10-25T05:26:02Z' },
                    { window: 'weekly', remaining: 0.81 },
                ] },
            ],
        },
    ],
};

describe('chatFiveHourWindow（Muse Code）', () => {
    it('全モデル共通の 5 時間枠を返す', () => {
        const got = chatFiveHourWindow(usage, 'muse', 'muse-wonder-1.0');
        expect(got).toEqual({ window: '5h', remaining: 0.45, resetsAt: '2026-10-25T05:26:02Z' });
        expect(chatFiveHourWindow(usage, 'muse', 'muse-spark-1.3')?.remaining).toBe(0.45);
    });

    it('結果に Muse Code が無いときは null', () => {
        expect(chatFiveHourWindow({ providers: [] }, 'muse', 'muse-wonder-1.0')).toBeNull();
        expect(chatFiveHourWindow(null, 'muse', 'muse-wonder-1.0')).toBeNull();
    });
});
