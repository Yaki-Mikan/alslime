import { describe, expect, it } from 'vitest';
import {
    cleanMuseEffort,
    museEffortOptions,
    museEffortsOf,
    normalizeMuseEffort,
    normalizeRegenerateMuseEffort,
} from './muse';

// 本体のモデル一覧の段階を模す（spark-1.2 は max が無い）
const spark12 = ['minimal', 'low', 'medium', 'high', 'xhigh'];

describe('Muse Code の推論の深さ', () => {
    it('形だけを整える', () => {
        expect(cleanMuseEffort(' HIGH ')).toBe('high');
        expect(cleanMuseEffort(undefined)).toBe('');
    });

    it('段階はモデルの efforts（サーバ正本）から引き、無ければ空', () => {
        expect(museEffortsOf({ efforts: spark12 })).toEqual(spark12);
        expect(museEffortsOf({})).toEqual([]);
        expect(museEffortsOf(undefined)).toEqual([]);
    });

    it('選択肢は先頭に CLI 既定（空）を置き、モデルの段階だけを並べる', () => {
        expect(museEffortOptions(spark12)).toEqual(['', ...spark12]);
        expect(museEffortOptions([])).toEqual(['']);
    });

    it('モデルで選べない値は空（CLI 既定）に収める', () => {
        expect(normalizeMuseEffort('XHIGH', spark12)).toBe('xhigh');
        expect(normalizeMuseEffort('max', spark12)).toBe('');
        expect(normalizeMuseEffort('high', [])).toBe('');
    });

    it('別モデル再生成は空を使わず、選べない値は一番低い段階にする', () => {
        expect(normalizeRegenerateMuseEffort('xhigh', spark12)).toBe('xhigh');
        expect(normalizeRegenerateMuseEffort('max', spark12)).toBe('minimal');
        expect(normalizeRegenerateMuseEffort('', spark12)).toBe('minimal');
        expect(normalizeRegenerateMuseEffort('high', [])).toBe('');
    });
});
