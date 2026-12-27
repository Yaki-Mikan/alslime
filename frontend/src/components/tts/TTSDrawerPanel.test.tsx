import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../api/tts';
import { TTSDrawerPanel } from './TTSDrawerPanel';

vi.mock('../../api/tts');

const config: api.TTSConfig = {
  version: 1, connectionUrl: 'http://127.0.0.1:8088', apiKeySet: false, irodoriServerDir: '',
  connectTimeoutSeconds: 10, readTarget: 'dialogue', volume: 1,
  narratorEnabled: false, narratorVoiceId: '', autoReadEnabled: false, autoReadPlaybackEnabled: false,
  stopButtonEnabled: true, autoAdvanceEnabled: false, emojiStyleEnabled: false,
  speed: 1, cfgScaleCaption: 1, cfgScaleSpeaker: 1, numSteps: 40, chunkSilenceSeconds: 0, turnGapSeconds: 0,
  cfgScaleVoice: 3, cfgScaleStyle: 5, modelGeneration: '', modelVoiceCaptionSupported: true,
  turnSplitChars: 100, playbackStartChunkCount: 1, responseFormat: 'wav', sequentialPlayback: true, saveMergedAudio: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getTTSConfig).mockResolvedValue(config);
  vi.mocked(api.fetchTTSVoices).mockResolvedValue([]);
  vi.mocked(api.fetchReadingDictionary).mockResolvedValue([{ key: '東京都', reading: 'とうきょうと' }]);
});

it('パネルの読み仮名辞書ボタンで辞書の窓が開く', async () => {
  render(<TTSDrawerPanel backendUrl="" />);
  fireEvent.click(screen.getByRole('button', { name: '音声読み上げ' }));
  fireEvent.click(await screen.findByRole('button', { name: '読み仮名辞書' }));
  expect(await screen.findByText('東京都')).toBeInTheDocument();
});

it('読み仮名辞書ボタンは音声形式の下、発言の分け目の無音の上に置く', async () => {
  render(<TTSDrawerPanel backendUrl="" />);
  fireEvent.click(screen.getByRole('button', { name: '音声読み上げ' }));
  const button = await screen.findByRole('button', { name: '読み仮名辞書' });
  const format = screen.getByText('音声形式');
  const silence = screen.getByText('発言の分け目の無音（秒）');
  expect(format.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(button.compareDocumentPosition(silence) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('設定を読めなかったときは読み仮名辞書ボタンを出さない', async () => {
  vi.mocked(api.getTTSConfig).mockRejectedValue(new Error('down'));
  render(<TTSDrawerPanel backendUrl="" />);
  fireEvent.click(screen.getByRole('button', { name: '音声読み上げ' }));
  expect(await screen.findByText('設定を読み込めませんでした')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '読み仮名辞書' })).toBeNull();
});

it('選んでいる種類で声の一覧を取り、古いモジュールでは種類を付けない', async () => {
  const old = render(<TTSDrawerPanel backendUrl="" />);
  fireEvent.click(screen.getByRole('button', { name: '音声読み上げ' }));
  await waitFor(() => expect(api.fetchTTSVoices).toHaveBeenCalledWith('', undefined));
  old.unmount();
  vi.mocked(api.fetchTTSVoices).mockClear();
  vi.mocked(api.getTTSConfig).mockResolvedValue({ ...config, provider: 'fishLocal', availableProviders: ['irodori', 'fishLocal'] });
  render(<TTSDrawerPanel backendUrl="" />);
  fireEvent.click(screen.getByRole('button', { name: '音声読み上げ' }));
  await waitFor(() => expect(api.fetchTTSVoices).toHaveBeenCalledWith('', 'fishLocal'));
  expect(api.fetchTTSVoices).toHaveBeenCalledTimes(1);
});
