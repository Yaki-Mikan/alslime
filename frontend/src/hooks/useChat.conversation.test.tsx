import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { getGlobalSettings } from '../api/global-settings';
import { DEFAULT_SETTINGS } from '../types/Settings';
import { useChat, type Message } from './useChat';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../api/global-settings', () => ({ getGlobalSettings: vi.fn(), updateGlobalSettings: vi.fn() }));
vi.mock('../components/AppDialogHost', () => ({ showAlert: vi.fn() }));

const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const onSessionCreated = vi.fn();
const onResponseCompleted = vi.fn();
const onHiddenJobFinished = vi.fn();
let status: Record<string, unknown>;
let submit: () => Promise<unknown>;

const start = async (sessionId: string | null) => {
    const view = renderHook(
        (props: { sessionId: string | null }) => useChat({
            backendUrl: '', settings: DEFAULT_SETTINGS, currentSessionId: props.sessionId, disableAutoLoadHistory: true,
            onSessionCreated, onResponseCompleted, onHiddenJobFinished,
        }),
        { initialProps: { sessionId } },
    );
    await advance(0);
    return view;
};
type View = Awaited<ReturnType<typeof start>>;
const send = async (view: View) => {
    act(() => { view.result.current.setInput('送信'); });
    await act(async () => { void view.result.current.handleSend(); });
    await advance(0);
};
const shown = (view: View) => view.result.current.messages.map(m => m.content);
// 会話を移ったときの画面側の動き
const moveTo = (view: View, sessionId: string | null, messages: Message[] = []) => {
    act(() => {
        if (!sessionId) view.result.current.markNewConversation();
        view.result.current.setMessages(messages);
    });
    view.rerender({ sessionId });
};

const completed = { status: 'completed', type: 'chat', result: '応答', sessionId: 'new' };
const failed = { status: 'error', type: 'chat', error: '失敗', errorType: 'auth', sessionId: 'new' };
const other: Message[] = [{ id: 'm', role: 'agent', content: '別の会話' }];

beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    status = { status: 'processing', type: 'chat' };
    submit = async () => ({ data: { jobId: 'job' } });
    vi.mocked(getGlobalSettings).mockResolvedValue({});
    vi.mocked(axios.get).mockImplementation(async (url: string) => (
        { data: url.startsWith('/api/chat/status/') ? status : url === '/api/models' ? { models: [] } : {} }
    ) as never);
    vi.mocked(axios.post).mockImplementation(async (url: string) => (url === '/api/chat/submit' ? submit() : { data: {} }) as never);
});
afterEach(() => { vi.useRealTimers(); });

it.each([['成功', completed], ['失敗', failed]])('新しい会話をそのまま見ていれば、応答を出して番号が付く（%s）', async (_name, finish) => {
    const view = await start(null);
    await send(view);
    status = finish;
    await advance(1000);
    expect(shown(view)).toHaveLength(2);
    expect(onSessionCreated).toHaveBeenCalledExactlyOnceWith('new');
    expect(onHiddenJobFinished).not.toHaveBeenCalled();
});

it.each([
    ['成功・別の会話へ', completed, 's2'], ['成功・もう一つ新しく', completed, null],
    ['失敗・別の会話へ', failed, 's2'], ['失敗・もう一つ新しく', failed, null],
])('新しい会話の応答を待つ間に移ると、画面は変わらず一覧だけを読み直す（%s）', async (_name, finish, next) => {
    const view = await start(null);
    await send(view);
    moveTo(view, next, other);
    status = finish;
    await advance(3000);
    expect(shown(view)).toEqual(['別の会話']);
    expect(onSessionCreated).not.toHaveBeenCalled();
    expect(onResponseCompleted).not.toHaveBeenCalled();
    expect(onHiddenJobFinished).toHaveBeenCalledOnce();
    expect(vi.mocked(axios.get).mock.calls.some(call => call[0].startsWith('/api/chat/history/'))).toBe(false);
    expect(view.result.current.isLoading).toBe(false);
});

it('受け付けを待つ間に移った後の応答も出さず、送信の失敗も移った先へ出さない', async () => {
    for (const fail of [false, true]) {
        let finish: () => void = () => {};
        submit = () => new Promise((resolve, reject) => {
            finish = () => (fail ? reject(new Error('切断')) : resolve({ data: { jobId: 'job' } }));
        });
        status = completed;
        const view = await start(null);
        await send(view);
        moveTo(view, null, other);
        await act(async () => { finish(); });
        await advance(1000);
        expect(shown(view)).toEqual(['別の会話']);
        expect(onSessionCreated).not.toHaveBeenCalled();
        expect(view.result.current.isLoading).toBe(false);
        view.unmount();
    }
});

it('保存先の番号が変わった応答も、見ていない会話のものなら切り替えない', async () => {
    for (const [visible, created] of [['s1', 1], ['s2', 0]] as const) {
        onSessionCreated.mockClear();
        status = { status: 'processing', type: 'chat' };
        const view = await start('s1');
        await send(view);
        if (visible !== 's1') moveTo(view, visible, other);
        status = completed;
        await advance(1000);
        expect(onSessionCreated).toHaveBeenCalledTimes(created);
        view.unmount();
    }
});

it('自分の発言を空にする編集は送らず、応答は空にできる', async () => {
    const view = await start('s1');
    act(() => { view.result.current.setMessages([{ id: 'u', role: 'user', content: '発言' }, { id: 'a', role: 'agent', content: '応答' }]); });
    const updates = () => vi.mocked(axios.post).mock.calls.filter(call => call[0] === '/api/chat/history/update');
    act(() => { view.result.current.setEditingState({ messageId: 'u', turnIndex: 0, content: ' 　' }); });
    await act(async () => { await view.result.current.handleSaveEdit(); });
    expect(updates()).toEqual([]);
    expect(shown(view)[0]).toBe('発言');
    act(() => { view.result.current.setEditingState({ messageId: 'a', turnIndex: 0, content: '' }); });
    await act(async () => { await view.result.current.handleSaveEdit(); });
    expect(updates()).toHaveLength(1);
});
