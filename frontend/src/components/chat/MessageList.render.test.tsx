import { beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MessageList } from './MessageList';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import { MESSAGE_LIST_I18N_KEYS } from '../../constants/i18n';
import { generateFromChat, getAllImageAttachments, getImageAnalysisStatus, resolveAuthedImageUrl, type ImageAttachment } from '../../api/comfyui';
import * as i18n from '../../api/i18n';

vi.mock('../../api/comfyui', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/comfyui')>(),
    getAllImageAttachments: vi.fn(),
    getImageAnalysisStatus: vi.fn(),
    generateFromChat: vi.fn(),
    resolveAuthedImageUrl: vi.fn(),
}));
vi.mock('../../lib/axios', () => ({ default: { get: vi.fn(async () => ({ data: { status: 'processing', stage: 'rendering' } })), post: vi.fn() } }));
vi.mock('../../lib/authFetch', () => ({ authFetch: vi.fn(() => new Promise(() => { /* 応答しない */ })) }));

const noop = () => { /* 何もしない */ };
const agent = (id: string) => ({ id, role: 'agent' as const, content: `[TURN character="Alice" id="t_${id}"]本文${id}[/TURN]` });
const messages = ['a1', 'a2', 'a3', 'a4'].map(agent);
const fixed = {
    messages, settings: DEFAULT_SETTINGS, editingState: null, onEditStart: noop, onEditCancel: noop, onEditSave: noop, onEditChange: noop,
    onRegenerate: noop, onRegenerateWithModel: noop, regenerateClaudeEffort: 'medium', regenerateAntigravityThinking: 'medium',
    regenerateMuseEffort: 'medium', models: [], selectedModel: '', selectedModelProvider: 'claude', isLoading: false,
    backendUrl: '', sessionId: 'session-1', imageGenEnabled: true, imageBackend: 'comfyui',
} as unknown as ComponentProps<typeof MessageList>;

// 画面との重なりは jsdom では起きないため、テストから知らせる
class FakeObserver {
    static all: FakeObserver[] = [];
    targets = new Set<Element>();
    readonly callback: IntersectionObserverCallback;
    readonly options?: IntersectionObserverInit;
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.callback = callback;
        this.options = options;
        FakeObserver.all.push(this);
    }
    observe(el: Element) { this.targets.add(el); }
    unobserve(el: Element) { this.targets.delete(el); }
    disconnect() { this.targets.clear(); }
}
const intersect = (matches: (el: HTMLElement) => boolean, isIntersecting = true) => act(async () => {
    for (const observer of FakeObserver.all) {
        const entries = Array.from(observer.targets).filter(el => matches(el as HTMLElement))
            .map(target => ({ target, isIntersecting }) as unknown as IntersectionObserverEntry);
        if (entries.length > 0) observer.callback(entries, observer as unknown as IntersectionObserver);
    }
});
const attachment = (id: string, messageId: string): ImageAttachment => ({ id, filename: `${id}.png`, turnId: `t_${messageId}` }) as unknown as ImageAttachment;
const fetched = () => vi.mocked(resolveAuthedImageUrl).mock.calls.map(call => call[2]);

beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    FakeObserver.all = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    vi.mocked(getAllImageAttachments).mockResolvedValue({});
    vi.mocked(getImageAnalysisStatus).mockResolvedValue({ backend: 'comfyui', turns: {} });
    vi.mocked(resolveAuthedImageUrl).mockReset().mockImplementation(async (_backend, _session, filename) => `blob:${filename}`);
});

// 編集ボタンの文言は吹き出しを描くたびに 1 度だけ引かれるため、描いた回数として数える
const countDraws = () => {
    const spy = vi.spyOn(i18n, 'resolveMessage');
    return () => {
        const n = spy.mock.calls.filter(call => call[1] === MESSAGE_LIST_I18N_KEYS.editThisMessage).length;
        spy.mockClear();
        return n;
    };
};

it('入力で親が描き直されても、内容の変わらない吹き出しは描き直さない', async () => {
    const view = render(<MessageList {...fixed} onOpenMuseLogin={() => undefined} />);
    await act(async () => { /* 初めの取得を終わらせる */ });
    const draws = countDraws();
    view.rerender(<MessageList {...fixed} onOpenMuseLogin={() => undefined} />);
    expect(draws()).toBe(0);
    view.rerender(<MessageList {...fixed} settings={{ ...DEFAULT_SETTINGS }} onOpenMuseLogin={() => undefined} />);
    expect(draws()).toBe(messages.length);
});

