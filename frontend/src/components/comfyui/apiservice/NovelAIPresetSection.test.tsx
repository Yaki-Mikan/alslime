import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AxiosError } from 'axios';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    copyApiServicePreset,
    getApiServiceCatalog,
    renameApiServicePreset,
    saveApiServicePreset,
    type NovelAICatalog,
    type NovelAIModelInfo,
    type NovelAIPreset,
} from '../../../api/comfyui';
import { showConfirm, showPrompt } from '../../AppDialogHost';
import { COMMON, NOVELAI } from '../constants';
import { NovelAIPresetSection } from './NovelAIPresetSection';

vi.mock('../../../api/comfyui', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../api/comfyui')>()),
    copyApiServicePreset: vi.fn(),
    getApiServiceCatalog: vi.fn(),
    renameApiServicePreset: vi.fn(),
    saveApiServicePreset: vi.fn(),
}));
vi.mock('../../AppDialogHost', () => ({ showConfirm: vi.fn(), showPrompt: vi.fn() }));

const V5 = 'nai-diffusion-5-full';
const V45 = 'nai-diffusion-4-5-full';
const V5_LITE = 'nai-diffusion-5-full-medium';
const V5_LIGHT_TEXT = 'very aesthetic, amazing quality, no text';

const modelInfo = (patch: Partial<NovelAIModelInfo> & { id: string }): NovelAIModelInfo => ({
    label: patch.id,
    generation: 'v5',
    maxPersons: 22,
    promptTokenLimit: 1471,
    textRenderLimit: 750,
    supportsSoundEffects: true,
    supportsReference: false,
    referenceStrengthMax: 5,
    supportsReferenceCostume: true,
    supportsReferenceFidelity: false,
    supportsTransparent: true,
    supportsJapanese: true,
    supportsFurryMode: true,
    varietyBoostSigma: 0,
    ucPresets: [0, 1, 2, 3, -1],
    ucPresetTexts: {},
    qualityTags: ['standard', 'light', 'none'],
    qualityTagsDefaults: { standard: 'very aesthetic, masterpiece, no text', light: V5_LIGHT_TEXT },
    ...patch,
});

const catalog: NovelAICatalog = {
    models: [
        modelInfo({ id: V5 }),
        modelInfo({
            id: V45,
            generation: 'v45',
            supportsSoundEffects: false,
            supportsReference: true,
            referenceStrengthMax: 1,
            supportsReferenceCostume: false,
            supportsReferenceFidelity: true,
            supportsTransparent: false,
            supportsJapanese: false,
            varietyBoostSigma: 58,
            qualityTags: ['standard', 'none'],
            qualityTagsDefaults: { standard: 'location, very aesthetic, masterpiece, no text' },
        }),
        modelInfo({ id: V5_LITE, fixedSteps: 14, fixedSampler: 'k_euler_ancestral', ucPresets: [0] }),
    ],
    samplers: [{ id: 'k_euler_ancestral', label: 'Euler Ancestral' }, { id: 'ddim', label: 'DDIM' }],
    schedules: [{ id: 'karras', label: 'Karras' }],
    sizePresets: [{ id: 'normal_portrait', label: 'Normal Portrait', width: 832, height: 1216 }],
    schedulesBySampler: { k_euler_ancestral: ['karras'], ddim: [] },
    freeTier: { enabled: true, maxPixels: 1048576, maxSteps: 28, maxSamples: 1 },
};

const basePreset = (): NovelAIPreset => ({
    name: 'default',
    sizePreset: 'normal_portrait',
    width: 832,
    height: 1216,
    steps: 28,
    scale: 5,
    cfgRescale: 0,
    sampler: 'k_euler_ancestral',
    noiseSchedule: 'karras',
    seedMode: 'random',
    fixedSeed: 0,
    fixedPositive: '',
    fixedNegative: '',
    promptTemplate: { base: '', character: '', negative: '' },
    furryMode: false,
    modelValues: {
        [V5]: { qualityTags: 'light', ucPreset: 2, transparentBackground: true, imageFormat: 'png', varietyBoost: false },
        [V45]: { qualityTags: 'standard', ucPreset: 1, transparentBackground: false, imageFormat: 'webp', varietyBoost: true },
    },
});

// 一覧の参照が変わると編集中の内容が読み直されるため、テストの間は同じ配列を渡し続ける。
let presets: NovelAIPreset[];

