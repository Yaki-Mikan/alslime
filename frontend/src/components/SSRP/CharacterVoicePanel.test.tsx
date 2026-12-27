import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../api/tts';
import { CharacterVoicePanel } from './CharacterVoicePanel';

vi.mock('../../api/tts');

const V4_LABEL = '会話設定側VoiceDesign（この会話設定でのみ有効）';
const VOICE_LABEL = '会話設定側の声質の説明（v5のモデル用。この会話設定でのみ有効）';
const STYLE_LABEL = '会話設定側の話し方の説明（v5のモデル用。この会話設定でのみ有効）';
const VOICE_PLACEHOLDER = 'この会話設定での声質（例: 少し低めの声）';
const STYLE_PLACEHOLDER = 'この会話設定での話し方（例: 囁くように話す）';

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(api.getTTSCharacterConfig).mockResolvedValue({
        characterName: '雪', voiceId: 'soft', voiceDesignCaption: '', cfgScaleCaption: null, cfgScaleSpeaker: null,
        voiceCaption: '', styleCaption: '', cfgScaleVoice: null, cfgScaleStyle: null, readEnabled: true, volumeGain: 1,
    });
    vi.mocked(api.fetchTTSVoices).mockResolvedValue([{ id: 'soft', hasReference: false }]);
});

const open = (onV4 = vi.fn(), onV5 = vi.fn()) => {
    render(
        <CharacterVoicePanel
            characterName="雪"
            backendUrl=""
            onPresetVoiceDesignChange={onV4}
            onPresetVoiceDesignV5Change={onV5}
        />,
    );
    fireEvent.click(screen.getByText('音声設定'));
    return { onV4, onV5 };
};

it('v4のモデルでは会話設定側のv4用の欄だけを出す', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue({ generation: 'v4', voiceCaptionSupported: true, meanflow: false, checked: true });
    open();

    expect(await screen.findByText(V4_LABEL)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(STYLE_LABEL)).not.toBeInTheDocument());
    expect(screen.queryByText(VOICE_LABEL)).not.toBeInTheDocument();
});

it('v5のモデルでは声質と話し方の欄を出し、変えた側だけを書き換えて知らせる', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue({ generation: 'v5', voiceCaptionSupported: true, meanflow: false, checked: true });
    const { onV5 } = open();

    expect(await screen.findByText(STYLE_LABEL)).toBeInTheDocument();
    expect(screen.getByText(VOICE_LABEL)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText(V4_LABEL)).not.toBeInTheDocument());

    fireEvent.change(screen.getByPlaceholderText(STYLE_PLACEHOLDER), { target: { value: '早口で話す。' } });
    expect(onV5).toHaveBeenLastCalledWith({
        voice: { mode: 'append', text: '' },
        style: { mode: 'append', text: '早口で話す。' },
    });
});

it('声質の説明を使えないモデルでは会話設定側の声質の欄も使えない状態にする', async () => {
    vi.mocked(api.getTTSModelInfo).mockResolvedValue({ generation: 'v5', voiceCaptionSupported: false, meanflow: true, checked: true });
    open();

    await waitFor(() => expect(screen.getByPlaceholderText(VOICE_PLACEHOLDER)).toBeDisabled());
    expect(screen.getAllByText('このモデルでは声質の説明を使えません').length).toBe(2);
    expect(screen.getByPlaceholderText(STYLE_PLACEHOLDER)).toBeEnabled();
});
