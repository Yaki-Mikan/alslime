import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import * as api from '../../api/tts';
import { ReadingDictionaryModal } from './ReadingDictionaryModal';

vi.mock('../../api/tts');

const entries: api.ReadingDictionaryEntry[] = [
  { key: '東京都', reading: 'とうきょうと' },
  { key: '大阪', reading: 'おおさか' },
  { key: 'AlSlime', reading: 'あるすらいむ' },
];

const renderModal = () => render(<ReadingDictionaryModal open onClose={() => {}} backendUrl="" />);
const rowCheckbox = (key: string) => screen.getByRole('checkbox', { name: key });
const selectAll = () => screen.getByRole('checkbox', { name: 'すべて選択' });
const bulkDelete = () => screen.getByRole('button', { name: /^選択した \d+ 件を削除$/ });
// 確認は辞書の窓の上に重ねて開く2枚目の窓。
const confirmDialog = () => {
  const dialogs = screen.getAllByRole('dialog');
  expect(dialogs).toHaveLength(2);
  return dialogs[1];
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.fetchReadingDictionary).mockResolvedValue(entries);
});

it('読み込んだ一覧を出し、検索は文字列と読み仮名の両方に当たる', async () => {
  renderModal();
  expect(await screen.findByText('東京都')).toBeInTheDocument();
  expect(screen.getByText('3 件')).toBeInTheDocument();
  const search = screen.getByRole('searchbox', { name: '検索（文字列・読み仮名）' });
  fireEvent.change(search, { target: { value: 'おおさか' } });
  expect(screen.getByText('大阪')).toBeInTheDocument();
  expect(screen.queryByText('東京都')).toBeNull();
  expect(screen.getByText('1 / 3 件')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: 'Slime' } });
  expect(screen.getByText('AlSlime')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: '無い' } });
  expect(screen.getByText('一致する登録がありません')).toBeInTheDocument();
});

it('空欄では追加できず、追加すると欄が空になり一覧が置き換わる', async () => {
  renderModal();
  await screen.findByText('東京都');
  const add = screen.getByRole('button', { name: '追加' });
  const keyField = screen.getByRole('textbox', { name: '置き換える文字列' });
  const readingField = screen.getByRole('textbox', { name: '読み仮名' });
  expect(add).toBeDisabled();
  fireEvent.change(keyField, { target: { value: ' 名古屋 ' } });
  expect(add).toBeDisabled();
  fireEvent.change(readingField, { target: { value: 'なごや' } });
  vi.mocked(api.addReadingDictionaryEntry).mockResolvedValue([...entries, { key: '名古屋', reading: 'なごや' }]);
  fireEvent.click(add);
  expect(await screen.findByText('名古屋')).toBeInTheDocument();
  expect(api.addReadingDictionaryEntry).toHaveBeenCalledWith('', '名古屋', 'なごや', {});
  expect(keyField).toHaveValue('');
  expect(readingField).toHaveValue('');
});

it('読み仮名欄の Enter で追加し、変換の確定の Enter では追加しない', async () => {
  renderModal();
  await screen.findByText('東京都');
  fireEvent.change(screen.getByRole('textbox', { name: '置き換える文字列' }), { target: { value: '京都' } });
  const readingField = screen.getByRole('textbox', { name: '読み仮名' });
  fireEvent.change(readingField, { target: { value: 'きょうと' } });
  vi.mocked(api.addReadingDictionaryEntry).mockResolvedValue(entries);
  fireEvent.keyDown(readingField, { key: 'Enter', isComposing: true });
  expect(api.addReadingDictionaryEntry).not.toHaveBeenCalled();
  fireEvent.keyDown(readingField, { key: 'Enter' });
  await waitFor(() => expect(api.addReadingDictionaryEntry).toHaveBeenCalledWith('', '京都', 'きょうと', {}));
});

