import { createRef } from 'react';
import type { SectionHandle } from '../sectionTypes';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../../../api/tts';
import { TTSSettingsPanel } from './TTSSettingsPanel';

vi.mock('../../../../api/tts');
vi.mock('../../../../hooks/useIsWideScreen', () => ({ useIsWideScreen: () => true }));
const checkpoint = 'review-model';
const status = {
  localHost: true, dir: 'review-dir', dirDefault: 'review-dir', installed: true,
  prepared: true, running: false, pid: 0, externalRunning: false, os: 'windows',
  lastExit: null, lastLog: [], download: { active: false, phase: 'idle', downloadedBytes: 0, totalBytes: -1, error: '' },
} as api.TTSIrodoriServerStatus;
const profiles = { profiles: [], selectedProfile: '', activeProfile: '', precisions: [], selectedPrecision: '', activePrecision: '', restartRequired: false };
const config: api.TTSConfig = {
  version: 1, connectionUrl: 'http://127.0.0.1:8088', apiKeySet: false, irodoriServerDir: '',
  connectTimeoutSeconds: 10, readTarget: 'dialogue', volume: 1,
  narratorEnabled: false, narratorVoiceId: '', autoReadEnabled: false, autoReadPlaybackEnabled: false,
  stopButtonEnabled: true, autoAdvanceEnabled: false, emojiStyleEnabled: false,
  speed: 1, cfgScaleCaption: 1, cfgScaleSpeaker: 1, numSteps: 40, chunkSilenceSeconds: 0, turnGapSeconds: 0,
  turnSplitChars: 100, playbackStartChunkCount: 1, responseFormat: 'wav', sequentialPlayback: true, saveMergedAudio: false,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getTTSConfig).mockResolvedValue(config);
  vi.mocked(api.getTTSServerCapabilities).mockResolvedValue({ checked: false, capabilities: { unicodeVoiceId: false, latentUpload: false } });
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValue(status);
  vi.mocked(api.fetchTTSRuntimeProfiles).mockResolvedValue(profiles);
  vi.mocked(api.fetchTTSRuntimeModels).mockResolvedValue({
    models: [{ checkpoint, name: 'Review Model', downloaded: true, loaded: true }],
    runtime: { selected_checkpoint: checkpoint, loaded: true, loading: false },
  });
});

it('声のタブの読み上げテストの読み仮名辞書ボタンで辞書の窓が開く', async () => {
  vi.mocked(api.fetchTTSVoices).mockResolvedValue([]);
  vi.mocked(api.fetchReadingDictionary).mockResolvedValue([{ key: '東京都', reading: 'とうきょうと' }]);
  render(<TTSSettingsPanel active backendUrl="" part="voices" />);
  fireEvent.click(await screen.findByRole('button', { name: '読み仮名辞書' }));
  expect(await screen.findByText('東京都')).toBeInTheDocument();
});

it('接続先をリモートからこのPCへ保存すると本体操作を表示する', async () => {
  const remote = { ...config, connectionUrl: 'http://192.0.2.1:8088' };
  vi.mocked(api.getTTSConfig).mockResolvedValueOnce(remote).mockResolvedValue(config);
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValueOnce({ ...status, localHost: false }).mockResolvedValue(status);
  vi.mocked(api.saveTTSConfig).mockResolvedValue({ success: true });
  const ref = createRef<SectionHandle>();
  render(<TTSSettingsPanel active backendUrl="" handleRef={ref} />);
  const input = await screen.findByDisplayValue(remote.connectionUrl);
  await waitFor(() => expect(api.fetchIrodoriServerStatus).toHaveBeenCalledTimes(1));
  fireEvent.change(input, { target: { value: config.connectionUrl } });
  await act(async () => { await ref.current!.save(); });
  expect(await screen.findByText('Irodori-TTS本体（このPC）')).toBeInTheDocument();
});

it('外部で起動済みの場合は本体を更新できない', async () => {
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValue({ ...status, externalRunning: true });
  render(<TTSSettingsPanel active backendUrl="" />);
  expect(await screen.findByRole('button', { name: '再ダウンロード（更新）' })).toBeDisabled();
});