it('Museのログインは固定した関数からも最新の処理を呼び、渡されなければ出さない', async () => {
    const error = [{ id: 'e1', role: 'agent', errorType: 'auth', content: 'error.muse.loginRequired' }] as unknown as typeof fixed.messages;
    const [first, second] = [vi.fn(), vi.fn()];
    const view = render(<MessageList {...fixed} messages={error} />);
    const without = screen.queryAllByRole('button').length;
    view.rerender(<MessageList {...fixed} messages={error} onOpenMuseLogin={first} />);
    view.rerender(<MessageList {...fixed} messages={error} onOpenMuseLogin={second} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(without + 1);
    buttons.forEach(button => { if (/サインイン/.test(button.textContent ?? '')) fireEvent.click(button); });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
});

it('画像生成の段階が変わった吹き出しだけを描き直す', async () => {
    vi.mocked(generateFromChat).mockResolvedValue({ jobId: 'job' } as never);
    render(<MessageList {...fixed} />);
    await act(async () => { /* 初めの取得を終わらせる */ });
    const draws = countDraws();
    fireEvent.click(screen.getAllByText('画像生成', { selector: 'button span' })[1].closest('button')!);
    await waitFor(() => expect(generateFromChat).toHaveBeenCalledWith('', 'session-1', 'a2', 't_a2', 0));
    // 進行中の表示は押した吹き出しにだけ出る
    await waitFor(() => expect(screen.getAllByText('画像生成', { selector: 'button span' })).toHaveLength(3));
    // 予約・描画中と段階が変わっても、描き直すのは押した吹き出しだけ
    const drawn = draws();
    expect(drawn).toBeGreaterThan(0);
    expect(drawn).toBeLessThan(messages.length);
});

it('縮小画像は近づくまで取得せず、拡大表示はすぐ取得する', async () => {
    vi.mocked(getAllImageAttachments).mockResolvedValue({ a1: [attachment('one', 'a1')], a4: [attachment('four', 'a4')] });
    render(<MessageList {...fixed} />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: /生成/ })).toHaveLength(2));
    expect(fetched()).toEqual([]);
    const far = screen.getAllByRole('img', { name: /生成/ })[1];
    const observer = await waitFor(() => {
        const found = FakeObserver.all.find(o => o.targets.has(far));
        expect(found).toBeDefined();
        return found!;
    });
    expect((observer.options?.root as HTMLElement).contains(far)).toBe(true);
    expect(observer.options?.rootMargin).toBe('100% 0px');
    await intersect(el => el === far);
    expect(fetched()).toEqual(['four.png']);
    await waitFor(() => expect(document.querySelector('img[src="blob:four.png"]')).not.toBeNull());
    fireEvent.click(document.querySelector('img[src="blob:four.png"]')!);
    await waitFor(() => expect(fetched()).toEqual(['four.png', 'four.png']));
});

