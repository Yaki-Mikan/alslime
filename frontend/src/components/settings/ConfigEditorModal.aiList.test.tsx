import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getComfyUIConfig, type ComfyUIConfig } from '../../api/comfyui';
import {
    getComfyDirective,
    getConfigGenInstruction,
    getConfigGenTemplate,
    getProviderInstruction,
    saveComfyDirective,
    saveConfigGenInstruction,
    saveConfigGenTemplate,
    saveProviderInstruction,
} from '../../api/config-editor';
import { ConfigEditorModal } from './ConfigEditorModal';

vi.mock('../common/CodeEditor', () => ({
    CodeEditor: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
        <textarea aria-label="本文" value={value} onChange={e => onChange(e.target.value)} />
    ),
}));
vi.mock('../material/files/DialogEditPanel', () => ({ DialogEditPanel: () => null }));
vi.mock('./character/CharacterTagsEditor', () => ({ CharacterTagsEditor: () => null }));
vi.mock('./character/EmotionImageTab', () => ({ EmotionImageTab: () => null }));
vi.mock('./character/ImageGenTab', () => ({ ImageGenTab: () => null }));
vi.mock('./character/VoiceTab', () => ({ VoiceTab: () => null }));
vi.mock('./character/LinkedSettingsTab', () => ({ LinkedSettingsTab: () => null }));

vi.mock('../../api/api-providers', () => ({
    fetchApiProviders: vi.fn(() => Promise.resolve([
        { id: 'c1', preset: 'custom', label: '自分の接続', baseUrl: '', authScheme: 'bearer', enabled: true, hasApiKey: true },
    ])),
    fetchApiProviderSystemPrompt: vi.fn(() => Promise.resolve({ content: '接続の本文', label: '', locale: 'ja', file: '' })),
    saveApiProviderSystemPrompt: vi.fn(),
}));
vi.mock('../../api/comfyui', async importOriginal => ({
    ...(await importOriginal<typeof import('../../api/comfyui')>()),
    getComfyUIConfig: vi.fn(),
}));

const provider = (id: string, label: string) => ({ id, label, file: `${id}.md`, exists: true, hasDefault: true });
const generation = (target: string, method: string) => ({
    id: `${target}-${method}-ja`, label: method, kind: 'instruction', target, method, locale: 'ja', file: `${target}-${method}.md`, exists: true,
});
const directiveBases = ['natural', 'natural_short', 'natural_third', 'natural_third_short', 'danbooru', 'danbooru_third'];

vi.mock('../../api/config-editor', () => ({
    getCategories: vi.fn(() => Promise.resolve([
        { id: 'character', label: 'キャラクター', isCharacter: true },
        { id: 'stage', label: '舞台', isCharacter: false },
    ])),
    getInitialContent: vi.fn(() => Promise.resolve('')),
    listConfigFiles: vi.fn(() => Promise.resolve([])),
    listTemplates: vi.fn(() => Promise.resolve([])),
    getDefaultTemplates: vi.fn(() => Promise.resolve({})),
    listProviderInstructions: vi.fn(() => Promise.resolve([
        provider('claude', 'Claude 指示ファイル'),
        provider('muse-ja', 'Muse Code システムプロンプト（日本語）'),
        provider('muse-memory', 'Muse Code メモリ（MEMORY.md）'),
        provider('openai-compat-ja', 'API共通基本指示（日本語）'),
        provider('openai-compat-deepseek-ja', 'DeepSeek基本指示（日本語）'),
    ])),
    getProviderInstruction: vi.fn((_: string, id: string) => Promise.resolve(`${id} の本文`)),
    listConfigGenInstructions: vi.fn(() => Promise.resolve([
        generation('character', 'one_shot'), generation('character', 'dialog'), generation('stage', 'one_shot'),
    ])),
    getConfigGenInstruction: vi.fn((_: string, id: string) => Promise.resolve(`${id} の本文`)),
    listConfigGenTemplates: vi.fn(() => Promise.resolve(['標準'])),
    getConfigGenTemplate: vi.fn(() => Promise.resolve('入力項目の本文')),
    getConfigGenTemplateDefaults: vi.fn(() => Promise.resolve({})),
    configGenTemplateDefaultName: () => '標準',
    listComfyDirectives: vi.fn(() => Promise.resolve(['', 'api_v5_', 'api_v4_5_'].flatMap(prefix => (
        directiveBases.map(base => ({ id: prefix + base, label: `タグ判定指示 ${prefix}${base}`, file: `${prefix}${base}.md`, exists: true }))
    )))),
    saveProviderInstruction: vi.fn(),
    saveComfyDirective: vi.fn(),
    saveConfigGenInstruction: vi.fn(),
    saveConfigGenTemplate: vi.fn(),
    getComfyDirective: vi.fn((_: string, id: string) => Promise.resolve(`${id} の本文`)),
    normalizeConfigGenInstructionLocale: () => 'ja',
}));

