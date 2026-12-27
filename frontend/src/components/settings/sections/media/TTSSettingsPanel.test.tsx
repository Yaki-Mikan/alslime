import { createRef } from 'react';
import type { SectionHandle } from '../sectionTypes';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../../../api/tts';
import { TTSSettingsPanel } from './TTSSettingsPanel';
import { notifyTTSProviderChanged } from '../../../tts/ttsProvider';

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
  cfgScaleVoice: 3, cfgScaleStyle: 5, modelGeneration: '', modelVoiceCaptionSupported: true,
  turnSplitChars: 100, playbackStartChunkCount: 1, responseFormat: 'wav', sequentialPlayback: true, saveMergedAudio: false,
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getTTSConfig).mockResolvedValue(config);
  vi.mocked(api.getTTSServerCapabilities).mockResolvedValue({ checked: false, capabilities: { unicodeVoiceId: false, latentUpload: false } });
  vi.mocked(api.fetchIrodoriServerStatus).mockResolvedValue(status);
  vi.mocked(api.fetchTTSRuntimeProfiles).mockResolvedValue(profiles);
  vi.mocked(api.getTTSModelInfo).mockResolvedValue({ generation: 'v4', voiceCaptionSupported: true, meanflow: false, checked: true });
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

it('速いモデルを選んでいるときだけステップ数の欄に既定で生成する旨を添える', async () => {
  vi.mocked(api.fetchTTSVoices).mockResolvedValue([]);
  const hint = '選択中の高速モデルではこの値を使わず、モデルの既定（4）で生成します。';

  const normal = render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: '読み上げ範囲・ナレーター設定' }));
  expect(await screen.findByText('生成のステップ数')).toBeInTheDocument();
  expect(screen.queryByText(hint)).not.toBeInTheDocument();
  normal.unmount();

  vi.mocked(api.getTTSModelInfo).mockResolvedValue({ generation: 'v5', voiceCaptionSupported: false, meanflow: true, checked: true });
  render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: '読み上げ範囲・ナレーター設定' }));
  expect(await screen.findByText(hint)).toBeInTheDocument();
});

const multi: api.TTSConfig = {
  ...config, provider: 'irodori', availableProviders: ['irodori', 'fishLocal'],
  fishLocal: { connectionUrl: '', connectTimeoutSeconds: 10, narratorVoiceId: '' },
};

it('選べる種類が1つのとき、または種類を返さない古いモジュールでは種類の選択を出さない', async () => {
  const old = render(<TTSSettingsPanel active backendUrl="" />);
  await screen.findByDisplayValue(config.connectionUrl);
  expect(screen.queryByLabelText('TTSの種類')).toBeNull();
  old.unmount();
  vi.mocked(api.getTTSConfig).mockResolvedValue({ ...multi, availableProviders: ['irodori'] });
  render(<TTSSettingsPanel active backendUrl="" />);
  await screen.findByDisplayValue(config.connectionUrl);
  expect(screen.queryByLabelText('TTSの種類')).toBeNull();
});

it('種類を切り替えるとIrodori-TTS専用の欄が消え、戻すと未保存の接続先が残っている', async () => {
  vi.mocked(api.getTTSConfig).mockResolvedValue(multi);
  vi.mocked(api.setTTSProvider).mockResolvedValue();
  render(<TTSSettingsPanel active backendUrl="" />);
  await screen.findByRole('button', { name: 'エンジン管理' });
  fireEvent.change(screen.getByDisplayValue(config.connectionUrl), { target: { value: 'http://192.0.2.9:8088' } });
  const select = screen.getByLabelText('TTSの種類');
  fireEvent.change(select, { target: { value: 'fishLocal' } });
  await waitFor(() => expect(screen.queryByDisplayValue('http://192.0.2.9:8088')).toBeNull());
  expect(api.setTTSProvider).toHaveBeenCalledWith('', 'fishLocal');
  expect(screen.queryByRole('button', { name: 'エンジン管理' })).toBeNull();
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: 'irodori' } });
  expect(await screen.findByDisplayValue('http://192.0.2.9:8088')).toBeInTheDocument();
  expect(api.saveTTSConfig).not.toHaveBeenCalled();
});

it('切り替えに失敗したら種類を変えずに知らせる', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(api.getTTSConfig).mockResolvedValue(multi);
  vi.mocked(api.setTTSProvider).mockRejectedValue(new Error('down'));
  render(<TTSSettingsPanel active backendUrl="" />);
  const select = await screen.findByLabelText('TTSの種類');
  fireEvent.change(select, { target: { value: 'fishLocal' } });
  expect(await screen.findByText('TTSの種類を切り替えられませんでした')).toBeInTheDocument();
  expect(select).toHaveValue('irodori');
});

