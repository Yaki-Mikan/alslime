import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MessageList } from './MessageList';
import { DEFAULT_SETTINGS } from '../../types/Settings';
import { generateFromChat, getAllImageAttachments, getImageAnalysisStatus } from '../../api/comfyui';
import { startTTSRead } from '../../api/tts';

const pending = () => new Promise<never>(() => { /* 応答しない */ });

vi.mock('../../api/comfyui', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/comfyui')>(),
    getAllImageAttachments: vi.fn(),
    getImageAnalysisStatus: vi.fn(),
    generateFromChat: vi.fn(),
}));
vi.mock('../../api/tts', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/tts')>(),
    getTTSConfig: vi.fn(async () => ({ stopButtonEnabled: false })),
    fetchTTSAudioIndex: vi.fn(async () => ({ entries: {} })),
    startTTSRead: vi.fn(),
}));
vi.mock('../../api/jobs', async (importOriginal) => ({
    ...await importOriginal<typeof import('../../api/jobs')>(),
    fetchJobs: vi.fn(async () => ({ jobs: [] })),
}));
vi.mock('../../lib/authFetch', () => ({ authFetch: vi.fn(() => new Promise(() => { /* 応答しない */ })) }));

const noop = () => { /* 何もしない */ };
const agent = (id: string) => ({ id, role: 'agent' as const, content: `[TURN character="Alice" id="t_${id}"]本文[/TURN]` });

const renderList = (messages: Array<{ id?: string; role: 'user' | 'agent'; content: string }>, isRegenerating = false) => render(
    <MessageList
        messages={messages}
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
        isLoading
        isRegenerating={isRegenerating}
        backendUrl=""
        sessionId="session-1"
        imageGenEnabled
        imageBackend="comfyui"
        ttsEnabled
    />
);

const buttons = (text: string) => screen.getAllByText(text, { selector: 'button span' }).map(el => el.closest('button')!);

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('IntersectionObserver', class { observe = noop; unobserve = noop; disconnect = noop; });
    vi.mocked(getAllImageAttachments).mockResolvedValue({});
    vi.mocked(getImageAnalysisStatus).mockResolvedValue({ backend: 'comfyui', turns: { a1: ['t_a1'], a2: ['t_a2'] } });
    vi.mocked(generateFromChat).mockImplementation(pending);
    vi.mocked(startTTSRead).mockImplementation(pending);
});

it('応答待ち中も、既にある応答の画像生成と読み上げを予約できる', async () => {
    renderList([agent('a1'), { role: 'user', content: '続き' }]);
    await waitFor(() => expect(buttons('AI分析破棄')[0]).toBeEnabled());
    fireEvent.click(buttons('画像生成')[0]);
    await waitFor(() => expect(generateFromChat).toHaveBeenCalledWith('', 'session-1', 'a1', 't_a1', 0));
    fireEvent.click(buttons('読み上げ')[0]);
    await waitFor(() => expect(startTTSRead).toHaveBeenCalled());
});

it('再生成中は、作り直している最中の応答だけ予約できない', async () => {
    renderList([agent('a1'), { id: 'u1', role: 'user', content: '続き' }, agent('a2')], true);
    await waitFor(() => expect(buttons('AI分析破棄')[1]).toBeEnabled());
    for (const text of ['画像生成', '読み上げ', '全体読み上げ']) {
        const [before, remaking] = buttons(text);
        expect(before).toBeEnabled();
        expect(remaking).toBeDisabled();
        expect(remaking).toHaveAttribute('title', '再生成中のため予約できません');
    }
});

it('再生成でない応答待ちなら、最後が応答でも予約できる', () => {
    renderList([agent('a1')]);
    for (const text of ['画像生成', '読み上げ', '全体読み上げ']) expect(buttons(text)[0]).toBeEnabled();
});
