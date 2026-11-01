import React, { useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MuseLoginState } from '../api/system';
import { MuseLoginModal } from './MuseLoginModal';

const api = vi.hoisted(() => ({
    startMuseLogin: vi.fn<(backendUrl: string) => Promise<MuseLoginState>>(),
    fetchMuseLoginStatus: vi.fn<(backendUrl: string) => Promise<MuseLoginState>>(),
    cancelMuseLogin: vi.fn<(backendUrl: string, id: string) => Promise<MuseLoginState>>(),
}));
vi.mock('../api/system', () => api);

const URL = 'https://auth.meta.com/oauth/device/?code=ABCD-EFGH';
const CODE = 'ABCD-EFGH';

/**
 * サーバーの進行を模す（実装と同じ規則）。
 * - 試みは開始のたびに作られ、新しい ID を持つ。進行中の試みは開始で失敗になる。
 * - 開始の応答は「その開始が作った試み」の状態を返す（置き換えられていれば failed）。
 * - 取り消しは今の試みと ID が一致するときだけ効く。GET は今の試みの状態。
 * - 開始の応答は保留でき、後から返せる（返すのはその試みの今の状態）。
 */
class FakeServer {
    seq = 0;
    attempts = new Map<string, MuseLoginState>();
    currentID = '';
    pending: { id: string; resolve: (s: MuseLoginState) => void }[] = [];
    /** 開始の応答を保留するか（false なら即返す） */
    hold = false;
    /** 開始したら即 done になる（承認が一瞬で終わる模擬） */
    instantDone = false;

    get current(): MuseLoginState {
        return this.attempts.get(this.currentID) ?? { status: 'idle' };
    }

    install() {
        api.startMuseLogin.mockImplementation(async () => {
            const prev = this.attempts.get(this.currentID);
            if (prev && prev.status === 'waiting') {
                this.attempts.set(this.currentID, { ...prev, status: 'failed', message: 'restarted' });
            }
            this.seq++;
            const id = String(this.seq);
            this.attempts.set(id, { id, status: this.instantDone ? 'done' : 'waiting', url: URL, code: CODE });
            this.currentID = id;
            if (!this.hold) return this.attempts.get(id)!;
            return new Promise<MuseLoginState>(resolve => { this.pending.push({ id, resolve }); });
        });
        api.fetchMuseLoginStatus.mockImplementation(async () => this.current);
        api.cancelMuseLogin.mockImplementation(async (_url, id) => {
            const cur = this.attempts.get(this.currentID);
            if (cur && cur.status === 'waiting' && cur.id === id) {
                this.attempts.set(this.currentID, { ...cur, status: 'failed', message: 'canceled' });
            }
            return this.current;
        });
    }

    /** 保留していた開始の応答を、その試みの今の状態で返す（置き換えられていれば failed） */
    release(id: string) {
        const i = this.pending.findIndex(p => p.id === id);
        if (i < 0) throw new Error(`no pending ${id}`);
        const [p] = this.pending.splice(i, 1);
        p.resolve(this.attempts.get(id)!);
    }

    /** 承認が終わったことにする */
    approve() {
        const cur = this.attempts.get(this.currentID);
        if (cur) this.attempts.set(this.currentID, { ...cur, status: 'done' });
    }
}

/** 親（診断モーダル）と同じく、開いている間だけ小窓を置き、閉じたら外す */
const Harness: React.FC<{ onDone: () => void; onClose: () => void }> = ({ onDone, onClose }) => {
    const [open, setOpen] = useState(true);
    return (
        <>
            {open && (
                <MuseLoginModal
                    backendUrl="http://b"
                    uiCatalog={null}
                    onDone={onDone}
                    onClose={() => { onClose(); setOpen(false); }}
                />
            )}
            <button onClick={() => setOpen(true)}>reopen</button>
        </>
    );
};

const renderStrict = (onDone: () => void, onClose: () => void) => render(
    <React.StrictMode>
        <Harness onDone={onDone} onClose={onClose} />
    </React.StrictMode>,
);

const closeButtons = () => screen.getAllByRole('button', { name: '取り消す' });

