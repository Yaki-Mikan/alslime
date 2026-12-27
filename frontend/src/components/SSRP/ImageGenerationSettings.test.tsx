import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getComfyUIConfig, listApiServicePresets, listComfyUITemplates } from '../../api/comfyui';
import { listComfyDirectives } from '../../api/config-editor';
import { directiveModeForDirectiveId, getDefaultImageGenSettings, ImageGenerationSettings } from './ImageGenerationSettings';

vi.mock('../../api/comfyui', () => ({
    getComfyUIConfig: vi.fn(),
    listApiServicePresets: vi.fn(),
    listComfyUITemplates: vi.fn(),
}));
vi.mock('../../api/config-editor', () => ({ listComfyDirectives: vi.fn() }));

const FORMS = ['natural', 'natural_short', 'natural_third', 'natural_third_short', 'danbooru', 'danbooru_third'];

describe('ImageGenerationSettings', () => {
    beforeEach(() => {
        vi.mocked(listComfyUITemplates).mockResolvedValue([]);
        vi.mocked(listApiServicePresets).mockResolvedValue([]);
        vi.mocked(getComfyUIConfig).mockResolvedValue({ imageBackend: 'api', apiService: 'novelai' } as never);
        vi.mocked(listComfyDirectives).mockResolvedValue(
            ['v5', 'v4_5'].flatMap(gen => FORMS.map(form => ({ id: `api_${gen}_${form}`, label: `${gen} ${form}`, file: '', backend: 'api' }))) as never,
        );
    });

    it('世代の付いた ID も同じ形式の値になる', () => {
        for (const form of FORMS) {
            const mode = directiveModeForDirectiveId(form);
            for (const prefix of ['api_', 'api_v5_', 'api_v4_5_']) {
                expect(directiveModeForDirectiveId(prefix + form)).toBe(mode);
            }
        }
    });

    it('API サービスでは同じ形式を 2 回出さず、6 形式から選ぶ', async () => {
        const onChange = vi.fn();
        render(<ImageGenerationSettings settings={getDefaultImageGenSettings()} onChange={onChange} backendUrl="" uiCatalog={null} />);
        fireEvent.click(screen.getByRole('button'));
        await waitFor(() => expect(screen.getAllByRole('combobox')[1].querySelectorAll('option')).toHaveLength(7));
        const select = screen.getAllByRole('combobox')[1] as HTMLSelectElement;
        const values = Array.from(select.options).map(o => o.value);
        expect(new Set(values).size).toBe(7);
        fireEvent.change(select, { target: { value: 'natural_language_short' } });
        expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ apiDirectiveMode: 'natural_language_short', directiveMode: '' }));
    });
});
