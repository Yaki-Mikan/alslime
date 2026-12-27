import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { COMMON_I18N_KEYS, CHAT_VIEW_I18N_KEYS } from '../../constants/i18n';
import { SummaryModal } from './SummaryModal';

const summary = { id: 's', throughMessageId: 'agent-2', content: '元の要約', createdAt: '' };
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

const renderModal = (saved: boolean, busy = false) => {
    const onClose = vi.fn();
    const onSave = vi.fn(async () => saved);
    const onUndo = vi.fn();
    render(<SummaryModal summary={summary} busy={busy} onClose={onClose} onSave={onSave} onUndo={onUndo} t={(key) => key} />);
    return { onClose, onSave, onUndo };
};

it('書き直した要約を保存して閉じる', async () => {
    const { onClose, onSave } = renderModal(true);
    expect(button(COMMON_I18N_KEYS.save).disabled).toBe(true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '書き直した要約' } });
    fireEvent.click(button(COMMON_I18N_KEYS.save));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith('書き直した要約');
});

it('保存に失敗したら書きかけを残して開いたままにする', async () => {
    const { onClose, onSave } = renderModal(false);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '書きかけ' } });
    fireEvent.click(button(COMMON_I18N_KEYS.save));
    await waitFor(() => expect(onSave).toHaveBeenCalled());
    await waitFor(() => expect(button(COMMON_I18N_KEYS.save).disabled).toBe(false));
    expect(onClose).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('書きかけ');
});

it('応答や要約の途中は書き直しも取り消しもできない', () => {
    renderModal(true, true);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '別の文' } });
    expect(button(COMMON_I18N_KEYS.save).disabled).toBe(true);
    expect(button(CHAT_VIEW_I18N_KEYS.summaryUndo).disabled).toBe(true);
});
