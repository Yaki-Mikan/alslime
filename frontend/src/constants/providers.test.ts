import { describe, expect, it } from 'vitest';
import { CLI_PATH_LABEL_KEYS, CLI_PROVIDERS, MODEL_PROVIDERS, cliProviderLabel, isModelProvider, providerLabel, providerOptions, providerRecord } from './providers';
import { getModelProvider, modelProviderOf } from '../hooks/useChat';

describe('providers の正本', () => {
    it('並びは Antigravity・Claude・Muse Code・Gemini・API の順で、CLI の一覧は API を含まない', () => {
        expect(MODEL_PROVIDERS).toEqual(['antigravity', 'claude', 'muse', 'gemini', 'openai_compat']);
        expect(CLI_PROVIDERS).toEqual(['antigravity', 'claude', 'muse', 'gemini']);
    });

    it('表示名は CLI は製品名、API は文言表（辞書が無ければ日本語の予備）', () => {
        expect(cliProviderLabel('muse')).toBe('Muse Code');
        expect(providerLabel('muse', null)).toBe('Muse Code');
        expect(providerLabel('openai_compat', null)).toBe('API（OpenAI互換）');
    });

    it('選択肢は並びと表示名を一致させ、filter で絞れる', () => {
        expect(providerOptions(null).map(o => o.value)).toEqual(MODEL_PROVIDERS);
        expect(providerOptions(null).find(o => o.value === 'muse')?.label).toBe('Muse Code');
        expect(providerOptions(null, p => p !== 'gemini').map(o => o.value)).toEqual(['antigravity', 'claude', 'muse', 'openai_compat']);
    });

    it('isModelProvider', () => {
        expect(isModelProvider('muse')).toBe(true);
        expect(isModelProvider('museum')).toBe(false);
        expect(isModelProvider(undefined)).toBe(false);
    });
});

describe('getModelProvider', () => {
    it('muse（Muse Code の既定）と muse- で始まる ID は Muse Code、サーバーの provider があればそれを優先する', () => {
        expect(getModelProvider('muse')).toBe('muse');
        expect(getModelProvider('muse-wonder-1.0')).toBe('muse');
        expect(getModelProvider('muse-spark-1.3')).toBe('muse');
        expect(getModelProvider('museum-1')).toBe('gemini');
        expect(modelProviderOf({ id: 'muse-wonder-1.0' })).toBe('muse');
        expect(modelProviderOf({ id: 'anything', provider: 'muse' })).toBe('muse');
    });
});

describe('AI ごとの表を正本から作る', () => {
    it('providerRecord は正本の並びの AI をすべて持つ', () => {
        const record = providerRecord(MODEL_PROVIDERS, p => p.length);
        expect(Object.keys(record)).toEqual(MODEL_PROVIDERS);
        expect(record.muse).toBe(4);
    });

    it('CLI 実行ファイルパスの行の名前は、CLI の AI をすべて持つ', () => {
        for (const p of CLI_PROVIDERS) {
            expect(CLI_PATH_LABEL_KEYS[p], p).toBeTruthy();
        }
    });
});
