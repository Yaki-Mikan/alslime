import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../api/tts';
import { TTSCharacterAssignForm } from './TTSCharacterAssignForm';
import { notifyTTSProviderChanged } from './ttsProvider';

vi.mock('../../api/tts');

const config: api.TTSCharacterConfig = {
    characterName: '雪', voiceId: 'soft', voiceDesignCaption: '', cfgScaleCaption: null, cfgScaleSpeaker: null,
    voiceCaption: '', styleCaption: '', cfgScaleVoice: null, cfgScaleStyle: null, readEnabled: true, volumeGain: 1,
};
const modelInfo = (over: Partial<api.TTSModelInfo> = {}): api.TTSModelInfo => ({
    generation: 'v4', voiceCaptionSupported: true, meanflow: false, checked: true, ...over,
});
const V4_LABEL = 'VoiceDesignキャプション';
const V4_LABEL_BOTH = 'VoiceDesignキャプション（v4のモデル用）';
const VOICE_LABEL = '声質の説明（v5のモデル用）';
const STYLE_LABEL = '話し方の説明（v5のモデル用）';
const VOICE_PLACEHOLDER = 'どんな声か（例: 落ち着いた低めの女性の声）';
const UNKNOWN_NOTE = '接続先のモデルを確認できないため、v4のモデル用とv5のモデル用の両方の欄を表示しています。';

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getTTSCharacterConfig).mockResolvedValue(config);
    vi.mocked(api.fetchTTSVoices).mockResolvedValue([
        { id: 'soft', hasReference: false },
        { id: 'cloned', hasReference: true },
    ]);
});

it('v4のモデルではv4用の欄だけを出す', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo());
    const onState = vi.fn();
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" onGenerationState={onState} />);

    expect(await screen.findByText(V4_LABEL)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(VOICE_LABEL)).not.toBeInTheDocument());
    expect(screen.queryByText(STYLE_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_NOTE)).not.toBeInTheDocument();
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith({ showV4: true, showV5: false, voiceCaptionBlocked: '' }));
});

it('v5のモデルでは声質と話し方の欄だけを出す', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo({ generation: 'v5' }));
    const onState = vi.fn();
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" onGenerationState={onState} />);

    expect(await screen.findByText(STYLE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(VOICE_LABEL)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(V4_LABEL)).not.toBeInTheDocument());
    expect(screen.getByPlaceholderText(VOICE_PLACEHOLDER)).toBeEnabled();
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith({ showV4: false, showV5: true, voiceCaptionBlocked: '' }));
});

it('世代を確かめられないときはv4用とv5用の両方の欄を出す', async () => {
    // checked が偽の応答は、前に取れたときの控え（未接続）。
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo({ generation: 'v5', checked: false }));
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" />);

    expect(await screen.findByText(UNKNOWN_NOTE)).toBeInTheDocument();
    expect(screen.getByText(V4_LABEL_BOTH)).toBeInTheDocument();
    expect(screen.getByText(VOICE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(STYLE_LABEL)).toBeInTheDocument();
});

it('声質の説明を使えないモデルでは欄を使えない状態にして理由を添える', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo({ generation: 'v5', voiceCaptionSupported: false, meanflow: true }));
    const onState = vi.fn();
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" onGenerationState={onState} />);

    const reason = 'このモデルでは声質の説明を使えません';
    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.getByPlaceholderText(VOICE_PLACEHOLDER)).toBeDisabled();
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith({ showV4: false, showV5: true, voiceCaptionBlocked: reason }));
});

it('参照音声を持つ声では声質の説明の欄を使えない状態にして理由を添える', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo({ generation: 'v5' }));
    vi.mocked(api.getTTSCharacterConfig).mockResolvedValue({ ...config, voiceId: 'cloned' });
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" />);

    expect(await screen.findByText('参照音声を持つ声では声質の説明を使えません')).toBeInTheDocument();
    expect(screen.getByPlaceholderText(VOICE_PLACEHOLDER)).toBeDisabled();
    // 話し方の説明は、参照音声を持つ声でも使える。
    expect(screen.getByPlaceholderText('どう話すか（例: 丁寧で穏やかな話し方）')).toBeEnabled();
});

it('Fish Audioへ切り替わると声だけを替え、入力中の内容を残して種類の枠へ保存する', async () => {
    vi.mocked(api.getTTSConfig).mockResolvedValue({ provider: 'irodori', availableProviders: ['irodori', 'fishLocal'] } as api.TTSConfig);
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo());
    vi.mocked(api.fetchTTSVoices).mockImplementation(async (_url, provider) => provider === 'fishLocal'
        ? [{ id: 'fish-1', name: '魚の声', hasReference: true }]
        : [{ id: 'soft', hasReference: false }]);
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" />);

    const caption = (await screen.findByText(V4_LABEL)).parentElement!.querySelector('textarea')!;
    fireEvent.change(caption, { target: { value: '入力中の説明' } });
    act(() => notifyTTSProviderChanged('fishLocal'));

    expect(screen.queryByText(V4_LABEL)).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText('（未設定）'));
    fireEvent.click(await screen.findByText('魚の声'));
    fireEvent.click(screen.getByRole('button', { name: /保存/ }));
    await waitFor(() => expect(api.saveTTSCharacterConfig).toHaveBeenCalled());
    expect(vi.mocked(api.saveTTSCharacterConfig).mock.calls[0]).toContainEqual(expect.objectContaining({
        voiceId: 'soft', voiceDesignCaption: '入力中の説明', fishLocal: { voiceId: 'fish-1' },
    }));
});

it('声を選ぶ窓を開くと、選択中のVoiceが見える位置まで一覧を送る', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue(modelInfo());
    // jsdom は位置を計算しないため、選択中の行だけ 500px 下にあることにする
    const offset = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return this.dataset.selected === 'true' ? 500 : 0;
    });
    render(<TTSCharacterAssignForm backendUrl="" characterDirName="雪" />);
    await waitFor(() => expect(screen.getByRole('button', { name: /soft/ })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /soft/ }));
    const row = document.querySelector<HTMLElement>('[data-selected="true"]')!;
    expect(row).toHaveTextContent('soft');
    expect(row.parentElement!.scrollTop).toBe(500);
    offset.mockRestore();
});
