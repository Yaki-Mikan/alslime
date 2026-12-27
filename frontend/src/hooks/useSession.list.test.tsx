import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import axios from '../lib/axios';
import { useSession, type Session } from './useSession';

vi.mock('../lib/axios', () => ({ default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() } }));

const session = (id: string): Session => ({ index: 0, id, title: id });
let answers: Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }>;
const answer = (n: number, ...ids: string[]) => answers[n].resolve({ data: { sessions: ids.map(session) } });

beforeEach(() => {
    vi.clearAllMocks();
    answers = [];
    vi.mocked(axios.get).mockImplementation(() => new Promise((resolve, reject) => { answers.push({ resolve, reject }); }));
    vi.mocked(axios.delete).mockResolvedValue({ data: { success: true } });
    vi.mocked(axios.post).mockResolvedValue({ data: { success: true } });
});

it('遅れて届いた古い一覧で上書きしない', async () => {
    const { result } = renderHook(() => useSession({ backendUrl: '' }));
    expect(result.current.sessionsLoaded).toBe(false);
    let old: Promise<Session[]>;
    await act(async () => { old = result.current.fetchSessions(); void result.current.fetchSessions(); });
    await act(async () => { answer(1, 'new'); });
    await act(async () => { answer(0, 'old'); });
    expect(result.current.sessions.map(s => s.id)).toEqual(['new']);
    expect(result.current.sessionsLoaded).toBe(true);
    // 呼び出し元へは、頼んだ分の結果をそのまま返す
    expect((await old!).map(s => s.id)).toEqual(['old']);
});

it('削除の前に頼んだ一覧で、消した会話を戻さない', async () => {
    const { result } = renderHook(() => useSession({ backendUrl: '' }));
    await act(async () => { void result.current.fetchSessions(); });
    await act(async () => { answer(0, 'a', 'b', 'c'); });
    await act(async () => { void result.current.fetchSessions(); });
    await act(async () => { await result.current.deleteSession('a'); });
    await act(async () => { answer(1, 'a', 'b', 'c'); });
    expect(result.current.sessions.map(s => s.id)).toEqual(['b', 'c']);
    await act(async () => { void result.current.fetchSessions(); });
    await act(async () => { await result.current.deleteSessions(['b']); });
    await act(async () => { answer(2, 'b', 'c'); });
    expect(result.current.sessions.map(s => s.id)).toEqual(['c']);
});

it('取得に失敗しても取り終えた扱いにし、題の変更は手元の一覧にも映す', async () => {
    const { result } = renderHook(() => useSession({ backendUrl: '' }));
    await act(async () => { void result.current.fetchSessions(); });
    await act(async () => { answers[0].reject(new Error('失敗')); });
    expect(result.current.sessionsLoaded).toBe(true);
    await act(async () => { void result.current.fetchSessions(); });
    await act(async () => { answer(1, 'a'); });
    await act(async () => { await result.current.updateSessionTitle('a', '新しい題'); });
    expect(result.current.sessions[0].title).toBe('新しい題');
});
