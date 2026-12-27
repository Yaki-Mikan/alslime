import { expect, it } from 'vitest';
import { mergeStatusPanelDetails } from './statusPanelMerge';

const group = (id: string, values: Record<string, unknown>, enabled = true) => ({ id, enabled, values });
const detail = (over: Record<string, unknown> = {}) => ({
    individualOutfits: ['制服'],
    correlations: [{ targetId: 'user', details: '前', favorability: 10 }, { targetId: 'B', details: '友', favorability: 5 }],
    parameterGroups: [group('body', { height: 150, weight: 40 }), group('mind', { mood: '普通' })],
    ...over,
});

it('状態パネルで変えた値だけを足し、欄の未反映の変更は同じキャラのものも残す', () => {
    const before = { A: detail(), C: detail() };
    const after = {
        ...before,
        A: detail({
            correlations: [{ targetId: 'user', details: '前', favorability: 80 }, { targetId: 'B', details: '友', favorability: 5 }],
            parameterGroups: [group('body', { height: 150, weight: 45 }), group('mind', { mood: '普通' })],
        }),
    };
    const current = {
        A: detail({
            individualOutfits: ['浴衣'],
            correlations: [{ targetId: 'user', details: '欄で変更', favorability: 10 }],
            parameterGroups: [group('body', { height: 160, weight: 40 }), group('mind', { mood: '元気' }, false)],
        }),
        C: detail({ individualOutfits: ['水着'] }),
        追加: detail(),
    };
    expect(mergeStatusPanelDetails(before, after, current)).toEqual({
        ...current,
        A: detail({
            individualOutfits: ['浴衣'],
            correlations: [{ targetId: 'user', details: '欄で変更', favorability: 80 }],
            parameterGroups: [group('body', { height: 160, weight: 45 }), group('mind', { mood: '元気' }, false)],
        }),
    });
    expect(current.A.parameterGroups[0].values.weight).toBe(40);
});

it('まだ状態の無かったキャラの分は足し、欄で外したキャラの分は戻さない', () => {
    expect(mergeStatusPanelDetails(null, { A: detail() }, {})).toEqual({ A: detail() });
    expect(mergeStatusPanelDetails({ A: detail() }, { A: detail({ individualOutfits: [] }) }, {})).toEqual({});
});
