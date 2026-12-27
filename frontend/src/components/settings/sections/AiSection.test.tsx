import { createRef } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AiSection } from './AiSection';
import type { SectionHandle } from './sectionTypes';

const getGlobalSettings = vi.fn();
const updateGlobalSettings = vi.fn();

vi.mock('../../../lib/axios', () => ({ default: { get: vi.fn(async () => ({ data: {} })), post: vi.fn(async () => ({ data: {} })) } }));
vi.mock('../../../api/datetime-presets', () => ({ listSSRPAllPresets: async () => [] }));
vi.mock('../../../api/global-settings', () => ({
    getGlobalSettings: (...args: unknown[]) => getGlobalSettings(...args),
    updateGlobalSettings: (...args: unknown[]) => updateGlobalSettings(...args),
}));

beforeEach(() => {
    getGlobalSettings.mockReset();
    updateGlobalSettings.mockReset().mockResolvedValue({});
});

it('Antigravityへの設定の渡し方は既定がread_fileで、選んだ方式だけを保存する', async () => {
    getGlobalSettings.mockResolvedValue({});
    const ref = createRef<SectionHandle>();
    render(<AiSection ref={ref} uiCatalog={null} onDirtyChange={() => {}} />);
    const select = await screen.findByDisplayValue('read_file（現在の方式）');
    fireEvent.change(select, { target: { value: 'view_file' } });
    await act(async () => { await ref.current?.save(); });
    expect(updateGlobalSettings).toHaveBeenCalledWith(expect.anything(), { antigravityReadMethod: 'view_file' });
});
