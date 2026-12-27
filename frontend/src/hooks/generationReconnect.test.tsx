import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as appearance from '../api/appearance-prompt';
import * as configGen from '../api/config-gen';
import { useAppearancePromptGen } from './useAppearancePromptGen';
import { useTempCharacterImport } from './useTempCharacterImport';

vi.mock('../api/appearance-prompt');
vi.mock('../api/config-gen');

const duplicate = { response: { status: 409, data: { existingJobId: 'existing' } } };
const minute = 60 * 1000;

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

it('外見生成の既存ジョブは10分を超えても監視し完了結果を受け取る', async () => {
    vi.mocked(appearance.submitAppearancePrompt).mockRejectedValue(duplicate);
    vi.mocked(appearance.getAppearancePromptStatus).mockResolvedValue({ jobId: 'existing', status: 'processing', elapsedSeconds: 0 });
    const { result } = renderHook(() => useAppearancePromptGen(''));
    act(() => result.current.open({ dirName: 'test', fileName: 'test.md', displayName: 'テスト' }, { characterPrompt: '', physicalFeatures: '' }));
    await act(async () => result.current.start({ provider: 'antigravity', model: 'antigravity', timeoutMinutes: 1 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * minute); });
    expect(result.current.running).toBe(true);
    const output = { dirName: 'test', fileName: 'test.md', groups: [], all: [] };
    vi.mocked(appearance.getAppearancePromptStatus).mockResolvedValue({ jobId: 'existing', status: 'completed', elapsedSeconds: 1800, result: output });
    await act(async () => { await vi.advanceTimersByTimeAsync(minute); });
    expect(result.current.status).toBe('completed');
    expect(result.current.result).toEqual(output);
});

it('設定取り込みの既存ジョブは25分を超えても監視し完了を通知する', async () => {
    vi.mocked(configGen.submitConfigGenFromSession).mockRejectedValue(duplicate);
    vi.mocked(configGen.getConfigGenStatus).mockResolvedValue({ jobId: 'existing', status: 'processing', elapsedSeconds: 0 });
    const onRegistered = vi.fn();
    const { result } = renderHook(() => useTempCharacterImport('', onRegistered));
    await act(async () => result.current.start('session', [{ displayName: 'テスト', normalized: 'テスト', count: 1, status: 'unregistered' }], { model: 'antigravity', timeoutMinutes: 1 }));
    await act(async () => { await vi.advanceTimersByTimeAsync(30 * minute); });
    expect(result.current.running).toBe(true);
    const output: configGen.ConfigGenResultFile = { kind: 'tempCharacter', categoryId: 'character', dirName: 'test', fileName: 'test.md', relPath: 'test/test.md' };
    vi.mocked(configGen.getConfigGenStatus).mockResolvedValue({ jobId: 'existing', status: 'completed', elapsedSeconds: 1800, result: output });
    await act(async () => { await vi.advanceTimersByTimeAsync(minute); });
    expect(result.current.items[0].status).toBe('registered');
    expect(onRegistered).toHaveBeenCalledWith('session', output);
});
