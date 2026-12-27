import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ResearchPickerModal } from './ResearchPickerModal';
import type { ResearchMemoEntry } from '../../../api/config-gen';

it('設定状態と検索語を組み合わせて絞り込み、作成済みの設定を開く', () => {
    const memos: ResearchMemoEntry[] = [
        { dirName: '資料', characterName: 'A', fileName: 'Aのメモ', settingStatus: 'missing' },
        { dirName: '資料', characterName: 'B', fileName: 'Bのメモ', settingStatus: 'created', setting: { kind: 'setting', categoryId: 'character', dirName: 'B', fileName: 'B', relPath: 'B/settings/B.md' } },
        { dirName: '資料', characterName: 'C', fileName: 'Cのメモ', settingStatus: 'unknown' },
    ];
    const onOpenSetting = vi.fn();
    const onClose = vi.fn();
    render(<ResearchPickerModal isOpen onClose={onClose} memos={memos} onSelect={vi.fn()} onRequestDelete={vi.fn()} onOpenSetting={onOpenSetting} />);
    expect(screen.getByText('設定状態を確認できません')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '設定未作成' }));
    expect(screen.getByText('Aのメモ')).toBeInTheDocument();
    expect(screen.queryByText('Bのメモ')).not.toBeInTheDocument();
    expect(screen.queryByText('Cのメモ')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: '設定作成済み' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'A' } });
    expect(screen.queryByText('Bのメモ')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'B' } });
    fireEvent.click(screen.getByRole('button', { name: '設定を開く' }));
    expect(onOpenSetting).toHaveBeenCalledWith(memos[1]);
    expect(onClose).toHaveBeenCalledOnce();
});