const openAiList = async () => {
    const user = userEvent.setup();
    render(<ConfigEditorModal isOpen backendUrl="" comfyDirectiveVisible />);
    await user.click(await screen.findByRole('button', { name: 'AI への指示' }));
    await screen.findByRole('button', { name: 'Claude' });
    return user;
};

describe('AIへの指示の一覧', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getComfyUIConfig).mockResolvedValue({
            directiveMode: 'natural_language', apiDirectiveMode: 'natural_language_third_person', imageBackend: 'api',
            apiServiceSettings: { novelai: { model: 'nai-diffusion-4-5-full' } },
        } as unknown as ComfyUIConfig);
    });

    it('AIプロバイダ指示はプロバイダごとの1行にし、中のファイルはプルダウンで選ぶ', async () => {
        const user = await openAiList();
        for (const name of ['Muse Code', 'API共通', 'DeepSeek', '自分の接続']) {
            expect(screen.getAllByRole('button', { name })).toHaveLength(1);
        }
        await user.click(screen.getByRole('button', { name: 'Claude' }));
        expect(await screen.findByDisplayValue('claude の本文')).toBeInTheDocument();
        expect(screen.queryByRole('combobox', { name: '指示ファイル' })).toBeNull();

        await user.click(screen.getByRole('button', { name: 'Muse Code' }));
        const select = await screen.findByRole('combobox', { name: '指示ファイル' });
        expect(within(select).getAllByRole('option')).toHaveLength(2);
        await user.selectOptions(select, 'muse-memory');
        expect(await screen.findByDisplayValue('muse-memory の本文')).toBeInTheDocument();
        expect(getProviderInstruction).toHaveBeenLastCalledWith('', 'muse-memory');
    });

    it('設定自動生成は対象ごとの1行にし、中のファイルはプルダウンで選ぶ', async () => {
        const user = await openAiList();
        await user.click(await screen.findByRole('button', { name: '舞台' }));
        const select = await screen.findByRole('combobox', { name: '指示ファイル' });
        expect(await screen.findByDisplayValue('入力項目の本文')).toBeInTheDocument();
        expect(select).toHaveValue('stage-search_template-ja');
        await user.selectOptions(select, 'stage-one_shot-ja');
        expect(await screen.findByDisplayValue('stage-one_shot-ja の本文')).toBeInTheDocument();
        expect(getConfigGenInstruction).toHaveBeenLastCalledWith('', 'stage-one_shot-ja');
        expect(select).toHaveValue('stage-one_shot-ja');
    });

    it('画像生成分析指示は使用中のモデルから始まり、モデルを選ぶとその6つだけになる', async () => {
        const user = await openAiList();
        expect(await screen.findByText('グローバル設定で使用中')).toBeInTheDocument();
        expect(screen.getAllByText('タグ判定指示')).toHaveLength(1);
        expect(screen.getAllByRole('button', { name: /^(自然文|Danbooru)・/ })).toHaveLength(6);
        await user.click(screen.getByRole('button', { name: '自然文・一人称・短縮版' }));
        await waitFor(() => expect(getComfyDirective).toHaveBeenLastCalledWith('', 'api_v4_5_natural_short'));
        await user.click(screen.getByRole('button', { name: 'NovelAI v5' }));
        await user.click(screen.getByRole('button', { name: 'Danbooru・三人称' }));
        await waitFor(() => expect(getComfyDirective).toHaveBeenLastCalledWith('', 'api_v5_danbooru_third'));
    });

    it('探すと、まとめた中のファイル名でも当たり、押すと当たったファイルを開く', async () => {
        const user = await openAiList();
        await user.type(screen.getByPlaceholderText('名前で探す'), 'メモリ');
        expect(screen.queryByRole('button', { name: 'Claude' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Muse Code' }));
        expect(await screen.findByDisplayValue('muse-memory の本文')).toBeInTheDocument();
    });
});

describe('AIへの指示の保存の失敗と、選び直し', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getComfyUIConfig).mockResolvedValue({
            directiveMode: 'natural_language', apiDirectiveMode: 'natural_language_third_person', imageBackend: 'api',
            apiServiceSettings: { novelai: { model: 'nai-diffusion-4-5-full' } },
        } as unknown as ComfyUIConfig);
    });
    const body = () => screen.getByLabelText('本文') as HTMLTextAreaElement;
    const openStage = async (user: ReturnType<typeof userEvent.setup>, option?: string) => {
        await user.click(await screen.findByRole('button', { name: '舞台' }));
        await screen.findByDisplayValue('入力項目の本文');
        if (option) await user.selectOptions(screen.getByRole('combobox', { name: '指示ファイル' }), option);
    };

    it.each([
        ['AIプロバイダ指示', saveProviderInstruction, 'claude の本文', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Claude' }))],
        ['画像生成分析指示', saveComfyDirective, 'api_v4_5_natural の本文', async (user: ReturnType<typeof userEvent.setup>) => user.click(await screen.findByRole('button', { name: '自然文・一人称' }))],
        ['設定自動生成の作成指示', saveConfigGenInstruction, 'stage-one_shot-ja の本文', (user: ReturnType<typeof userEvent.setup>) => openStage(user, 'stage-one_shot-ja')],
        ['設定自動生成のテンプレート', saveConfigGenTemplate, '入力項目の本文', (user: ReturnType<typeof userEvent.setup>) => openStage(user)],
    ])('%sを保存できなければ、「保存して移る」を選んでも移らず文章を残す', async (_label, save, text, open) => {
        vi.mocked(save).mockRejectedValue(new Error('disk full'));
        const user = await openAiList();
        await open(user);
        await screen.findByDisplayValue(text);
        await user.type(body(), '追記');
        await user.click(screen.getByRole('button', { name: 'DeepSeek' }));
        await user.click(await screen.findByRole('button', { name: '保存して移る' }));
        await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
        expect(await screen.findByText('保存に失敗しました')).toBeInTheDocument();
        expect(body().value).toBe(`${text}追記`);
        expect(getProviderInstruction).not.toHaveBeenCalledWith('', 'openai-compat-deepseek-ja');

        vi.mocked(save).mockResolvedValue(undefined as never);
        await user.click(screen.getByRole('button', { name: 'DeepSeek' }));
        await user.click(await screen.findByRole('button', { name: '保存して移る' }));
        expect(await screen.findByDisplayValue('openai-compat-deepseek-ja の本文')).toBeInTheDocument();
    });

    it('読み込みに失敗したら、選択も文章も元のままにする', async () => {
        const user = await openAiList();
        await user.click(screen.getByRole('button', { name: 'Claude' }));
        await screen.findByDisplayValue('claude の本文');
        vi.mocked(getProviderInstruction).mockRejectedValueOnce(new Error('unreachable'));
        await user.click(screen.getByRole('button', { name: 'DeepSeek' }));
        expect(await screen.findByText('指示ファイルの読み込みに失敗しました')).toBeInTheDocument();
        expect(body().value).toBe('claude の本文');
        await user.click(screen.getByRole('button', { name: '保存' }));
        await waitFor(() => expect(saveProviderInstruction).toHaveBeenCalledWith('', 'claude', 'claude の本文'));
    });

    it('設定自動生成のテンプレートを読めなければ、前の対象と文章の組を保つ', async () => {
        const user = await openAiList();
        await openStage(user, 'stage-one_shot-ja');
        await screen.findByDisplayValue('stage-one_shot-ja の本文');
        vi.mocked(getConfigGenTemplate).mockRejectedValueOnce(new Error('unreachable'));
        await user.selectOptions(screen.getByRole('combobox', { name: '指示ファイル' }), 'stage-setting_template-ja');
        expect(await screen.findByText('ファイルの読み込みに失敗しました')).toBeInTheDocument();
        expect(screen.getByRole('combobox', { name: '指示ファイル' })).toHaveValue('stage-one_shot-ja');
        await user.click(screen.getByRole('button', { name: '保存' }));
        await waitFor(() => expect(saveConfigGenInstruction).toHaveBeenCalledWith('', 'stage-one_shot-ja', 'stage-one_shot-ja の本文'));
        expect(saveConfigGenTemplate).not.toHaveBeenCalled();
    });

    it('先に選んだものが後から届いても、最後に選んだものを表示する', async () => {
        const user = await openAiList();
        let deliverFirst = (_text: string) => {};
        vi.mocked(getProviderInstruction).mockImplementationOnce(() => new Promise(resolve => { deliverFirst = resolve; }));
        await user.click(screen.getByRole('button', { name: 'Claude' }));
        await user.click(screen.getByRole('button', { name: 'DeepSeek' }));
        await screen.findByDisplayValue('openai-compat-deepseek-ja の本文');
        await act(async () => deliverFirst('claude の本文'));
        expect(body().value).toBe('openai-compat-deepseek-ja の本文');
        await user.click(screen.getByRole('button', { name: '保存' }));
        await waitFor(() => expect(saveProviderInstruction).toHaveBeenCalledWith('', 'openai-compat-deepseek-ja', 'openai-compat-deepseek-ja の本文'));
    });
});
