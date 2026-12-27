import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { getGlobalSettings } from '../api/global-settings';
import { DEFAULT_SETTINGS } from '../types/Settings';
import { useChat } from './useChat';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../api/global-settings', () => ({ getGlobalSettings: vi.fn(), updateGlobalSettings: vi.fn() }));
vi.mock('../components/AppDialogHost', () => ({ showAlert: vi.fn() }));

const model = { id: 'claude-x', name: 'x', description: 'x', provider: 'claude' as const };
// ジョブID → 状態 API の返事
let statuses: Record<string, Record<string, unknown>>;

const renderChat = async () => {
    const view = renderHook(
        ({ sessionId }) => useChat({ backendUrl: '', settings: DEFAULT_SETTINGS, currentSessionId: sessionId, disableAutoLoadHistory: true }),
        { initialProps: { sessionId: 's1' } },
    );
    await waitFor(() => expect(view.result.current.selectedModel).toBe('claude-x'));
    return view;
};
const canceledUrls = () => vi.mocked(axios.post).mock.calls.map(call => call[0]).filter(url => url.endsWith('/cancel'));

beforeEach(() => {
    vi.clearAllMocks();
    statuses = {};
    vi.mocked(getGlobalSettings).mockResolvedValue({ defaultProvider: 'claude', defaultModels: { claude: 'claude-x' } });
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
        if (url === '/api/models') return { data: { models: [model] } };
        if (url.startsWith('/api/chat/status/')) return { data: statuses[url.split('/').pop()!] };
        return { data: {} };
    });
    vi.mocked(axios.post).mockImplementation(async (url: string) => {
        if (url === '/api/regenerate') return { data: { jobId: 'regen' } };
        if (url === '/api/summarize') return { data: { jobId: 'sum' } };
        return { data: {} };
    });
});

it('開いている会話のチャットだけを止める。順番待ちでも止める', async () => {
    statuses = { a: { status: 'pending', type: 'chat' }, b: { status: 'processing', type: 'chat' } };
    const { result, rerender } = await renderChat();
    await act(async () => { await result.current.pollJobStatus('a', 'append', 's1'); });
    await act(async () => { await result.current.pollJobStatus('b', 'append', 's2'); });
    await act(async () => { await result.current.handleStop(); });
    expect(canceledUrls()).toEqual(['/api/jobs/a/cancel']);

    // 待っているチャットが無い会話へ移ったときは、画面が待っているものを止める
    vi.mocked(axios.post).mockClear();
    rerender({ sessionId: 's3' });
    await act(async () => { await result.current.handleStop(); });
    expect(canceledUrls()).toEqual(['/api/jobs/a/cancel', '/api/jobs/b/cancel']);
});

it('終わったチャットは止める相手に残らない', async () => {
    statuses = { a: { status: 'canceled', type: 'chat' } };
    const { result } = await renderChat();
    await act(async () => { await result.current.pollJobStatus('a', 'append', 's1'); });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => { await result.current.handleStop(); });
    expect(canceledUrls()).toEqual([]);
});

it('要約も止められる', async () => {
    statuses = { sum: { status: 'processing', type: 'summarize' } };
    const { result } = await renderChat();
    await act(async () => { await result.current.handleSummarize(); });
    await act(async () => { await result.current.handleStop(); });
    expect(canceledUrls()).toEqual(['/api/jobs/sum/cancel']);
});

it('再生成中は開いている会話だけ印が立ち、終わると下りる', async () => {
    statuses = { regen: { status: 'processing', type: 'regenerate' } };
    const { result, rerender } = await renderChat();
    await act(async () => { await result.current.handleRegenerate(); });
    expect(result.current.isRegenerating).toBe(true);
    rerender({ sessionId: 's2' });
    expect(result.current.isRegenerating).toBe(false);
    rerender({ sessionId: 's1' });
    statuses = { regen: { status: 'canceled', type: 'regenerate' } };
    await waitFor(() => expect(result.current.isRegenerating).toBe(false), { timeout: 4000 });
});

it('再生成の投入に失敗したら印を下ろす', async () => {
    vi.mocked(axios.post).mockRejectedValue(new Error('失敗'));
    const { result } = await renderChat();
    await act(async () => { await result.current.handleRegenerate(); });
    expect(result.current.isRegenerating).toBe(false);
});

it('再生成かどうかはジョブの種別に合わせる', async () => {
    statuses = { c: { status: 'processing', type: 'chat' }, r: { status: 'processing', type: 'regenerate' } };
    const { result } = await renderChat();
    await act(async () => { await result.current.pollJobStatus('c', 'replace-last-agent', 's1'); });
    await waitFor(() => expect(result.current.isRegenerating).toBe(false));
    expect(result.current.isLoading).toBe(true);
    await act(async () => { await result.current.pollJobStatus('r', 'append', 's1'); });
    await waitFor(() => expect(result.current.isRegenerating).toBe(true));
});