it('背景は今までの決まりで切り替わり、同じ画像の間は取得も切り替えも起きない', async () => {
    vi.mocked(getAllImageAttachments).mockResolvedValue({ a1: [attachment('one', 'a1')], a3: [attachment('three', 'a3')] });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { queueMicrotask(() => callback(0)); return 0; });
    const settings = { ...DEFAULT_SETTINGS, enableBackgroundImage: true, backgroundImageScope: 'chat' as const };
    const onChange = vi.fn();
    const view = render(<MessageList {...fixed} settings={settings} onActiveBackgroundChange={onChange} />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: /生成/ })).toHaveLength(2));

    // 吹き出しは 100px ごとに並び、表示範囲は 200px（中央は 100px）とする
    let top = 0;
    const measured = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const key = (this as HTMLElement).dataset.turnKey;
        const i = key ? messages.findIndex(m => key.startsWith(m.id)) : -1;
        return (i >= 0 ? { top: i * 100 - top, height: 100 } : { top: 0, height: 200 }) as DOMRect;
    });
    const scroller = document.querySelector('[data-message-scroll]')!;
    const scrollTo = async (next: number) => {
        top = next;
        const indexOf = (el: HTMLElement) => messages.findIndex(m => el.dataset.turnKey?.startsWith(m.id));
        const isVisible = (i: number) => i * 100 - top > -100 && i * 100 - top < 200;
        await intersect(el => indexOf(el) >= 0 && isVisible(indexOf(el)));
        await intersect(el => indexOf(el) >= 0 && !isVisible(indexOf(el)), false);
        await act(async () => { fireEvent.scroll(scroller); });
        return onChange.mock.lastCall?.[0];
    };
    expect(await scrollTo(-40)).toBe('blob:one.png');
    // 中央の a2 には画像が無いため、上の a1 の画像のまま
    const calls = fetched().length;
    onChange.mockClear();
    measured.mockClear();
    for (const y of [60, 70, 80]) {
        top = y;
        await act(async () => { fireEvent.scroll(scroller); });
    }
    expect(fetched()).toHaveLength(calls);
    expect(onChange).not.toHaveBeenCalled();
    // 測るのは入れ物と、見えている吹き出しだけ
    expect(measured.mock.calls.length).toBeLessThanOrEqual(3 * 3);

    expect(await scrollTo(150)).toBe('blob:three.png');
    expect(await scrollTo(250)).toBe('blob:three.png');
    expect(await scrollTo(-40)).toBe('blob:one.png');

    // 見えている吹き出しが無いときと、設定を切ったときは消す
    await intersect(el => !!el.dataset.turnKey, false);
    expect(onChange.mock.lastCall?.[0]).toBeNull();
    expect(await scrollTo(150)).toBe('blob:three.png');
    view.rerender(<MessageList {...fixed} settings={{ ...settings, enableBackgroundImage: false }} onActiveBackgroundChange={onChange} />);
    expect(onChange.mock.lastCall?.[0]).toBeNull();

    // 取得に失敗したときは今の背景を残し、次に動かしたときにもう一度取得する
    view.rerender(<MessageList {...fixed} settings={settings} onActiveBackgroundChange={onChange} />);
    expect(await scrollTo(-40)).toBe('blob:one.png');
    vi.mocked(resolveAuthedImageUrl).mockRejectedValue(new Error('失敗'));
    expect(await scrollTo(150)).toBe('blob:one.png');
    vi.mocked(resolveAuthedImageUrl).mockImplementation(async (_backend, _session, filename) => `blob:${filename}`);
    expect(await scrollTo(151)).toBe('blob:three.png');
});

it('作り直す前の応答の画像は、縮小画像にも背景にも出さない', async () => {
    const responded = '2026-01-01T00:00:10Z';
    const made = (id: string, over: Record<string, unknown>) => ({ id, filename: `${id}.png`, turnIndex: 0, ...over }) as unknown as ImageAttachment;
    const list = [
        { ...agent('a1'), timestamp: responded },
        { id: 'a2', role: 'agent' as const, content: '番号の無い応答', timestamp: responded },
    ];
    vi.mocked(getAllImageAttachments).mockResolvedValue({
        a1: [made('now', { turnId: 't_a1', createdAt: '2026-01-01T00:00:20Z' }), made('old', { turnId: 't_old', createdAt: '2026-01-01T00:00:20Z' })],
        a2: [made('before', { turnId: 't_old', createdAt: '2026-01-01T00:00:05Z' })],
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { queueMicrotask(() => callback(0)); return 0; });
    const onChange = vi.fn();
    const settings = { ...DEFAULT_SETTINGS, enableBackgroundImage: true, backgroundImageScope: 'chat' as const };
    render(<MessageList {...fixed} messages={list as typeof fixed.messages} settings={settings} onActiveBackgroundChange={onChange} />);
    await waitFor(() => expect(screen.getAllByRole('img', { name: /生成/ })).toHaveLength(1));
    await intersect(() => true);
    await waitFor(() => expect(onChange.mock.lastCall?.[0]).toBe('blob:now.png'));
    expect(new Set(fetched())).toEqual(new Set(['now.png']));
});

it('自分の発言は空にして保存できず、応答は空でも保存できる', async () => {
    const user = { id: 'u1', role: 'user' as const, content: 'こんにちは' };
    const list = [user, agent('a1')] as typeof fixed.messages;
    const save = () => screen.getByRole('button', { name: '保存' });
    const view = render(<MessageList {...fixed} messages={list} editingState={{ messageId: 'u1', turnIndex: 0, content: ' \n　' }} />);
    expect(save()).toBeDisabled();
    view.rerender(<MessageList {...fixed} messages={list} editingState={{ messageId: 'u1', turnIndex: 0, content: 'はい' }} />);
    expect(save()).toBeEnabled();
    view.rerender(<MessageList {...fixed} messages={list} editingState={{ messageId: 'a1', turnIndex: 0, content: '' }} />);
    expect(save()).toBeEnabled();
    await act(async () => { /* 初めの取得を終わらせる */ });
});
