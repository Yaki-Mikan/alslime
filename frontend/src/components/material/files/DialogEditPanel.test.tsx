import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../../../api/config-gen';
import { getConfigFile } from '../../../api/config-editor';
import { DialogEditPanel } from './DialogEditPanel';

vi.mock('../../../api/config-gen');
vi.mock('../../../api/config-editor', () => ({ getConfigFile: vi.fn(), saveConfigFile: vi.fn() }));
vi.mock('../../SSRP/RolePlaySettings', () => ({ invalidateSSRPOptionsCache: vi.fn() }));
vi.mock('./ConfigGenAiPicker', () => ({ ConfigGenAiPicker: () => null }));
vi.mock('./useConfigGenAi', () => ({
    useConfigGenAi: () => ({ provider: 'claude', model: 'm', timeoutMinutes: 1, requestFields: () => ({}), persist: vi.fn() }),
}));

const session = { sessionId: 'd1', messages: [] } as unknown as api.ConfigGenDialogSession;
const status = (patch: object) => ({ jobId: 'j1', elapsedSeconds: 1, ...patch }) as never;
const completed = () => status({ status: 'completed', result: { kind: 'setting' } });
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

let busy: boolean;
let onContentReplaced: ReturnType<typeof vi.fn<(content: string) => void>>;
let onBodySaved: ReturnType<typeof vi.fn<(content: string) => void>>;

const openAndSend = async () => {
    const view = render(
        <DialogEditPanel
            backendUrl=""
            uiCatalog={null}
            categoryId="stage"
            dirName="d"
            fileName="f"
            content="元の本文"
            isDirty={false}
            active
            onBodySaved={onBodySaved}
            onContentReplaced={onContentReplaced}
            onToast={vi.fn()}
            onBusyChange={next => { busy = next; }}
        />,
    );
    await flush();
    expect(busy).toBe(false);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '直して' } });
    fireEvent.click(screen.getByRole('button', { name: '送信' }));
    expect(busy).toBe(true);
    await flush();
    return view;
};

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    Element.prototype.scrollIntoView = vi.fn();
    busy = true;
    onContentReplaced = vi.fn();
    onBodySaved = vi.fn();
    vi.mocked(api.startConfigGenDialog).mockResolvedValue(session);
    vi.mocked(api.getConfigGenDialog).mockResolvedValue(session);
    vi.mocked(api.contentHash).mockResolvedValue('hash');
    vi.mocked(api.sendConfigGenDialog).mockResolvedValue({ jobId: 'j1' } as never);
    vi.mocked(getConfigFile).mockResolvedValue('直した本文');
});
afterEach(() => {
    cleanup();
    vi.useRealTimers();
});

describe('対話で編集の応答待ち', () => {
    it('結果が本文に入るまで続き、入ったら終わる', async () => {
        let deliver = (_text: string) => {};
        vi.mocked(getConfigFile).mockReturnValue(new Promise(resolve => { deliver = resolve; }));
        vi.mocked(api.getConfigGenStatus).mockResolvedValue(completed());
        await openAndSend();
        expect(busy).toBe(true);
        await flush(2000);
        expect(getConfigFile).toHaveBeenCalled();
        expect(busy).toBe(true);
        await act(async () => deliver('直した本文'));
        expect(onContentReplaced).toHaveBeenCalledWith('直した本文');
        expect(busy).toBe(false);
    });

    it('失敗・時間切れ・本文の読み直しの失敗でも必ず終わる', async () => {
        vi.mocked(api.getConfigGenStatus).mockResolvedValue(status({ status: 'error', error: 'x' }));
        await openAndSend();
        await flush(2000);
        expect(busy).toBe(false);
        cleanup();

        vi.mocked(api.getConfigGenStatus).mockResolvedValue(status({ status: 'running' }));
        await openAndSend();
        await flush(2000);
        expect(busy).toBe(true);
        await flush(7 * 60 * 1000);
        expect(busy).toBe(false);
        cleanup();

        vi.mocked(getConfigFile).mockRejectedValue(new Error('unreachable'));
        vi.mocked(api.getConfigGenStatus).mockResolvedValue(completed());
        await openAndSend();
        await flush(2000);
        expect(busy).toBe(false);
        expect(onContentReplaced).not.toHaveBeenCalled();
    });

    it('送信に失敗したら終わる', async () => {
        vi.mocked(api.sendConfigGenDialog).mockRejectedValue(new Error('unreachable'));
        await openAndSend();
        expect(busy).toBe(false);
        expect(onBodySaved).not.toHaveBeenCalled();
    });

    it('待っている間に別のファイルへ移ったら、遅れて届いた結果を本文へ入れない', async () => {
        let accept = () => {};
        vi.mocked(api.sendConfigGenDialog).mockReturnValue(new Promise(resolve => { accept = () => resolve({ jobId: 'j1' } as never); }));
        vi.mocked(api.getConfigGenStatus).mockResolvedValue(completed());
        const view = await openAndSend();
        view.unmount();
        expect(busy).toBe(false);
        await act(async () => accept());
        await flush(5000);
        expect(onBodySaved).not.toHaveBeenCalled();
        expect(onContentReplaced).not.toHaveBeenCalled();
    });
});