const renderSection = async (modelId: string) => {
    const props = { backendUrl: 'http://backend', service: 'novelai' as const, active: true, onPresetsChanged: vi.fn() };
    const view = render(<NovelAIPresetSection {...props} presets={presets} modelId={modelId} />);
    await screen.findByRole('button', { name: NOVELAI.SECTIONS.PROMPT });
    expect(screen.queryByRole('button', { name: NOVELAI.SECTIONS.MODEL })).toBeNull();
    expect(screen.queryByTestId('novelai-current-model')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: NOVELAI.SECTIONS.PROMPT }));
    await userEvent.click(screen.getByRole('button', { name: NOVELAI.SECTIONS.OUTPUT }));
    const switchModel = (next: string) => view.rerender(<NovelAIPresetSection {...props} presets={presets} modelId={next} />);
    return { ...view, switchModel };
};

const qualitySelect = () => screen.getByLabelText(NOVELAI.LABELS.QUALITY_TAGS, { selector: 'select' }) as HTMLSelectElement;
const ucSelect = () => screen.getByLabelText(NOVELAI.LABELS.UC_PRESET, { selector: 'select' }) as HTMLSelectElement;
const formatSelect = () => screen.getByLabelText(NOVELAI.LABELS.IMAGE_FORMAT, { selector: 'select' }) as HTMLSelectElement;
const qualityTextBox = () => screen.queryByLabelText(NOVELAI.LABELS.QUALITY_TAGS_TEXT, { selector: 'textarea' }) as HTMLTextAreaElement | null;

describe('NovelAIPresetSection のモデルごとの値', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        presets = [basePreset()];
        vi.mocked(getApiServiceCatalog).mockResolvedValue(structuredClone(catalog));
        vi.mocked(saveApiServicePreset).mockImplementation(async (_url, preset) => structuredClone(preset));
    });

    it('モデルを切り替えると、そのモデル用の値の表示へ切り替わる', async () => {
        const { switchModel } = await renderSection(V5);
        expect(qualitySelect().value).toBe('light');
        expect(ucSelect().value).toBe('2');
        expect(formatSelect().value).toBe('png');
        expect(formatSelect().disabled).toBe(true);
        expect(screen.queryByText(NOVELAI.LABELS.TRANSPARENT)).not.toBeNull();

        switchModel(V45);
        expect(qualitySelect().value).toBe('standard');
        expect(ucSelect().value).toBe('1');
        expect(formatSelect().value).toBe('webp');
        // 透過背景は V5 のときだけ表示する。4.5 では「軽い」を選べない表示にする。
        expect(screen.queryByText(NOVELAI.LABELS.TRANSPARENT)).toBeNull();
        const light = Array.from(qualitySelect().options).find(o => o.value === 'light');
        expect(light?.disabled).toBe(true);
        expect(screen.getByText(NOVELAI.HELP.NOT_IN_MODEL)).toBeTruthy();

        switchModel(V5);
        expect(qualitySelect().value).toBe('light');
        expect(formatSelect().value).toBe('png');
    });

    it('未保存の編集はモデルを切り替えても残り、保存では編集したモデルの値だけを送る', async () => {
        const { switchModel } = await renderSection(V5);
        fireEvent.change(ucSelect(), { target: { value: '0' } });

        switchModel(V45);
        expect(ucSelect().value).toBe('1');
        switchModel(V5);
        expect(ucSelect().value).toBe('0');

        await userEvent.click(screen.getByRole('button', { name: COMMON.BUTTONS.SAVE }));
        await waitFor(() => expect(saveApiServicePreset).toHaveBeenCalledTimes(1));
        const sent = vi.mocked(saveApiServicePreset).mock.calls[0][1];
        expect(Object.keys(sent.modelValues ?? {})).toEqual([V5]);
        expect(sent.modelValues?.[V5].ucPreset).toBe(0);
    });

    it('別々のモデルで編集した値は、それぞれのモデル用として送る', async () => {
        const { switchModel } = await renderSection(V5);
        fireEvent.change(ucSelect(), { target: { value: '0' } });
        switchModel(V45);
        fireEvent.change(ucSelect(), { target: { value: '3' } });

        await userEvent.click(screen.getByRole('button', { name: COMMON.BUTTONS.SAVE }));
        await waitFor(() => expect(saveApiServicePreset).toHaveBeenCalledTimes(1));
        const sent = vi.mocked(saveApiServicePreset).mock.calls[0][1];
        expect(Object.keys(sent.modelValues ?? {}).sort()).toEqual([V45, V5].sort());
        expect(sent.modelValues?.[V5].ucPreset).toBe(0);
        expect(sent.modelValues?.[V45].ucPreset).toBe(3);
    });

    it('送る品質タグの文は推奨の文から始まり、編集と「推奨の文へ戻す」ができる', async () => {
        await renderSection(V5);
        expect(qualityTextBox()?.value).toBe(V5_LIGHT_TEXT);
        expect(screen.getByText(NOVELAI.HELP.MODEL_VALUES_NOTE)).toBeTruthy();

        fireEvent.change(qualityTextBox()!, { target: { value: 'very aesthetic, amazing quality' } });
        expect(qualityTextBox()?.value).toBe('very aesthetic, amazing quality');

        // 種類を切り替えて戻しても、編集した文は残る。
        fireEvent.change(qualitySelect(), { target: { value: 'standard' } });
        expect(qualityTextBox()?.value).toBe('very aesthetic, masterpiece, no text');
        fireEvent.change(qualitySelect(), { target: { value: 'light' } });
        expect(qualityTextBox()?.value).toBe('very aesthetic, amazing quality');

        await userEvent.click(screen.getByRole('button', { name: NOVELAI.BUTTONS.RESET_QUALITY_TAGS_TEXT }));
        expect(qualityTextBox()?.value).toBe(V5_LIGHT_TEXT);

        // 「指定なし」ではテキストボックスを出さない。
        fireEvent.change(qualitySelect(), { target: { value: 'none' } });
        expect(qualityTextBox()).toBeNull();
    });

    it('ステップ数とサンプラーが決まっているモデルでは、その値を表示して触れなくし、無料枠もその値で判定する', async () => {
        presets = [{ ...basePreset(), steps: 40, sampler: 'ddim', noiseSchedule: '' }];
        const { switchModel } = await renderSection(V5_LITE);
        await userEvent.click(screen.getByRole('button', { name: NOVELAI.SECTIONS.ADVANCED }));
        const steps = () => screen.getByLabelText(NOVELAI.LABELS.STEPS) as HTMLInputElement;
        const sampler = () => screen.getByLabelText(NOVELAI.LABELS.SAMPLER, { selector: 'select' }) as HTMLSelectElement;
        const noise = () => screen.getByLabelText(NOVELAI.LABELS.NOISE_SCHEDULE, { selector: 'select' }) as HTMLSelectElement;
        const warningPrefix = NOVELAI.HELP.FREE_TIER_WARNING.split('{{')[0];
        const warning = () => screen.queryByText((text) => text.startsWith(warningPrefix));

        expect(steps().value).toBe('14');
        expect(steps().disabled).toBe(true);
        expect(sampler().value).toBe('k_euler_ancestral');
        expect(sampler().disabled).toBe(true);
        expect(noise().value).toBe('karras');
        expect(noise().disabled).toBe(false);
        expect(screen.getByText(NOVELAI.HELP.FIXED_BY_MODEL)).toBeTruthy();
        expect(warning()).toBeNull();

        // ほかのモデルでは、保存した値で表示する。
        switchModel(V5);
        expect(steps().value).toBe('40');
        expect(steps().disabled).toBe(false);
        expect(sampler().value).toBe('ddim');
        expect(sampler().disabled).toBe(false);
        expect(noise().disabled).toBe(true);
        expect(screen.queryByText(NOVELAI.HELP.FIXED_BY_MODEL)).toBeNull();
        expect(warning()).not.toBeNull();
    });
});

