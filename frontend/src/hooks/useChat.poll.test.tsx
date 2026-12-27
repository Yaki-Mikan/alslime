import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { getGlobalSettings } from '../api/global-settings';
import { DEFAULT_SETTINGS } from '../types/Settings';
import { CHAT_RESPONSE_TIMEOUT_GRACE_SECONDS, DEFAULT_CHAT_RESPONSE_TIMEOUT_MINUTES } from '../constants/chatTimeout';
import { useChat } from './useChat';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../api/global-settings', () => ({ getGlobalSettings: vi.fn(), updateGlobalSettings: vi.fn() }));
vi.mock('../components/AppDialogHost', () => ({ showAlert: vi.fn() }));

const checks = () => vi.mocked(axios.get).mock.calls.filter(call => String(call[0]).startsWith('/api/chat/status/')).length;
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.mocked(getGlobalSettings).mockResolvedValue({ defaultProvider: 'claude', defaultModels: { claude: 'claude-x' } });
});
afterEach(() => { vi.useRealTimers(); });

it.each([
    ['処理中', async () => ({ data: { status: 'processing', type: 'chat' } })],
    ['通信の失敗', async () => { throw new Error('network'); }],
])('応答の完成を1秒ごとに確かめ、待つ時間の合計は変えない（%s）', async (_name, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(axios.get).mockImplementation(async (url: string) => (
        url.startsWith('/api/chat/status/') ? reply() : { data: url === '/api/models' ? { models: [] } : {} }
    ) as never);
    const { result } = renderHook(() => useChat({ backendUrl: '', settings: DEFAULT_SETTINGS, currentSessionId: 's1', disableAutoLoadHistory: true }));
    await advance(0);
    await act(async () => { await result.current.pollJobStatus('job', 'append', 's1'); });
    await advance(0);
    expect(checks()).toBe(1);
    await advance(999);
    expect(checks()).toBe(1);
    await advance(1);
    expect(checks()).toBe(2);

    const total = DEFAULT_CHAT_RESPONSE_TIMEOUT_MINUTES * 60 + CHAT_RESPONSE_TIMEOUT_GRACE_SECONDS;
    await advance((total - 2) * 1000);
    expect(result.current.isLoading).toBe(true);
    await advance(2000);
    expect(result.current.isLoading).toBe(false);
    expect(checks()).toBe(total);
});
