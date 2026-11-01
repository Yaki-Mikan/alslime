import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SignInSection } from './SignInSection';

const getGlobalSettings = vi.fn();
const updateGlobalSettings = vi.fn();

vi.mock('../../../api/global-settings', () => ({
    getGlobalSettings: (...args: unknown[]) => getGlobalSettings(...args),
    updateGlobalSettings: (...args: unknown[]) => updateGlobalSettings(...args),
}));
vi.mock('../../../api/system', () => ({
    fetchCLIStatus: () => Promise.resolve({ status: 'ok', clis: [{ id: 'muse', label: 'Muse Code', status: 'ok', messageKey: '', command: 'muse', authStatus: 'ok' }] }),
    signOutMuse: () => Promise.resolve(),
}));
vi.mock('../../MuseLoginModal', () => ({ MuseLoginModal: () => null }));

// 行の中の切り替え（チェックボックス）は Contributor Mode、応答の受け取り方の順に並ぶ
const contributorToggle = () => screen.getAllByRole('checkbox')[0] as HTMLInputElement;
const responseModeToggle = () => screen.getAllByRole('checkbox')[1] as HTMLInputElement;

describe('サインイン区画の Muse Code の Contributor Mode', () => {
    beforeEach(() => {
        getGlobalSettings.mockReset();
        updateGlobalSettings.mockReset();
    });

    it('設定に無ければ OFF で出す', async () => {
        getGlobalSettings.mockResolvedValue({});
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(contributorToggle().disabled).toBe(false));
        expect(contributorToggle().checked).toBe(false);
        expect(screen.getByText('Muse Code の Contributor Mode')).toBeTruthy();
    });

    it('押した時点で museContributorMode を保存する', async () => {
        const user = userEvent.setup();
        getGlobalSettings.mockResolvedValue({ museContributorMode: false });
        updateGlobalSettings.mockResolvedValue({ museContributorMode: true });
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(contributorToggle().disabled).toBe(false));
        await user.click(contributorToggle());
        await waitFor(() => expect(updateGlobalSettings).toHaveBeenCalledWith(expect.anything(), { museContributorMode: true }));
        expect(contributorToggle().checked).toBe(true);
    });

    it('保存に失敗したら元の状態へ戻す', async () => {
        const user = userEvent.setup();
        getGlobalSettings.mockResolvedValue({ museContributorMode: true });
        updateGlobalSettings.mockRejectedValue(new Error('boom'));
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(contributorToggle().checked).toBe(true));
        await user.click(contributorToggle());
        await waitFor(() => expect(contributorToggle().disabled).toBe(false));
        expect(contributorToggle().checked).toBe(true);
    });
});

describe('サインイン区画の Muse Code の応答の受け取り方', () => {
    beforeEach(() => {
        getGlobalSettings.mockReset();
        updateGlobalSettings.mockReset();
    });

    it('設定に無ければ OFF、file なら ON で出す', async () => {
        getGlobalSettings.mockResolvedValue({});
        const { unmount } = render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(responseModeToggle().disabled).toBe(false));
        expect(responseModeToggle().checked).toBe(false);
        expect(screen.getByText('Muse Code の応答をファイルで受け取る')).toBeTruthy();
        unmount();

        getGlobalSettings.mockResolvedValue({ museResponseMode: 'file' });
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(responseModeToggle().checked).toBe(true));
    });

    it('押した時点で ON は file、OFF は stdout を保存する', async () => {
        const user = userEvent.setup();
        getGlobalSettings.mockResolvedValue({ museResponseMode: 'stdout' });
        updateGlobalSettings.mockResolvedValue({});
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(responseModeToggle().disabled).toBe(false));
        await user.click(responseModeToggle());
        await waitFor(() => expect(updateGlobalSettings).toHaveBeenCalledWith(expect.anything(), { museResponseMode: 'file' }));
        expect(responseModeToggle().checked).toBe(true);
        await waitFor(() => expect(responseModeToggle().disabled).toBe(false));
        await user.click(responseModeToggle());
        await waitFor(() => expect(updateGlobalSettings).toHaveBeenLastCalledWith(expect.anything(), { museResponseMode: 'stdout' }));
        expect(responseModeToggle().checked).toBe(false);
    });

    it('保存に失敗したら元の状態へ戻す', async () => {
        const user = userEvent.setup();
        getGlobalSettings.mockResolvedValue({ museResponseMode: 'file' });
        updateGlobalSettings.mockRejectedValue(new Error('boom'));
        render(<SignInSection uiCatalog={null} />);
        await waitFor(() => expect(responseModeToggle().checked).toBe(true));
        await user.click(responseModeToggle());
        await waitFor(() => expect(responseModeToggle().disabled).toBe(false));
        expect(responseModeToggle().checked).toBe(true);
    });
});