describe('NovelAIPresetSection の選択と編集欄', () => {
    // サーバーの一覧。読み直しに失敗したときは、親が今の一覧をそのまま持ち続ける
    let stored: NovelAIPreset[];
    let reloadFails: boolean;

    const Harness = () => {
        const [list, setList] = useState(stored);
        const reload = async () => {
            if (!reloadFails) setList(structuredClone(stored));
        };
        return <NovelAIPresetSection backendUrl="http://backend" service="novelai" active presets={list} modelId={V5} onPresetsChanged={reload} />;
    };
    const openHarness = async () => {
        render(<Harness />);
        await screen.findByRole('button', { name: NOVELAI.SECTIONS.ADVANCED });
        await userEvent.click(screen.getByRole('button', { name: NOVELAI.SECTIONS.ADVANCED }));
    };
    const presetSelect = () => screen.getAllByRole('combobox')[0] as HTMLSelectElement;
    const steps = () => screen.getByLabelText(NOVELAI.LABELS.STEPS) as HTMLInputElement;
    const editSteps = (value: number) => fireEvent.change(steps(), { target: { value: String(value) } });
    const save = async () => {
        await userEvent.click(screen.getByRole('button', { name: COMMON.BUTTONS.SAVE }));
        await waitFor(() => expect(saveApiServicePreset).toHaveBeenCalled());
        return vi.mocked(saveApiServicePreset).mock.calls.at(-1)![1];
    };
    const rename = async (name: string) => {
        await userEvent.click(screen.getByTitle(NOVELAI.BUTTONS.RENAME));
        const input = document.activeElement as HTMLInputElement;
        await userEvent.clear(input);
        await userEvent.type(input, `${name}{Enter}`);
    };

    beforeEach(() => {
        vi.clearAllMocks();
        reloadFails = false;
        stored = [{ ...basePreset(), name: 'a', steps: 21 }, { ...basePreset(), name: 'b', steps: 22 }];
        vi.mocked(getApiServiceCatalog).mockResolvedValue(structuredClone(catalog));
        vi.mocked(saveApiServicePreset).mockImplementation(async (_url, preset) => structuredClone(preset));
        vi.mocked(copyApiServicePreset).mockImplementation(async (_url, source, name) => {
            const copy = { ...structuredClone(stored.find(p => p.name === source)!), name };
            stored = [...stored, copy];
            return copy;
        });
        vi.mocked(renameApiServicePreset).mockImplementation(async (_url, current, preset) => {
            stored = stored.map(p => (p.name === current ? structuredClone(preset) : p));
            return structuredClone(preset);
        });
        vi.mocked(showPrompt).mockResolvedValue('new');
        vi.mocked(showConfirm).mockResolvedValue(true);
    });

    it.each([
        ['複製', NOVELAI.BUTTONS.COPY],
        ['新規作成', NOVELAI.BUTTONS.NEW],
    ])('%sの直後に編集して保存すると、新しい名前のプリセットだけを書き換える', async (_label, button) => {
        await openHarness();
        await userEvent.click(screen.getByTitle(button));
        await waitFor(() => expect(presetSelect().value).toBe('new'));
        editSteps(25);
        expect(await save()).toMatchObject({ name: 'new', steps: 25 });
        expect(showConfirm).not.toHaveBeenCalled();
    });

    it('名前の変更は1回の通信で行い、編集中の内容を引き継いで、そのまま新しい名前へ保存できる', async () => {
        await openHarness();
        editSteps(24);
        await rename('A');
        await waitFor(() => expect(presetSelect().value).toBe('A'));
        expect(renameApiServicePreset).toHaveBeenCalledTimes(1);
        expect(vi.mocked(renameApiServicePreset).mock.calls[0].slice(1, 3)).toMatchObject(['a', { name: 'A', steps: 24 }]);
        expect(saveApiServicePreset).not.toHaveBeenCalled();
        expect(showConfirm).not.toHaveBeenCalled();
        editSteps(26);
        expect(await save()).toMatchObject({ name: 'A', steps: 26 });
    });

    it('同じ名前があって断られたら、そのことを知らせて選択も中身も変えない', async () => {
        const taken = new AxiosError('conflict', undefined, undefined, undefined, { status: 409 } as never);
        vi.mocked(copyApiServicePreset).mockRejectedValue(taken);
        await openHarness();
        await userEvent.click(screen.getByTitle(NOVELAI.BUTTONS.COPY));
        expect(await screen.findByText(NOVELAI.MESSAGES.NAME_TAKEN)).toBeTruthy();
        expect(presetSelect().value).toBe('a');
        expect(steps().value).toBe('21');
    });

    it('一覧の読み直しに失敗しても、選択の名前と中身の組は崩れない', async () => {
        reloadFails = true;
        await openHarness();
        await userEvent.click(screen.getByTitle(NOVELAI.BUTTONS.COPY));
        await waitFor(() => expect(copyApiServicePreset).toHaveBeenCalled());
        await waitFor(() => expect(presetSelect().disabled).toBe(false));
        expect(presetSelect().value).toBe('a');
        editSteps(27);
        expect(await save()).toMatchObject({ name: 'a', steps: 27 });
    });

    it('保存していない編集があるときは、選び直し・複製・新規作成の前に確かめ、断れば編集を残す', async () => {
        vi.mocked(showConfirm).mockResolvedValue(false);
        await openHarness();
        editSteps(25);
        fireEvent.change(presetSelect(), { target: { value: 'b' } });
        await userEvent.click(screen.getByTitle(NOVELAI.BUTTONS.COPY));
        await userEvent.click(screen.getByTitle(NOVELAI.BUTTONS.NEW));
        expect(showConfirm).toHaveBeenCalledTimes(3);
        expect(copyApiServicePreset).not.toHaveBeenCalled();
        expect(presetSelect().value).toBe('a');
        expect(steps().value).toBe('25');

        vi.mocked(showConfirm).mockResolvedValue(true);
        fireEvent.change(presetSelect(), { target: { value: 'b' } });
        await waitFor(() => expect(presetSelect().value).toBe('b'));
        expect(steps().value).toBe('22');
        vi.mocked(showConfirm).mockClear();
        fireEvent.change(presetSelect(), { target: { value: 'a' } });
        await waitFor(() => expect(presetSelect().value).toBe('a'));
        expect(showConfirm).not.toHaveBeenCalled();
    });
});