/** 取り直し（2 秒ごと）を 1 回進め、小窓がその結果を処理するまで待つ */
const advancePoll = async () => {
    await act(async () => {
        vi.advanceTimersByTime(2000);
        await Promise.resolve();
        await Promise.resolve();
    });
};

let server: FakeServer;

beforeEach(() => {
    // 取り直しのタイマーだけ偽物にする（waitFor の内部タイマーはそのまま）。
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    api.startMuseLogin.mockReset();
    api.fetchMuseLoginStatus.mockReset();
    api.cancelMuseLogin.mockReset();
    server = new FakeServer();
    server.install();
});

afterEach(() => {
    vi.useRealTimers();
});

it('StrictMode でもコードが出て、閉じる操作で自分の要求だけを取り消して閉じられる', async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    renderStrict(onDone, onClose);

    // 仮の片付けで無効になった最初の要求は、応答後に自分の ID で取り消される（既に失敗なので効かない）。
    // 本物の要求の応答でコードが出る。
    await screen.findByTestId('muse-login-code');
    expect(screen.getByTestId('muse-login-code')).toHaveTextContent(CODE);
    expect(server.current.status).toBe('waiting');
    expect(onClose).not.toHaveBeenCalled();

    const shownID = server.currentID;
    // × で閉じる → 外されたときの片付けが自分の ID で取り消す。
    fireEvent.click(closeButtons()[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(server.current.status).toBe('failed'));
    expect(api.cancelMuseLogin).toHaveBeenLastCalledWith('http://b', shownID);
    expect(onDone).not.toHaveBeenCalled();
});

it('開始待ちで閉じて即再表示しても、前の遅延応答は新しい進行を止めず、取り直しでも承認待ちのまま', async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    server.hold = true;
    renderStrict(onDone, onClose);
    await waitFor(() => expect(server.pending.length).toBeGreaterThanOrEqual(1));
    // StrictMode では仮の片付けで要求が 2 つになることがある。応答前に閉じる。
    const beforeClose = server.pending.map(p => p.id);
    fireEvent.click(closeButtons()[0]);
    expect(onClose).toHaveBeenCalledTimes(1);

    // 即再表示（開始は保留のまま）。
    fireEvent.click(screen.getByText('reopen'));
    await waitFor(() => expect(server.pending.length).toBeGreaterThan(beforeClose.length));
    const newIDs = server.pending.map(p => p.id).filter(id => !beforeClose.includes(id));
    const currentID = server.currentID;
    expect(newIDs).toContain(currentID);

    // 前の表示の遅延応答が届く（自分の試みの状態＝failed）。今の進行は止まらない。
    for (const id of beforeClose) {
        await act(async () => { server.release(id); });
    }
    await act(async () => { await Promise.resolve(); });
    expect(server.currentID).toBe(currentID);
    expect(server.current.status).toBe('waiting');
    expect(screen.queryByTestId('muse-login-code')).toBeNull();

    // 新しい表示の要求に応答が届くとコードが出る。
    for (const id of newIDs) {
        await act(async () => { server.release(id); });
    }
    await screen.findByTestId('muse-login-code');

    // 取り直し（GET）が走って小窓がその結果を処理しても、承認待ちのまま。
    const fetches = api.fetchMuseLoginStatus.mock.calls.length;
    await advancePoll();
    expect(api.fetchMuseLoginStatus.mock.calls.length).toBeGreaterThan(fetches);
    expect(screen.getByTestId('muse-login-code')).toHaveTextContent(CODE);
    expect(screen.queryByTestId('muse-login-failed')).toBeNull();
    expect(server.current.status).toBe('waiting');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onDone).not.toHaveBeenCalled();
});

it('承認が終わると取り直しで done を受け取り、親へ知らせて閉じる。再表示で前回の完了を持ち越さない', async () => {
    const onDone = vi.fn();
    const onClose = vi.fn();
    renderStrict(onDone, onClose);
    await screen.findByTestId('muse-login-code');

    // 承認が終わった → 次の取り直しで done を受け取る。
    server.approve();
    await advancePoll();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onDone).toHaveBeenCalledTimes(1);

    // 再表示（承認待ちを返す）。前回の完了で閉じない。
    fireEvent.click(screen.getByText('reopen'));
    await screen.findByTestId('muse-login-code');
    await advancePoll();
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
});
