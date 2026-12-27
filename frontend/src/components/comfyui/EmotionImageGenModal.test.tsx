import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getEmotionPrompts, saveEmotionPrompts, type EmotionPrompts } from '../../api/characters';
import { generateImage, getComfyUIConfig, listApiServicePresets } from '../../api/comfyui';
import { getEmotionCatalog } from '../../api/emotion-catalog';
import { getCharacterTags } from '../../api/files';
import { EmotionImageGenModal } from './EmotionImageGenModal';

vi.mock('../../api/comfyui', async importOriginal => ({
    ...(await importOriginal<typeof import('../../api/comfyui')>()),
    generateImage: vi.fn(),
    getComfyUIConfig: vi.fn(),
    listComfyUITemplates: vi.fn().mockResolvedValue([]),
    listApiServicePresets: vi.fn(),
}));
vi.mock('../../api/files', async importOriginal => ({
    ...(await importOriginal<typeof import('../../api/files')>()),
    getCharacterTags: vi.fn(),
}));
vi.mock('../../api/emotion-catalog', async importOriginal => ({
    ...(await importOriginal<typeof import('../../api/emotion-catalog')>()),
    getEmotionCatalog: vi.fn(),
}));
vi.mock('../../api/characters', async importOriginal => ({
    ...(await importOriginal<typeof import('../../api/characters')>()),
    getEmotionPrompts: vi.fn(),
    saveEmotionPrompts: vi.fn(),
}));
vi.mock('./useCharacterImageGenEditor', () => ({ useCharacterImageGenEditor: () => ({ isDirty: false }) }));
vi.mock('./integrated/IntegratedDanbooruSearch', () => ({ IntegratedDanbooruSearch: () => null }));
vi.mock('./integrated/IntegratedCharacterSection', () => ({ IntegratedCharacterSection: () => null }));
vi.mock('../common/EmotionDropdown', () => ({
    EmotionDropdown: ({ onChange }: { onChange: (name: string) => void }) => <button onClick={() => onChange('joy')}>表情を変える</button>,
}));
vi.mock('./GeneratedImageGrid', () => ({
    GeneratedImageGrid: ({ results }: { results: unknown[] }) => <output data-testid="results">{results.length}</output>,
}));

const savedPrompts = (): EmotionPrompts => ({
    version: 1,
    emotions: { default: [{ title: '通常', prompt: 'smile' }] },
    workflow: '',
    apiPreset: 'b',
});

const modal = (patch: { isOpen?: boolean; dirName?: string } = {}) => (
    <EmotionImageGenModal
        isOpen={patch.isOpen ?? true}
        onClose={vi.fn()}
        backendUrl="http://backend"
        initialCharacterDirName={patch.dirName ?? 'alice'}
        initialEmotion="default"
    />
);
const presetSelect = () => screen.getAllByRole('combobox').at(-1) as HTMLSelectElement;
const runButton = () => screen.getByRole('button', { name: /生成(する|開始|を実行)|実行|生成中/ }) as HTMLButtonElement;
const resultCount = () => screen.getByTestId('results').textContent;

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getComfyUIConfig).mockResolvedValue({ imageBackend: 'api', apiPresetDefault: 'a' } as never);
    vi.mocked(listApiServicePresets).mockResolvedValue([{ name: 'a' }, { name: 'b' }] as never);
    vi.mocked(getCharacterTags).mockResolvedValue({ characters: [] } as never);
    vi.mocked(getEmotionCatalog).mockResolvedValue({ emotions: [] } as never);
    vi.mocked(getEmotionPrompts).mockResolvedValue(savedPrompts());
    vi.mocked(saveEmotionPrompts).mockImplementation(async (_url, prompts) => prompts);
});

describe('表情プロンプトを読めなかったとき', () => {
    it('生成プリセットを選んでも保存せず、読み直した後は元のプロンプトごと保存する', async () => {
        vi.mocked(getEmotionPrompts).mockRejectedValueOnce(new Error('unreachable'));
        render(modal());
        const reload = await screen.findByRole('button', { name: '読み直す' });
        await waitFor(() => expect(presetSelect().value).toBe('a'));
        fireEvent.change(presetSelect(), { target: { value: 'b' } });
        expect(presetSelect().value).toBe('b');
        expect(saveEmotionPrompts).not.toHaveBeenCalled();

        fireEvent.click(reload);
        expect(await screen.findByDisplayValue('smile')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        fireEvent.change(presetSelect(), { target: { value: 'a' } });
        await waitFor(() => expect(saveEmotionPrompts).toHaveBeenCalledTimes(1));
        expect(vi.mocked(saveEmotionPrompts).mock.calls[0][1]).toEqual({ ...savedPrompts(), apiPreset: 'a' });
    });

    it('表情の一覧を読めなくても、表情プロンプトは読める', async () => {
        vi.mocked(getEmotionCatalog).mockRejectedValue(new Error('unreachable'));
        render(modal());
        expect(await screen.findByDisplayValue('smile')).toBeTruthy();
        await waitFor(() => expect(presetSelect().value).toBe('b'));
        expect(screen.queryByRole('alert')).toBeNull();
    });
});

describe('生成の途中で対象が変わったとき', () => {
    const image = { success: true, imageBase64: 'AAAA', mimeType: 'image/png' } as never;
    let finish: (() => void)[];
    let fail: (() => void)[];

    beforeEach(() => {
        finish = [];
        fail = [];
        vi.mocked(generateImage).mockImplementation(() => new Promise((resolve, reject) => {
            finish.push(() => resolve(image));
            fail.push(() => reject(new Error('failed')));
        }));
    });
    const start = async () => {
        const view = render(modal());
        await screen.findByDisplayValue('smile');
        await waitFor(() => expect(runButton().disabled).toBe(false));
        fireEvent.click(runButton());
        expect(generateImage).toHaveBeenCalledTimes(1);
        return view;
    };

    it('変えなければ、選んだ枚数まで続けて生成する', async () => {
        await start();
        for (let i = 0; i < 4; i++) await act(async () => finish[i]());
        expect(generateImage).toHaveBeenCalledTimes(4);
        expect(resultCount()).toBe('4');
    });

    it.each([
        ['画像', () => finish],
        ['失敗', () => fail],
    ])('表情を変えたら残りを生成せず、遅れて届いた%sも入れない', async (_label, settle) => {
        await start();
        fireEvent.click(screen.getByText('表情を変える'));
        expect(runButton().disabled).toBe(true);
        await act(async () => settle()[0]());
        expect(resultCount()).toBe('0');
        expect(generateImage).toHaveBeenCalledTimes(1);
        expect(runButton().disabled).toBe(false);
    });

    it('閉じて別のキャラクターで開き直しても、前の生成の画像は入らない', async () => {
        const view = await start();
        view.rerender(modal({ isOpen: false }));
        view.rerender(modal({ dirName: 'bob' }));
        await screen.findByDisplayValue('smile');
        expect(runButton().disabled).toBe(true);
        await act(async () => finish[0]());
        expect(resultCount()).toBe('0');
        expect(generateImage).toHaveBeenCalledTimes(1);
    });
});
