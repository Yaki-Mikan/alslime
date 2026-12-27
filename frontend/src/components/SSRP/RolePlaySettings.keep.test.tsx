import { createRef } from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { getParameterSchema, getParameterSchemas } from '../../api/parameters';
import { RolePlaySettings, type RolePlaySettingsHandlers } from './RolePlaySettings';

vi.mock('../../lib/axios', () => ({ default: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('../../lib/authFetch', () => ({ authFetch: vi.fn(async () => ({ ok: true, json: async () => ({}) })) }));
vi.mock('../../api/global-settings', () => ({ getGlobalSettings: vi.fn(async () => ({})), updateGlobalSettings: vi.fn() }));
vi.mock('../../api/ssrp', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/ssrp')>(),
    listPresets: vi.fn(async () => []), getRelationshipOptions: vi.fn(async () => []),
}));
vi.mock('../../api/parameters', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/parameters')>(),
    getParameterSchemas: vi.fn(), getParameterSchema: vi.fn(),
}));

const schemas = [{ id: 'first', name: { ja: '一' } }, { id: 'second', name: { ja: '二' } }];
const session = (character: string) => ({ characters: [character], userName: character, parameterSchemaId: 'second' });
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

const ref = createRef<RolePlaySettingsHandlers>();
const element = (isOpen: boolean, initialSettings: unknown) => (
    <RolePlaySettings ref={ref} isOpen={isOpen} initialSettings={initialSettings} onClose={vi.fn()} onStartSession={vi.fn()} backendUrl="" uiCatalog={null} />
);
const panel = () => ref.current!.getCurrentSettings();
const change = (settings: Record<string, unknown>) => act(async () => { ref.current!.applySettings({ ...panel(), ...settings }); });

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getParameterSchemas).mockResolvedValue(schemas as never);
    vi.mocked(getParameterSchema).mockImplementation(async id => ({ schemaId: id, schemaName: { ja: id }, groups: [] }) as never);
});

it('欄を変えて閉じて開き直しても残り、会話の設定が新しくなればその内容になる', async () => {
    const first = session('A');
    const view = render(element(true, first));
    await settle();
    expect(panel()).toMatchObject({ characters: ['A'], parameterSchemaId: 'second' });
    await change({ characters: ['変更'], userName: '変更' });
    view.rerender(element(false, first));
    view.rerender(element(true, first));
    await settle();
    expect(panel()).toMatchObject({ characters: ['変更'], userName: '変更' });

    view.rerender(element(true, session('B')));
    await settle();
    expect(panel()).toMatchObject({ characters: ['B'], userName: 'B' });
    // 同じ会話を開き直すと、中身が同じでも新しく届いた設定になる
    await change({ characters: ['変更'] });
    view.rerender(element(true, session('B')));
    await settle();
    expect(panel().characters).toEqual(['B']);
});

it('一覧を読み込んでいる間の変更は、読み込みが終わっても残る', async () => {
    let finish: (value: never) => void = () => {};
    vi.mocked(getParameterSchemas).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    render(element(true, session('A')));
    expect(panel().characters).toEqual(['A']);
    await change({ characters: ['変更'] });
    await act(async () => { finish(schemas as never); });
    await settle();
    expect(panel().characters).toEqual(['変更']);
});

it('会話を始める前に選んだ項目設定は開き直しても残り、選んでいないときだけ先頭になる', async () => {
    const view = render(element(true, null));
    await settle();
    expect(panel().parameterSchemaId).toBe('first');
    await change({ parameterSchemaId: 'second' });
    view.rerender(element(false, null));
    view.rerender(element(true, null));
    await settle();
    expect(panel().parameterSchemaId).toBe('second');
    expect(vi.mocked(getParameterSchema).mock.lastCall?.[0]).toBe('second');
});

it('反映済みと伝えた会話の設定では、欄の内容を置き換えない', async () => {
    const view = render(element(true, session('A')));
    await settle();
    await change({ characters: ['変更'] });
    const next = session('A');
    ref.current!.markSettingsApplied(next);
    view.rerender(element(true, next));
    await settle();
    expect(panel().characters).toEqual(['変更']);
    view.rerender(element(false, next));
    view.rerender(element(true, next));
    await settle();
    expect(panel().characters).toEqual(['変更']);
});
