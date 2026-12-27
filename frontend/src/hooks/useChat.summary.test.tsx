import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { getGlobalSettings } from '../api/global-settings';
import { showAlert } from '../components/AppDialogHost';
import { DEFAULT_SETTINGS } from '../types/Settings';
import { useChat } from './useChat';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../api/global-settings', () => ({ getGlobalSettings: vi.fn(), updateGlobalSettings: vi.fn() }));
vi.mock('../components/AppDialogHost', () => ({ showAlert: vi.fn() }));

const model = { id: 'claude-x', name: 'x', description: 'x', provider: 'claude' as const };
const saved = {
    messages: [{ id: 'user-1', role: 'user', content: 'u' }, { id: 'agent-2', role: 'agent', content: 'a' }],
    summaries: [{ id: 's', throughMessageId: 'agent-2', content: '要約', createdAt: '' }],
};
let status: Record<string, unknown>;
const loadingLog: boolean[] = [];

const renderChat = async () => {
    const view = renderHook(() => {
        const chat = useChat({ backendUrl: '', settings: DEFAULT_SETTINGS, currentSessionId: 's1', disableAutoLoadHistory: true });
        loadingLog.push(chat.isLoading);
        return chat;
    });
    await waitFor(() => expect(view.result.current.selectedModel).toBe('claude-x'));
    return view;
};

beforeEach(() => {
    vi.clearAllMocks();
    loadingLog.length = 0;
    vi.mocked(getGlobalSettings).mockResolvedValue({ defaultProvider: 'claude', defaultModels: { claude: 'claude-x' } });
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
        if (url === '/api/models') return { data: { models: [model] } };
        if (url.startsWith('/api/chat/status/')) return { data: status };
        if (url === '/api/chat/history/s1') return { data: saved };
        return { data: {} };
    });
    vi.mocked(axios.post).mockResolvedValue({ data: { jobId: 'sum-job' } });
});

it('要約が終わると会話を読み直し、応答の到着としては扱わない', async () => {
    status = { status: 'completed', type: 'summarize', sessionId: 's1' };
    const { result } = await renderChat();
    await act(async () => { await result.current.handleSummarize(); });
    expect(axios.post).toHaveBeenCalledWith('/api/summarize', expect.objectContaining({ sessionId: 's1', model: 'claude-x' }));
    await waitFor(() => expect(result.current.summaries).toEqual(saved.summaries));
    expect(result.current.messages).toEqual(saved.messages);
    expect(result.current.isSummarizing).toBe(false);
    // 応答待ちの印が立つと、下りたときに自動の読み上げと画像生成が始まる。
    expect(loadingLog).not.toContain(true);
});

it('要約中は送信も作り直しもしない', async () => {
    status = { status: 'processing', type: 'summarize' };
    const { result } = await renderChat();
    await act(async () => { await result.current.handleSummarize(); });
    expect(result.current.isSummarizing).toBe(true);
    act(() => result.current.setInput('続き'));
    await act(async () => { await result.current.handleSend(); await result.current.handleRegenerate(); });
    expect(vi.mocked(axios.post).mock.calls.map(call => call[0])).toEqual(['/api/summarize']);
    expect(result.current.input).toBe('続き');
});

it('失敗したら知らせるだけで会話を変えない', async () => {
    status = { status: 'error', type: 'summarize', error: 'boom' };
    const { result } = await renderChat();
    await act(async () => { await result.current.handleSummarize(); });
    await waitFor(() => expect(showAlert).toHaveBeenCalledWith(expect.stringContaining('boom')));
    expect(result.current.messages).toEqual([]);
    expect(result.current.summaries).toEqual([]);
    expect(result.current.isSummarizing).toBe(false);
});