it('Fish AudioではIrodori-TTSの問い合わせを行わない', async () => {
  vi.mocked(api.getTTSConfig).mockResolvedValue({ ...multi, provider: 'fishLocal' });
  render(<TTSSettingsPanel active backendUrl="" />);
  expect(await screen.findByLabelText('TTSの種類')).toHaveValue('fishLocal');
  expect(api.getTTSServerCapabilities).not.toHaveBeenCalled();
  expect(api.fetchTTSRuntimeProfiles).not.toHaveBeenCalled();
  expect(api.fetchIrodoriServerStatus).not.toHaveBeenCalled();
  expect(api.getTTSModelInfo).not.toHaveBeenCalled();
});

it('切り替えのあとに届いた前の種類の声の一覧は使わない', async () => {
  vi.mocked(api.getTTSConfig).mockResolvedValue(multi);
  let resolveOld: (voices: api.TTSVoice[]) => void = () => {};
  vi.mocked(api.fetchTTSVoices).mockImplementation((_url, provider) => provider === 'fishLocal'
    ? Promise.resolve([{ id: 'fish-1', name: '魚の声', hasReference: true }])
    : new Promise(resolve => { resolveOld = resolve; }));
  render(<TTSSettingsPanel active backendUrl="" part="voices" />);
  await waitFor(() => expect(api.fetchTTSVoices).toHaveBeenCalledWith('', 'irodori'));
  act(() => notifyTTSProviderChanged('fishLocal'));
  expect((await screen.findAllByText('魚の声')).length).toBeGreaterThan(0);
  await act(async () => { resolveOld([{ id: 'old-voice', hasReference: false }]); });
  expect(screen.queryAllByText('old-voice')).toHaveLength(0);
  expect(screen.getAllByText('魚の声').length).toBeGreaterThan(0);
  expect(screen.queryByText('参照音声のアップロード')).toBeNull();
});

it('すぐ保存する項目は変えた分だけを保存済みの設定へ足し、書きかけの接続先は送らない', async () => {
  let stored = config;
  vi.mocked(api.fetchTTSVoices).mockResolvedValue([]);
  vi.mocked(api.getTTSConfig).mockImplementation(async () => stored);
  vi.mocked(api.saveTTSConfig).mockImplementation(async next => {
    void next;
    const sent = vi.mocked(api.saveTTSConfig).mock.lastCall![1];
    await new Promise(resolve => setTimeout(resolve, 10));
    stored = { ...stored, ...sent } as api.TTSConfig;
    return { success: true };
  });
  const onDirtyChange = vi.fn();
  render(<TTSSettingsPanel active backendUrl="" onDirtyChange={onDirtyChange} />);
  fireEvent.change(await screen.findByDisplayValue(config.connectionUrl), { target: { value: 'http://draft:1' } });
  fireEvent.click(await screen.findByRole('button', { name: '読み上げ範囲・ナレーター設定' }));
  const slider = await screen.findByRole('slider');
  fireEvent.change(slider, { target: { value: '0.5' } });
  fireEvent.pointerUp(slider);
  fireEvent.change(screen.getByDisplayValue('40'), { target: { value: '20' } });
  fireEvent.blur(screen.getByDisplayValue('20'));
  await waitFor(() => expect(api.saveTTSConfig).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(stored).toMatchObject({ connectionUrl: config.connectionUrl, volume: 0.5, numSteps: 20 }));
  expect(screen.getByDisplayValue('http://draft:1')).toBeInTheDocument();
  expect(onDirtyChange.mock.lastCall?.[0]).toBe(true);
});

it('保存済みの設定を読めなければ、すぐ保存する項目も保存しない', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(api.fetchTTSVoices).mockResolvedValue([]);
  render(<TTSSettingsPanel active backendUrl="" />);
  fireEvent.click(await screen.findByRole('button', { name: '読み上げ範囲・ナレーター設定' }));
  const slider = await screen.findByRole('slider');
  const before = vi.mocked(api.getTTSConfig).mock.calls.length;
  vi.mocked(api.getTTSConfig).mockRejectedValueOnce(new Error('読めない'));
  fireEvent.pointerUp(slider);
  await waitFor(() => expect(vi.mocked(api.getTTSConfig).mock.calls.length).toBe(before + 1));
  await act(async () => {});
  expect(api.saveTTSConfig).not.toHaveBeenCalled();
});
