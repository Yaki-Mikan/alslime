import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { saveConfigFile } from '../../api/config-editor';
import { ConfigEditorModal } from './ConfigEditorModal';

let setBusy: (busy: boolean) => void = () => {};
vi.mock('../common/CodeEditor', () => ({
    CodeEditor: ({ value, onChange, readOnly }: { value: string; onChange: (v: string) => void; readOnly?: boolean }) => (
        <textarea aria-label="本文" value={value} readOnly={readOnly} onChange={e => onChange(e.target.value)} />
    ),
}));
vi.mock('../material/files/DialogEditPanel', () => ({
    DialogEditPanel: ({ onBusyChange }: { onBusyChange: (busy: boolean) => void }) => {
        setBusy = onBusyChange;
        return null;
    },
}));
vi.mock('../../api/api-providers', () => ({ fetchApiProviders: vi.fn(() => Promise.resolve([])) }));
vi.mock('../../api/config-editor', () => ({
    getCategories: vi.fn(() => Promise.resolve([{ id: 'stage', label: '舞台', isCharacter: false }])),
    getInitialContent: vi.fn(() => Promise.resolve('')),
    listConfigFiles: vi.fn(() => Promise.resolve([{ dirName: 'd', name: '城' }])),
    getConfigFile: vi.fn(() => Promise.resolve('城の本文')),
    saveConfigFile: vi.fn(() => Promise.resolve()),
    listTemplates: vi.fn(() => Promise.resolve(['標準'])),
    getDefaultTemplates: vi.fn(() => Promise.resolve({})),
    listProviderInstructions: vi.fn(() => Promise.resolve([])),
    listConfigGenInstructions: vi.fn(() => Promise.resolve([])),
    listComfyDirectives: vi.fn(() => Promise.resolve([])),
    normalizeConfigGenInstructionLocale: () => 'ja',
}));

it('AIが本文を書き換えている間は、編集・保存・削除・テンプレートの適用ができず、終われば戻る', async () => {
    const user = userEvent.setup();
    render(
        <ConfigEditorModal isOpen backendUrl="" openFileRequest={{ categoryId: 'stage', dirName: 'd', fileName: '城' }} onOpenFileRequestConsumed={vi.fn()} />,
    );
    const body = await screen.findByDisplayValue('城の本文');
    const operations = () => ['保存', '別の名前で保存', /標準/, /削除/].map(name => screen.getByRole('button', { name }) as HTMLButtonElement);
    const openMenu = async () => {
        await user.click(screen.getByRole('button', { name: 'その他の操作' }));
        await screen.findByRole('button', { name: /標準/ });
    };
    await openMenu();
    expect(operations().map(b => b.disabled)).toEqual([false, false, false, false]);

    act(() => setBusy(true));
    expect(operations().map(b => b.disabled)).toEqual([true, true, true, true]);
    expect(screen.getByRole('status').textContent).toContain('AI が本文を修正しています');
    await user.type(body, 'x{Control>}s{/Control}');
    expect(screen.getByLabelText('本文')).toHaveValue('城の本文');
    expect(saveConfigFile).not.toHaveBeenCalled();

    act(() => setBusy(false));
    // 本文を押した時点でメニューは閉じている
    await openMenu();
    expect(operations().map(b => b.disabled)).toEqual([false, false, false, false]);
    expect(screen.queryByRole('status')).toBeNull();
    await user.type(screen.getByLabelText('本文'), 'x');
    expect(screen.getByLabelText('本文')).toHaveValue('城の本文x');
});
