import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getApiServiceCatalog,
    getComfyUIConfig,
    setApiServiceModel,
    type ComfyUIConfig,
    type NovelAICatalog,
} from '../../../api/comfyui';
import { IMAGE_MODEL_CHANGED_EVENT } from '../../../lib/imageModelEvents';
import { AppDialogHost } from '../../AppDialogHost';
import { COMMON_I18N_KEYS, COMMON_TEXT_FALLBACK_JA } from '../../../constants/i18n';
import { NOVELAI } from '../constants';
import { ApiServiceModelSelect } from './ApiServiceModelSelect';

vi.mock('../../../api/comfyui', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../api/comfyui')>()),
    getApiServiceCatalog: vi.fn(),
    getComfyUIConfig: vi.fn(),
    setApiServiceModel: vi.fn(),
}));

const V5 = 'nai-diffusion-5-full';
const V45 = 'nai-diffusion-4-5-full';

const catalog = {
    models: [
        { id: V5, label: 'V5 Full', supportsJapanese: true, supportsReference: true },
        { id: V45, label: 'V4.5 Full', supportsJapanese: true, supportsReference: true },
    ],
} as unknown as NovelAICatalog;

const configWithModel = (model: string) =>
    ({ apiServiceSettings: { novelai: { model } } }) as unknown as ComfyUIConfig;

const modelSelect = () => screen.getByLabelText(NOVELAI.LABELS.MODEL, { selector: 'select' }) as HTMLSelectElement;

describe('ApiServiceModelSelect の保存', () => {
    let onModelChange: ReturnType<typeof vi.fn<(modelId: string) => void>>;
    let onSavingChange: ReturnType<typeof vi.fn<(saving: boolean) => void>>;

    const renderSelect = async () => {
        render(
            <ApiServiceModelSelect
                backendUrl="http://backend"
                service="novelai"
                active
                onModelChange={onModelChange}
                onSavingChange={onSavingChange}
            />,
        );
        await waitFor(() => expect(modelSelect().value).toBe(V5));
    };

    beforeEach(() => {
        vi.clearAllMocks();
        onModelChange = vi.fn<(modelId: string) => void>();
        onSavingChange = vi.fn<(saving: boolean) => void>();
        vi.mocked(getApiServiceCatalog).mockResolvedValue(catalog);
        vi.mocked(getComfyUIConfig).mockResolvedValue(configWithModel(V5));
    });

    it('保存の応答が返るまで保存中を親へ知らせ、返ったら新しいモデルを知らせる', async () => {
        let finish!: (model: string) => void;
        vi.mocked(setApiServiceModel).mockImplementation(() => new Promise<string>((resolve) => { finish = resolve; }));
        await renderSelect();
        expect(onModelChange).toHaveBeenLastCalledWith(V5);

        fireEvent.change(modelSelect(), { target: { value: V45 } });
        await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(true));
        expect(modelSelect().disabled).toBe(true);
        expect(onModelChange).not.toHaveBeenCalledWith(V45);

        finish(V45);
        await waitFor(() => expect(onSavingChange).toHaveBeenLastCalledWith(false));
        expect(onModelChange).toHaveBeenLastCalledWith(V45);
        expect(modelSelect().value).toBe(V45);
        expect(modelSelect().disabled).toBe(false);
    });

    it('保存に失敗したら選択が元のモデルへ戻り、失敗を表示する', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        vi.mocked(setApiServiceModel).mockRejectedValue(new Error('save failed'));
        await renderSelect();

        fireEvent.change(modelSelect(), { target: { value: V45 } });
        await waitFor(() => expect(screen.getByText(NOVELAI.MESSAGES.MODEL_SAVE_FAILED)).toBeTruthy());
        expect(modelSelect().value).toBe(V5);
        expect(onModelChange).not.toHaveBeenCalledWith(V45);
        expect(onSavingChange).toHaveBeenLastCalledWith(false);
    });
});

describe('ApiServiceModelSelect の長さの上限の確認', () => {
    const LITE = 'nai-diffusion-5-full-medium';
    const CURATED = 'nai-diffusion-5-curated';
    const limited = {
        models: [
            { id: V5, label: 'V5 Full', generation: 'v5', promptTokenLimit: 1471, supportsJapanese: true, supportsReference: true },
            { id: LITE, label: 'V5 Full Lite', generation: 'v5', promptTokenLimit: 1471, supportsJapanese: true, supportsReference: true },
            { id: CURATED, label: 'V5 Curated', generation: 'v5', promptTokenLimit: 703, supportsJapanese: true, supportsReference: true },
            { id: V45, label: 'V4.5 Full', generation: 'v45', promptTokenLimit: 512, supportsJapanese: false, supportsReference: true },
        ],
    } as unknown as NovelAICatalog;
    const yes = COMMON_TEXT_FALLBACK_JA[COMMON_I18N_KEYS.yes];
    const no = COMMON_TEXT_FALLBACK_JA[COMMON_I18N_KEYS.no];

    const renderWith = async (model: string) => {
        vi.clearAllMocks();
        vi.mocked(getApiServiceCatalog).mockResolvedValue(limited);
        vi.mocked(getComfyUIConfig).mockResolvedValue(configWithModel(model));
        vi.mocked(setApiServiceModel).mockImplementation(async (_url, next) => next);
        render(<><ApiServiceModelSelect backendUrl="http://backend" service="novelai" active /><AppDialogHost /></>);
        await waitFor(() => expect(modelSelect().value).toBe(model));
    };

    it('同じ世代で上限が減るときは確認を出し、「いいえ」なら保存しない', async () => {
        await renderWith(V5);
        fireEvent.change(modelSelect(), { target: { value: CURATED } });
        expect(await screen.findByText(/約1471トークンから約703トークン/)).toBeTruthy();
        expect(screen.getByText(/前の分析結果もそのまま使う/)).toBeTruthy();
        fireEvent.click(screen.getByText(no));
        await waitFor(() => expect(screen.queryByText(/約703トークン/)).toBeNull());
        expect(setApiServiceModel).not.toHaveBeenCalled();
        expect(modelSelect().value).toBe(V5);
    });

    it('世代が変わるときは分析結果の注意を出さず、「はい」で保存して通知する', async () => {
        const changed = vi.fn();
        window.addEventListener(IMAGE_MODEL_CHANGED_EVENT, changed);
        await renderWith(CURATED);
        fireEvent.change(modelSelect(), { target: { value: V45 } });
        await screen.findByText(/約703トークンから約512トークン/);
        expect(screen.queryByText(/前の分析結果もそのまま使う/)).toBeNull();
        fireEvent.click(screen.getByText(yes));
        await waitFor(() => expect(modelSelect().value).toBe(V45));
        expect(changed).toHaveBeenCalledTimes(1);
        window.removeEventListener(IMAGE_MODEL_CHANGED_EVENT, changed);
    });

    it.each([[V5, LITE], [V45, V5], [CURATED, V5]])('上限が減らない切り替え（%s → %s）は確認せず保存する', async (from, to) => {
        await renderWith(from);
        fireEvent.change(modelSelect(), { target: { value: to } });
        await waitFor(() => expect(modelSelect().value).toBe(to));
        expect(setApiServiceModel).toHaveBeenCalledTimes(1);
    });
});
