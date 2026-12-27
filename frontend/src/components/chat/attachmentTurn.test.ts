import { expect, it } from 'vitest';
import { resolveAttachmentTurn } from './attachmentTurn';

const turns = [{ turnId: 'x', index: 0 }, { turnId: 'y', index: 1 }];
const plain = [{ index: 0 }, { index: 1 }];
const at = (second: number) => `2026-01-01T00:00:${String(second).padStart(2, '0')}Z`;
const resolve = (att: Record<string, unknown>, list: { turnId?: string; index: number }[], timestamp?: string) =>
    resolveAttachmentTurn(att as never, list, timestamp);

it('画像と応答の両方にバブルの番号があれば、番号が同じものだけに付ける', () => {
    expect(resolve({ turnId: 'y', turnIndex: 0, createdAt: at(1) }, turns, at(5))).toBe(1);
    expect(resolve({ turnId: 'old', turnIndex: 0, createdAt: at(9) }, turns, at(5))).toBeNull();
});

it('どちらかに番号が無ければ、応答より前の画像を除いて順番で付ける', () => {
    for (const [att, list] of [[{ turnIndex: 1 }, turns], [{ turnId: 'x', turnIndex: 1 }, plain]] as const) {
        expect(resolve({ ...att, createdAt: at(4) }, list, at(5))).toBeNull();
        expect(resolve({ ...att, createdAt: at(5) }, list, at(5))).toBe(1);
        expect(resolve({ ...att, createdAt: at(4) }, list)).toBe(1);
        expect(resolve(att, list, at(5))).toBe(1);
    }
    expect(resolve({ createdAt: at(6) }, turns, at(5))).toBe('last');
    expect(resolve({ turnIndex: 7, createdAt: at(6) }, plain, at(5))).toBe('last');
});