it('接続先がリモートでも自身で起動した本体を停止できる', async () => {
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValue({ ...status, localHost: false, running: true });
  render(<TTSSettingsPanel active backendUrl="" />);
  expect(await screen.findByRole('button', { name: '停止' })).toBeEnabled();
});

it('ロード済みモデルをオフロードすると削除できる', async () => {
  render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: 'エンジン管理' }));
  const remove = await screen.findByRole('button', { name: '削除' });
  expect(remove).toBeDisabled();
  vi.mocked(api.unloadTTSRuntimeModel).mockResolvedValue({ selected_checkpoint: checkpoint, loaded: false, loading: false });
  fireEvent.click(screen.getByRole('button', { name: 'オフロード' }));
  await screen.findByText('モデルを解放しました');
  expect(remove).toBeEnabled();
});

it('本体の起動成功後にエンジン管理を表示する', async () => {
  vi.mocked(api.fetchTTSRuntimeProfiles).mockRejectedValueOnce(new Error('server stopped'));
  render(<TTSSettingsPanel active backendUrl="" />);
  const start = await screen.findByRole('button', { name: '起動' });
  await waitFor(() => expect(api.fetchTTSRuntimeProfiles).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('button', { name: 'エンジン管理' })).toBeNull();
  vi.mocked(api.startIrodoriServer).mockResolvedValue({ ...status, running: true });
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValue({ ...status, running: true });
  vi.mocked(api.fetchTTSHealth).mockResolvedValue({ status: 'ok' });
  fireEvent.click(start);
  await screen.findByText('起動しました', {}, { timeout: 5000 });
  expect(await screen.findByRole('button', { name: 'エンジン管理' })).toBeInTheDocument();
});

it('通信失敗後の再読込で終了状態を反映し再試行できる', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const models = { models: [{ checkpoint, name: 'Review Model', downloaded: false }], runtime: {} };
  vi.mocked(api.fetchTTSRuntimeModels).mockResolvedValue(models);
  render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: 'エンジン管理' }));
  const download = await screen.findByRole('button', { name: 'ダウンロード' });
  vi.mocked(api.startTTSModelDownload).mockResolvedValue({ status: 'started', download: { active: true, checkpoint, phase: 'model', downloaded_bytes: 0, total_bytes: 0 } });
  vi.mocked(api.fetchTTSModelDownloadStatus).mockRejectedValue(new Error('temporary network failure'));
  fireEvent.click(download);
  await waitFor(() => expect(api.fetchTTSModelDownloadStatus).toHaveBeenCalled(), { timeout: 2500 });
  vi.mocked(api.fetchTTSRuntimeModels).mockResolvedValue({ ...models, download: { active: false, phase: 'error', error: 'download failed', downloaded_bytes: 1, total_bytes: 1 } });
  fireEvent.click(screen.getAllByRole('button', { name: '再読込' })[1]);
  await waitFor(() => expect(api.fetchTTSRuntimeModels).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(download).toBeEnabled());
});

it('一時的な通信失敗から復旧するとダウンロードの完了を自動で反映する', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const download: api.TTSModelDownloadState = { active: true, checkpoint, phase: 'model', downloaded_bytes: 0, total_bytes: 1 };
  vi.mocked(api.fetchTTSRuntimeModels)
    .mockResolvedValueOnce({ models: [{ checkpoint, name: 'Review Model', downloaded: false }], runtime: {}, download })
    .mockResolvedValue({ models: [{ checkpoint, name: 'Review Model', downloaded: true }], runtime: {}, download: { ...download, active: false, phase: 'done' } });
  vi.mocked(api.fetchTTSModelDownloadStatus)
    .mockRejectedValueOnce(new Error('temporary network failure'))
    .mockResolvedValue({ ...download, active: false, phase: 'done' });
  render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: 'エンジン管理' }));
  await screen.findByText('ダウンロードが完了しました', {}, { timeout: 4000 });
  expect(await screen.findByRole('button', { name: '削除' })).toBeEnabled();
});
