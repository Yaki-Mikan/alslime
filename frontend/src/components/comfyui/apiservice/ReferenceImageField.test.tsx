import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ReferenceImage } from '../../../api/comfyui';
import { REFERENCE_IMAGE } from '../constants';
import { ReferenceImageField } from './ReferenceImageField';

vi.mock('../../../api/comfyui', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../api/comfyui')>()),
    resolveAuthedUrl: vi.fn(async () => 'blob:thumb'),
}));

const ref = (patch: Partial<ReferenceImage> & { id: string }): ReferenceImage => ({
    file: `api_reference/user/${patch.id}.png`,
    kind: 'character',
    strength: 0.6,
    fidelity: 0.5,
    anyOutfit: false,
    ...patch,
});

const renderField = (images: ReferenceImage[], extra: { costumeNote?: string } = {}) => {
    const onUpdate = vi.fn();
    render(
        <ReferenceImageField
            images={images}
            imageUrl={(r) => `/thumb/${r.id}`}
            onAdd={vi.fn(async () => {})}
            onRemove={vi.fn(async () => {})}
            onUpdate={onUpdate}
            {...extra}
        />,
    );
    return onUpdate;
};

describe('ReferenceImageField', () => {
    it('種別に衣装を選べ、強さは 5 まで動かせる', () => {
        renderField([ref({ id: 'a' })]);
        const options = Array.from(screen.getByRole('combobox').querySelectorAll('option')).map((o) => o.textContent);
        expect(options).toContain(REFERENCE_IMAGE.LABELS.KIND_COSTUME);
        expect(options).toHaveLength(4);
        const [strength] = screen.getAllByRole('slider') as HTMLInputElement[];
        expect(strength.max).toBe('5');
    });

    it('キャラクターでは忠実度と同じ衣装を優先が有効で、チェックを外すと衣装に寄せない値になる', async () => {
        const onUpdate = renderField([ref({ id: 'a' })]);
        const fidelity = screen.getAllByRole('slider')[1] as HTMLInputElement;
        const sameOutfit = screen.getByRole('checkbox', { name: REFERENCE_IMAGE.LABELS.SAME_OUTFIT }) as HTMLInputElement;
        expect(fidelity.disabled).toBe(false);
        expect(sameOutfit.disabled).toBe(false);
        expect(sameOutfit.checked).toBe(true);
        await userEvent.click(sameOutfit);
        expect(onUpdate).toHaveBeenCalledWith('a', { anyOutfit: true });
    });

    it('衣装では忠実度と同じ衣装を優先を無効にし、画風では同じ衣装を優先だけ無効にする', () => {
        renderField([ref({ id: 'c', kind: 'costume' }), ref({ id: 's', kind: 'style', anyOutfit: true })]);
        const sliders = screen.getAllByRole('slider') as HTMLInputElement[];
        const checks = screen.getAllByRole('checkbox') as HTMLInputElement[];
        expect(sliders[1].disabled).toBe(true);
        expect(checks[0].disabled).toBe(true);
        expect(sliders[3].disabled).toBe(false);
        expect(checks[1].disabled).toBe(true);
        expect(checks[1].checked).toBe(false);
    });

    it('衣装の注記は衣装の参照画像があるときだけ出す', () => {
        const note = REFERENCE_IMAGE.MESSAGES.COSTUME_V5_ONLY;
        const { unmount } = render(
            <ReferenceImageField images={[ref({ id: 'a' })]} imageUrl={() => ''} onAdd={vi.fn()} onRemove={vi.fn()} onUpdate={vi.fn()} costumeNote={note} />,
        );
        expect(screen.queryByText(note)).toBeNull();
        unmount();
        renderField([ref({ id: 'a' }), ref({ id: 'c', kind: 'costume' })], { costumeNote: note });
        expect(screen.getByText(note)).toBeTruthy();
    });
});
