import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MessageList } from './MessageList';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import {
    deleteImageAnalysis,
    getAllImageAttachments,
    getImageAnalysisStatus,
    imageAnalysisTurnKey,
} from '../../api/comfyui';

vi.mock('../../api/comfyui', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../api/comfyui')>();
    return {
        ...actual,
        getAllImageAttachments: vi.fn(),
        getImageAnalysisStatus: vi.fn(),
        deleteImageAnalysis: vi.fn(),
    };
});

vi.mock('../../api/tts', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../api/tts')>();
    return { ...actual, getTTSConfig: vi.fn(() => new Promise(() => { /* 応答しない */ })) };
});

vi.mock('../../lib/authFetch', () => ({
    authFetch: vi.fn(() => new Promise(() => { /* 応答しない */ })),
}));

class NoopIntersectionObserver {
    observe() { /* 何もしない */ }
    unobserve() { /* 何もしない */ }
    disconnect() { /* 何もしない */ }
    takeRecords() { return []; }
}

const noop = () => { /* 何もしない */ };

function renderList() {
    return render(
        <MessageList
            messages={[
                { id: 'message-1', role: 'agent', content: '[TURN character="Alice" id="t_a"]一つ目[/TURN][TURN character="Alice" id="t_b"]二つ目[/TURN]' },
            ]}
            settings={DEFAULT_SETTINGS}
            editingState={null}
            onEditStart={noop}
            onEditCancel={noop}
            onEditSave={noop}
            onEditChange={noop}
            onRegenerate={noop}
            onRegenerateWithModel={noop}
            regenerateClaudeEffort={'medium' as never}
            regenerateAntigravityThinking={'medium' as never}
            regenerateMuseEffort={'medium' as never}
            models={[]}
            selectedModel=""
            selectedModelProvider={'claude' as never}
            isLoading={false}
            backendUrl=""
            sessionId="session-1"
            imageGenEnabled
            imageBackend="comfyui"
        />
    );
}

describe('AI分析破棄ボタン', () => {
    beforeEach(() => {
        vi.stubGlobal('IntersectionObserver', NoopIntersectionObserver);
        vi.mocked(getAllImageAttachments).mockResolvedValue({});
        vi.mocked(deleteImageAnalysis).mockResolvedValue(undefined);
    });

    it('チャットバブルの鍵は TURN ID を優先し、無ければ TURN 番号に # を付ける', () => {
        expect(imageAnalysisTurnKey('t_a', 0)).toBe('t_a');
        expect(imageAnalysisTurnKey(null, 3)).toBe('#3');
        expect(imageAnalysisTurnKey(null, null)).toBe('');
    });

    it('今の生成方式の保持があるチャットバブルだけ押せ、押すと破棄して保持状況を取り直す', async () => {
        vi.mocked(getImageAnalysisStatus)
            .mockResolvedValueOnce({ backend: 'comfyui', turns: { 'message-1': ['t_a'] } })
            .mockResolvedValue({ backend: 'comfyui', turns: {} });
        renderList();

        await waitFor(() => {
            const buttons = screen.getAllByRole('button', { name: 'AI分析破棄' });
            expect(buttons).toHaveLength(2);
            expect(buttons[0]).toBeEnabled();
            expect(buttons[1]).toBeDisabled();
        });

        fireEvent.click(screen.getAllByRole('button', { name: 'AI分析破棄' })[0]);

        await waitFor(() => {
            expect(deleteImageAnalysis).toHaveBeenCalledWith('', 'session-1', 'message-1', 't_a', 0);
        });
        await waitFor(() => {
            for (const button of screen.getAllByRole('button', { name: 'AI分析破棄' })) {
                expect(button).toBeDisabled();
            }
        });
        expect(vi.mocked(getImageAnalysisStatus).mock.calls.length).toBeGreaterThanOrEqual(2);
    });
});
