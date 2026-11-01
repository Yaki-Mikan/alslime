import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { fetchUserModels, saveUserModels } from '../../api/user-models';
import { COMMON_I18N_KEYS, COMMON_TEXT_FALLBACK_JA, SETTINGS_I18N_KEYS, SETTINGS_TEXT_FALLBACK_JA } from '../../constants/i18n';
import { ModelListEditorModal } from './ModelListEditorModal';

vi.mock('../../api/user-models', () => ({
    fetchUserModels: vi.fn(),
    saveUserModels: vi.fn(),
    pingModel: vi.fn(),
}));

describe('モデル一覧の編集', () => {
    it('保存エラーの文言の下に原因のモデルを表示する', async () => {
        const user = userEvent.setup();
        // 先に追加したモデルが後から内蔵になり、新しく足した行とは別の行が原因で保存が弾かれる。
        vi.mocked(fetchUserModels).mockResolvedValue({
            builtin: [],
            added: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }],
            hidden: [],
        });
        vi.mocked(saveUserModels).mockRejectedValue({
            response: {
                data: {
                    messageKey: 'error.modelIdConflictsBuiltIn',
                    details: { modelId: 'claude-opus-5-5', modelName: 'Claude Opus 5.5' },
                },
            },
        });
        render(
            <ModelListEditorModal
                isOpen
                onClose={vi.fn()}
                uiCatalog={{
                    lang: 'ja',
                    defaultLang: 'ja',
                    fallbackLang: 'ja',
                    messages: { 'error.modelIdConflictsBuiltIn': '内蔵デフォルトと同じモデル ID は追加できません。' },
                }}
            />
        );

        await user.type(
            await screen.findByPlaceholderText(SETTINGS_TEXT_FALLBACK_JA[SETTINGS_I18N_KEYS.modelEditorNewIdPlaceholder]),
            'gemini-4-argon',
        );
        await user.click(screen.getByRole('button', { name: SETTINGS_TEXT_FALLBACK_JA[SETTINGS_I18N_KEYS.modelEditorAddButton] }));
        await user.click(screen.getByRole('button', { name: COMMON_TEXT_FALLBACK_JA[COMMON_I18N_KEYS.save] }));

        const message = await screen.findByText(/内蔵デフォルトと同じモデル ID は追加できません。/);
        expect(message).toHaveTextContent('対象のモデル：Claude Opus 5.5（claude-opus-5-5）');
    });
});
