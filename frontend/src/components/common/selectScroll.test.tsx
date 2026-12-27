import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { scrollListToSelected } from '../../lib/listScroll';
import { ResearchPickerModal } from '../material/files/ResearchPickerModal';
import { EmotionDropdown } from './EmotionDropdown';
import { KeyboardSafeSelect } from './KeyboardSafeSelect';

vi.mock('../../lib/listScroll', () => ({ scrollListToSelected: vi.fn() }));

// 送った一覧の中で、選択中の印が付いている行
const scrolledRows = () => vi.mocked(scrollListToSelected).mock.calls.map(([list]) =>
    Array.from(list!.querySelectorAll('[data-selected="true"]')).map(row => row.textContent));

beforeEach(() => { vi.clearAllMocks(); });

it('入力欄の選択欄は、開いたときだけ選択中の行へ送る', () => {
    const options = ['a', 'b', 'c'].map(value => ({ value, label: `項目${value}` }));
    render(<KeyboardSafeSelect value="b" options={options} onChange={vi.fn()} />);
    expect(scrolledRows()).toEqual([]);
    const button = screen.getByRole('button', { name: '項目b' });
    fireEvent.click(button);
    expect(scrolledRows()).toEqual([['項目b']]);
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(scrollListToSelected).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(scrollListToSelected).toHaveBeenCalledTimes(1);
});

it('表情の選択欄は、開いたときに選択中の行へ送る', () => {
    const emotions = ['喜び', '悲しみ'].map(name => ({ name, label: name, description: '', enabled: true }));
    render(<EmotionDropdown emotions={emotions as never} value="悲しみ" onChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '悲しみ' }));
    expect(scrolledRows()).toEqual([['悲しみ']]);
});

it('調査メモの窓は、開いたときに今開いている調査メモへ送る', () => {
    const memos = ['A', 'B'].map(name => ({ dirName: '資料', characterName: name, fileName: `${name}のメモ`, settingStatus: 'missing' as const }));
    const props = { onClose: vi.fn(), memos, current: memos[1], onSelect: vi.fn(), onRequestDelete: vi.fn(), onOpenSetting: vi.fn() };
    const view = render(<ResearchPickerModal isOpen={false} {...props} />);
    expect(scrolledRows()).toEqual([]);
    view.rerender(<ResearchPickerModal isOpen {...props} />);
    expect(scrolledRows()).toEqual([[expect.stringContaining('Bのメモ')]]);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'のメモ' } });
    expect(scrollListToSelected).toHaveBeenCalledTimes(1);
});
