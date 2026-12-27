// 読み上げの種類（Irodori-TTS・Fish Audio）の扱い。
//
// 種類は全体で1つ選び、切り替えは専用の窓口で行う。切り替えたことは画面の中で知らせ、
// 開いている声の割り当て・引き出し・素材づくりの一覧が、選んだ種類のものへ替わる。
import { useEffect, useState } from 'react';
import { getTTSConfig } from '../../api/tts';
import type { TTSCharacterConfig, TTSConfig, TTSProvider, TTSVoice } from '../../api/tts';

export const TTS_PROVIDER_LABELS: Record<TTSProvider, { key: string; fallback: string }> = {
    irodori: { key: 'tts.provider.irodori', fallback: 'Irodori-TTS' },
    fishLocal: { key: 'tts.provider.fishLocal', fallback: 'Fish Audio（ローカル）' },
    fishApi: { key: 'tts.provider.fishApi', fallback: 'Fish Audio（API）' },
};

// 選んでいる種類。種類を返さない古い読み上げモジュールでは Irodori-TTS。
export const ttsProviderOf = (config: TTSConfig | null | undefined): TTSProvider => config?.provider ?? 'irodori';

// 要求に添える種類。種類に対応していない古い読み上げモジュールでは undefined（今までの窓口を使う）。
export const requestProviderOf = (config: TTSConfig | null | undefined): TTSProvider | undefined =>
    config?.availableProviders ? ttsProviderOf(config) : undefined;

export const voiceLabel = (voice: TTSVoice): string => voice.name || voice.id;

// ナレーターの声（種類ごとに持つ）。
export function narratorVoiceIdOf(config: TTSConfig): string {
    const provider = ttsProviderOf(config);
    return (provider === 'irodori' ? config.narratorVoiceId : config[provider]?.narratorVoiceId) ?? '';
}

export function narratorVoicePatch(config: TTSConfig, voiceId: string): Partial<TTSConfig> {
    switch (ttsProviderOf(config)) {
        case 'fishLocal':
            return config.fishLocal ? { fishLocal: { ...config.fishLocal, narratorVoiceId: voiceId } } : {};
        case 'fishApi':
            return config.fishApi ? { fishApi: { ...config.fishApi, narratorVoiceId: voiceId } } : {};
        default:
            return { narratorVoiceId: voiceId };
    }
}

// キャラクターに割り当てた声（種類ごとに持つ）。
export const characterVoiceIdOf = (config: TTSCharacterConfig, provider: TTSProvider): string =>
    (provider === 'irodori' ? config.voiceId : config[provider]?.voiceId) ?? '';

export const characterVoicePatch = (provider: TTSProvider, voiceId: string): Partial<TTSCharacterConfig> =>
    provider === 'irodori' ? { voiceId } : { [provider]: { voiceId } };

const TTS_PROVIDER_CHANGED_EVENT = 'alslime:tts-provider-changed';

// 種類を切り替えたことを全画面へ知らせる。
export function notifyTTSProviderChanged(provider: TTSProvider): void {
    window.dispatchEvent(new CustomEvent<TTSProvider>(TTS_PROVIDER_CHANGED_EVENT, { detail: provider }));
}

// 種類の切り替えを受け取る。戻り値を呼ぶと受け取りをやめる。
export function subscribeTTSProviderChanged(fn: (provider: TTSProvider) => void): () => void {
    const listener = (event: Event) => fn((event as CustomEvent<TTSProvider>).detail);
    window.addEventListener(TTS_PROVIDER_CHANGED_EVENT, listener);
    return () => window.removeEventListener(TTS_PROVIDER_CHANGED_EVENT, listener);
}

export interface TTSProviderState {
    provider: TTSProvider;
    // 要求に添える種類（古い読み上げモジュールでは undefined）
    requestProvider: TTSProvider | undefined;
}

// 選んでいる種類を取る。取れるまでは null。取れなかったときは Irodori-TTS として扱う。
export function useTTSProvider(backendUrl: string): TTSProviderState | null {
    const [state, setState] = useState<TTSProviderState | null>(null);
    useEffect(() => {
        let cancelled = false;
        const unsubscribe = subscribeTTSProviderChanged(provider => {
            // 切り替えの知らせのほうが新しいので、読み込み中の値は使わない。
            cancelled = true;
            setState({ provider, requestProvider: provider });
        });
        Promise.resolve()
            .then(() => getTTSConfig(backendUrl))
            .catch(() => null)
            .then(config => {
                if (!cancelled) setState({ provider: ttsProviderOf(config), requestProvider: requestProviderOf(config) });
            });
        return () => {
            cancelled = true;
            unsubscribe();
        };
    }, [backendUrl]);
    return state;
}