it('同じ文字列を入れると置き換えの案内が出て、入力不正はサーバーの文言を出す', async () => {
  renderModal();
  await screen.findByText('東京都');
  fireEvent.change(screen.getByRole('textbox', { name: '置き換える文字列' }), { target: { value: '大阪' } });
  expect(screen.getByText('登録済みの読み仮名を置き換えます')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: '読み仮名' }), { target: { value: 'おーさか' } });
  vi.mocked(api.addReadingDictionaryEntry).mockRejectedValue(new AxiosError('bad', '400', undefined, undefined, {
    status: 400, statusText: 'Bad Request', headers: {}, config: { headers: new AxiosHeaders() }, data: 'error.ttsDictionaryTooLong\n',
  }));
  fireEvent.click(screen.getByRole('button', { name: '追加' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('文字数が多すぎます');
});

it('ゴミ箱は確認を挟み、削除するで1件だけ送り、キャンセルでは送らない', async () => {
  renderModal();
  await screen.findByText('東京都');
  const row = screen.getByText('大阪').closest('li')!;
  fireEvent.click(within(row).getByRole('button', { name: '削除' }));
  expect(within(confirmDialog()).getByText('『大阪』を辞書から削除します。')).toBeInTheDocument();
  fireEvent.click(within(confirmDialog()).getByRole('button', { name: 'キャンセル' }));
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(api.deleteReadingDictionaryEntries).not.toHaveBeenCalled();

  vi.mocked(api.deleteReadingDictionaryEntries).mockResolvedValue(entries.filter(e => e.key !== '大阪'));
  fireEvent.click(within(row).getByRole('button', { name: '削除' }));
  fireEvent.click(within(confirmDialog()).getByRole('button', { name: '削除する' }));
  await waitFor(() => expect(screen.queryByText('大阪')).toBeNull());
  expect(api.deleteReadingDictionaryEntries).toHaveBeenCalledWith('', ['大阪']);
});

it('全選択は見えている行だけを選び、検索で見えなくなった行の選択は外れる', async () => {
  renderModal();
  await screen.findByText('東京都');
  expect(bulkDelete()).toBeDisabled();
  fireEvent.click(rowCheckbox('東京都'));
  expect(selectAll()).not.toBeChecked();
  expect((selectAll() as HTMLInputElement).indeterminate).toBe(true);

  const search = screen.getByRole('searchbox', { name: '検索（文字列・読み仮名）' });
  fireEvent.change(search, { target: { value: 'お' } });
  expect(bulkDelete()).toBeDisabled();
  fireEvent.click(selectAll());
  expect(rowCheckbox('大阪')).toBeChecked();
  expect(screen.getByRole('button', { name: '選択した 1 件を削除' })).toBeEnabled();

  fireEvent.change(search, { target: { value: '' } });
  expect(rowCheckbox('東京都')).not.toBeChecked();
  expect(rowCheckbox('大阪')).toBeChecked();
  expect(rowCheckbox('AlSlime')).not.toBeChecked();
});

it('一括削除は確認を挟み、選択中のキーをまとめて送る', async () => {
  renderModal();
  await screen.findByText('東京都');
  fireEvent.click(selectAll());
  expect(selectAll()).toBeChecked();
  fireEvent.click(rowCheckbox('AlSlime'));
  fireEvent.click(screen.getByRole('button', { name: '選択した 2 件を削除' }));
  expect(within(confirmDialog()).getByText('選択した 2 件を辞書から削除します。')).toBeInTheDocument();
  vi.mocked(api.deleteReadingDictionaryEntries).mockResolvedValue([entries[2]]);
  fireEvent.click(within(confirmDialog()).getByRole('button', { name: '削除する' }));
  await waitFor(() => expect(screen.queryByText('東京都')).toBeNull());
  expect(api.deleteReadingDictionaryEntries).toHaveBeenCalledWith('', ['東京都', '大阪']);
  expect(bulkDelete()).toBeDisabled();
});

it('辞書が空なら登録が無いと出し、読み込みに失敗したら失敗を出す', async () => {
  vi.mocked(api.fetchReadingDictionary).mockResolvedValueOnce([]);
  const { unmount } = renderModal();
  expect(await screen.findByText('登録がありません')).toBeInTheDocument();
  unmount();
  vi.mocked(api.fetchReadingDictionary).mockRejectedValueOnce(new Error('down'));
  renderModal();
  expect(await screen.findByText('辞書を読み込めませんでした')).toBeInTheDocument();
});

it('行のチェックはその場で保存し、触った印だけを送る', async () => {
  const marked = [{ key: '大阪', reading: 'おおさか', irodori: true, fish: true }];
  vi.mocked(api.fetchReadingDictionary).mockResolvedValue(marked);
  vi.mocked(api.addReadingDictionaryEntry).mockResolvedValue([{ ...marked[0], fish: false }]);
  renderModal();
  const fish = await screen.findByRole('checkbox', { name: '大阪: Fish Audio' });
  expect(fish).toBeChecked();
  fireEvent.click(fish);
  await waitFor(() => expect(fish).not.toBeChecked());
  expect(api.addReadingDictionaryEntry).toHaveBeenCalledWith('', '大阪', 'おおさか', { fish: false });
  expect(screen.getByRole('checkbox', { name: '大阪: Irodori-TTS' })).toBeChecked();
});

it('追加の欄は、登録済みの言葉では今の印を出し、変えた印を送る', async () => {
  const marked = [{ key: '大阪', reading: 'おおさか', irodori: true, fish: false }];
  vi.mocked(api.fetchReadingDictionary).mockResolvedValue(marked);
  vi.mocked(api.addReadingDictionaryEntry).mockResolvedValue(marked);
  renderModal();
  await screen.findByText('大阪');
  const addFish = screen.getByRole('checkbox', { name: '追加: Fish Audio' });
  expect(addFish).toBeChecked();
  fireEvent.change(screen.getByRole('textbox', { name: '置き換える文字列' }), { target: { value: '大阪' } });
  expect(addFish).not.toBeChecked();
  fireEvent.change(screen.getByRole('textbox', { name: '読み仮名' }), { target: { value: 'おーさか' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '追加: Irodori-TTS' }));
  fireEvent.click(screen.getByRole('button', { name: '追加' }));
  await waitFor(() => expect(api.addReadingDictionaryEntry).toHaveBeenCalledWith('', '大阪', 'おーさか', { irodori: false, fish: false }));
});
