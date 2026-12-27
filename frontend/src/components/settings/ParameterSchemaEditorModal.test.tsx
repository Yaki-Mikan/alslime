import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ParameterSchemaEditorModal } from './ParameterSchemaEditorModal';

vi.mock('../../firebase', () => ({ getIdToken: vi.fn(async () => 'token') }));

const stored = { schemaId: 'mine', schemaName: { ja: '保存済み', en: 'Saved' }, groups: [] };
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => ({
    ok: true,
    json: async () => (url.endsWith('/schemas') && !init?.method ? { schemas: [{ id: 'mine', name: stored.schemaName }] } : { schema: stored }),
}));
const onClose = vi.fn();
const UNSAVED = '変更内容が保存されていません。変更を破棄しますか？';

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { vi.unstubAllGlobals(); });

const open = async () => {
    const view = render(<ParameterSchemaEditorModal isOpen onClose={onClose} />);
    await screen.findByRole('option', { name: '保存済み (mine)' });
    return view;
};
const button = (name: string) => screen.getByRole('button', { name });
const close = () => fireEvent.click(screen.getAllByRole('button')[0]);
const select = () => fireEvent.change(screen.getAllByRole('combobox')[0], { target: { value: 'mine' } });
const rename = (from: string) => fireEvent.change(screen.getByDisplayValue(from), { target: { value: '書きかけ' } });
const load = async () => {
    select();
    await screen.findByDisplayValue('保存済み');
};
const expectAsked = (action: () => void) => {
    action();
    expect(screen.getByText(UNSAVED)).toBeInTheDocument();
    fireEvent.click(button('キャンセル'));
    expect(screen.queryByText(UNSAVED)).toBeNull();
    expect(screen.getByDisplayValue('書きかけ')).toBeInTheDocument();
};

it('新しく作った項目設定を編集すると、選び直す・新しく作る・閉じるのどれでも確認が出る', async () => {
    await open();
    rename('新規項目設定');
    for (const action of [select, () => fireEvent.click(button('新規作成')), close]) expectAsked(action);
    expect(onClose).not.toHaveBeenCalled();
    close();
    fireEvent.click(button('はい'));
    expect(onClose).toHaveBeenCalledOnce();
});

it('コピーした項目設定も編集すれば確認が出て、読み込んだものを編集してからのコピーでも出る', async () => {
    await open();
    await load();
    rename('保存済み');
    expectAsked(() => fireEvent.click(button('コピー')));
    fireEvent.click(button('新規作成'));
    fireEvent.click(button('はい'));
    await load();
    fireEvent.click(button('コピー'));
    rename('保存済み_Copy');
    for (const action of [select, () => fireEvent.click(button('新規作成')), close]) expectAsked(action);
});

it('作った直後やコピーした直後は確認を出さず、新しく作ったものとして保存する', async () => {
    await open();
    fireEvent.click(button('新規作成'));
    expect(screen.queryByText(UNSAVED)).toBeNull();
    await load();
    fireEvent.click(button('コピー'));
    expect(screen.getByDisplayValue('保存済み_Copy')).toBeInTheDocument();
    expect(screen.queryByText('（変更あり）')).toBeNull();
    rename('保存済み_Copy');
    expect(screen.getByText('（変更あり）')).toBeInTheDocument();
    fireEvent.click(button('保存'));
    await waitFor(() => expect(screen.queryByText('（変更あり）')).toBeNull());
    const saved = fetchMock.mock.calls.filter(call => call[1]?.method);
    expect(saved.map(call => call[1]?.method)).toEqual(['POST']);
    close();
    expect(onClose).toHaveBeenCalledOnce();
});
