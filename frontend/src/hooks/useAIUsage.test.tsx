import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../api/system';
import { useAIUsage } from './useAIUsage';

vi.mock('../api/system');

const usage: api.AIUsageResult = {
    providers: [{ provider: 'claude', groups: [{ kind: 'all', label: '', windows: [{ window: '5h', remaining: 0.5 }] }] }],
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.fetchAIUsage).mockResolvedValue(usage);
});

it('起動したときに取得する', async () => {
    const { result } = renderHook(() => useAIUsage('', false));
    await waitFor(() => expect(result.current).toEqual(usage));
    expect(api.fetchAIUsage).toHaveBeenCalledTimes(1);
});

it('応答が返って送信中でなくなったときに取り直す', async () => {
    const { rerender } = renderHook(({ loading }) => useAIUsage('', loading), { initialProps: { loading: false } });
    await waitFor(() => expect(api.fetchAIUsage).toHaveBeenCalledTimes(1));

    rerender({ loading: true });
    expect(api.fetchAIUsage).toHaveBeenCalledTimes(1);

    rerender({ loading: false });
    await waitFor(() => expect(api.fetchAIUsage).toHaveBeenCalledTimes(2));
});

it('取得に失敗したら結果を空にする', async () => {
    const { result, rerender } = renderHook(({ loading }) => useAIUsage('', loading), { initialProps: { loading: false } });
    await waitFor(() => expect(result.current).toEqual(usage));

    vi.mocked(api.fetchAIUsage).mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    rerender({ loading: true });
    rerender({ loading: false });
    await waitFor(() => expect(result.current).toBeNull());
});
