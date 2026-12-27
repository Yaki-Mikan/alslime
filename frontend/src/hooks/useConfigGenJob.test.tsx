import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as api from '../api/config-gen';
import { useConfigGenJob } from './useConfigGenJob';

vi.mock('../api/config-gen');

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

it('実行開始時のモデルを保持し、再接続時は実行中ジョブのモデルを復元する', async () => {
    vi.mocked(api.submitConfigGen).mockResolvedValue({ jobId: 'new-job', thinkingLevel: 'high' });
    const { result } = renderHook(() => useConfigGenJob(''));
    await act(async () => {
        await result.current.start({ categoryId: 'character', method: 'two_step', step: 1, characterName: 'テスト', workTitle: '作品', dirName: 'test', model: 'research-model', antigravityThinking: 'low' }, vi.fn());
    });
    expect(result.current.state.model).toBe('research-model');
    expect(result.current.state.thinkingLevel).toBe('high');
    act(() => result.current.reset());
    vi.mocked(api.getConfigGenActive).mockResolvedValue({ active: true, jobId: 'existing', model: 'existing-model', thinkingLevel: 'xhigh', elapsedSeconds: 10 });
    await act(async () => { await result.current.attach(vi.fn()); });
    expect(result.current.state.model).toBe('existing-model');
    expect(result.current.state.thinkingLevel).toBe('xhigh');
    vi.mocked(api.getConfigGenStatus).mockResolvedValue({ jobId: 'existing', status: 'error', model: 'server-model', thinkingLevel: 'xhigh', error: 'error.configgen.timeout', elapsedSeconds: 12 });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(result.current.state.model).toBe('server-model');
    expect(result.current.state.thinkingLevel).toBe('xhigh');
    expect(result.current.state.running).toBe(false);
});
