/**
 * TTSDrawerPanel.tsx - クイック設定のTTS設定パネル
 *
 * クイック設定の欄の中で開閉するパネル（デフォルト閉。TagJudgeWorkflowDrawerPanel と
 * 同じ器の流儀）。開いた時に /api/tts/config と Voice 一覧を読み込むため、
 * 閉→開で他画面での変更を拾う。値の正本は /api/tts/config で、設定画面の読み上げと
 * 同じ値を read-modify-merge の即時保存で書き戻し、他項目を消さない。
 * クイック設定の欄は閉じても中身を捨てないため、パネルを開いたまま欄を閉じて
 * 開き直した場合も拾えるよう、欄の開閉状態を active で受け取り、開くたびに読み直す。
 * 表示条件（支援者機能・TTS連携済み・日本語表示）は Chat 側で判定して渡す。
 * 読み上げ範囲・地の文ナレーター読み・文体指示の「小画面でも設定できること」は
 * このパネルが担う。
 */

import React, { useEffect, useState } from 'react';
import { AudioLines, BookA, ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { fetchTTSVoices, getTTSConfig, saveTTSConfig } from '../../api/tts';
import { narratorVoiceIdOf, narratorVoicePatch, requestProviderOf, subscribeTTSProviderChanged, voiceLabel } from './ttsProvider';
import type { TTSConfig, TTSReadTarget, TTSResponseFormat, TTSVoice } from '../../api/tts';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { Button } from '../ui/Button';
import { ReadingDictionaryModal } from './ReadingDictionaryModal';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';

interface Props {
    backendUrl: string;
    uiCatalog?: I18NCatalog | null;
    // クイック設定の欄が開いているか。true になるたびに設定を読み直す（未指定なら常に有効）。
    active?: boolean;
}

export const TTSDrawerPanel: React.FC<Props> = ({ backendUrl, uiCatalog = null, active = true }) => {
    const t = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);
    const [isOpen, setIsOpen] = useState(false);
    const [config, setConfig] = useState<TTSConfig | null>(null);
    const [voices, setVoices] = useState<TTSVoice[]>([]);
    const [loading, setLoading] = useState(false);
    const [isDictionaryOpen, setIsDictionaryOpen] = useState(false);

    // パネルまたは欄が開くたびに設定とVoice一覧を読み直す（閉じている間の他画面での変更を拾う）。
    useEffect(() => {
        if (!isOpen || !active) return;
        let cancelled = false;
        setLoading(true);
        (async () => {
            try {
                const cfg = await getTTSConfig(backendUrl);
                if (!cancelled) setConfig(cfg);
            } catch (error) {
                console.error('[TTSDrawerPanel] config load failed:', error);
                if (!cancelled) setConfig(null);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [isOpen, active, backendUrl]);

    // 別の画面で種類が切り替わったら、種類の値だけを差し替える。
    useEffect(() => subscribeTTSProviderChanged(provider => {
        setConfig(prev => (prev ? { ...prev, provider } : prev));
    }), []);

    // 声の一覧は、選んでいる種類が分かってから取る。種類が替わったら空にして取り直し、
    // 前の種類の応答が後から届いても使わない。
    const configLoaded = config !== null;
    const requestProvider = requestProviderOf(config);
    useEffect(() => {
        if (!isOpen || !active || !configLoaded) return;
        let cancelled = false;
        setVoices([]);
        fetchTTSVoices(backendUrl, requestProvider)
            .then(list => { if (!cancelled) setVoices(list); })
            // 未接続時はナレーターVoiceの選択肢が現在値のみになる（保存値は保持）。
            .catch(() => {});
        return () => { cancelled = true; };
    }, [isOpen, active, backendUrl, configLoaded, requestProvider]);

    // read-modify-merge の即時保存（設定画面の読み上げの persistConfigPatch と同じ規約。
    // apiKey は空送信＝既存維持で、他項目も読み込んだ最新値へパッチを当てて送る）。
    const persistPatch = async (patch: Partial<TTSConfig>) => {
        if (!config) return;
        const next = { ...config, ...patch };
        setConfig(next);
        try {
            const { apiKeySet: _apiKeySet, ...rest } = next;
            await saveTTSConfig(backendUrl, { ...rest, apiKey: '', clearApiKey: false });
        } catch (error) {
            console.error('[TTSDrawerPanel] config save failed:', error);
        }
    };

    // 保存済みナレーターVoiceが一覧に無い場合（未接続等）も選択肢として残す。
    const narratorVoiceId = config ? narratorVoiceIdOf(config) : '';
    const narratorVoiceIds = voices.map(v => v.id);
    if (narratorVoiceId && !narratorVoiceIds.includes(narratorVoiceId)) {
        narratorVoiceIds.unshift(narratorVoiceId);
    }
    const narratorOptionLabel = (id: string) => {
        const voice = voices.find(v => v.id === id);
        return voice ? voiceLabel(voice) : t('tts.narrator.voiceNotInList', '{{name}}（Voice一覧に無い）').split('{{name}}').join(id);
    };

    return (
        <div className="border border-line-strong rounded-lg overflow-hidden bg-surface">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-fg hover:bg-surface-2 transition-colors text-left"
            >
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <AudioLines size={14} className="text-accent" />
                <span>{t('tts.drawer.section', '音声読み上げ')}</span>
            </button>
            {isOpen && (
                <div className="p-3 border-t border-line-strong space-y-3">
                    {loading && (
                        <div className="flex items-center gap-2 text-xs text-fg-muted">
                            <Loader2 size={14} className="animate-spin" />
                            {t('tts.drawer.loading', '設定を読み込み中...')}
                        </div>
                    )}
                    {!loading && config === null && (
                        <p className="text-xs text-fg-muted">
                            {t('tts.drawer.loadFailed', '設定を読み込めませんでした')}
                        </p>
                    )}
                    {!loading && config && (
                        <>
                            <div className="flex items-center gap-2">
                                <label className="text-xs text-fg-muted shrink-0">
                                    {t('tts.readTarget.label', '読み上げ範囲')}
                                </label>
                                <select
                                    value={config.readTarget}
                                    onChange={e => void persistPatch({ readTarget: e.target.value as TTSReadTarget })}
                                    className="min-w-0 flex-1 bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1.5 outline-none focus:border-accent"
                                >
                                    <option value="dialogue">{t('tts.readTarget.dialogue', 'セリフのみ')}</option>
                                    <option value="dialogueAndNarration">{t('tts.readTarget.dialogueAndNarration', 'セリフ＋地の文')}</option>
                                </select>
                            </div>
                            {/* 音声形式（設定画面の読み上げと同じ項目。mp3 はサーバー側に FFmpeg が必要。以後の生成から適用） */}
                            <div className="flex items-center gap-2">
                                <label className="text-xs text-fg-muted shrink-0">
                                    {t('tts.responseFormat.label', '音声形式')}
                                </label>
                                <select
                                    value={config.responseFormat}
                                    onChange={e => void persistPatch({ responseFormat: e.target.value as TTSResponseFormat })}
                                    className="min-w-0 flex-1 bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1.5 outline-none focus:border-accent"
                                >
                                    <option value="wav">wav</option>
                                    <option value="mp3">mp3</option>
                                </select>
                            </div>
                            <div>
                                <Button size="sm" onClick={() => setIsDictionaryOpen(true)}>
                                    <BookA size={13} />
                                    {t('tts.dictionary.open', '読み仮名辞書')}
                                </Button>
                            </div>
                            {/* 発言の分け目の無音（秒）。設定画面の読み上げと同じ項目。欄を離れる／Enter で保存し、以後の生成から適用 */}
                            <div className="flex items-center gap-2">
                                <label className="text-xs text-fg-muted shrink-0">
                                    {t('tts.gap.chunkSilence', '発言の分け目の無音（秒）')}
                                </label>
                                <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    step={0.1}
                                    defaultValue={config.chunkSilenceSeconds}
                                    key={`chunk-${config.chunkSilenceSeconds}`}
                                    onBlur={e => {
                                        const v = Number(e.target.value);
                                        if (Number.isFinite(v) && v >= 0 && v !== config.chunkSilenceSeconds) void persistPatch({ chunkSilenceSeconds: v });
                                    }}
                                    onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                    className="w-20 bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1.5 outline-none focus:border-accent"
                                />
                            </div>
                            {/* スイッチは行の中に並ぶ作りなので、1行に1つずつになるよう包む */}
                            <div>
                                <ToggleSwitch
                                    checked={config.autoReadEnabled}
                                    onChange={value => void persistPatch({ autoReadEnabled: value })}
                                    label={t('tts.drawer.autoRead', '自動読み上げ')}
                                    labelPosition="right"
                                    accent="orange"
                                />
                            </div>
                            {/* 自動読み上げがONのときだけ表示。ONなら応答完了時に生成しつつ順次再生する。 */}
                            {config.autoReadEnabled && (
                                <div className="pl-4">
                                    <ToggleSwitch
                                        checked={config.autoReadPlaybackEnabled}
                                        onChange={value => void persistPatch({ autoReadPlaybackEnabled: value })}
                                        label={t('tts.drawer.autoReadPlayback', '応答時に音声も再生する')}
                                        labelPosition="right"
                                        accent="orange"
                                    />
                                </div>
                            )}
                            <div>
                                <ToggleSwitch
                                    checked={config.stopButtonEnabled}
                                    onChange={value => void persistPatch({ stopButtonEnabled: value })}
                                    label={t('tts.drawer.stopButton', '再生停止ボタンを表示')}
                                    labelPosition="right"
                                    accent="orange"
                                />
                            </div>
                            <div>
                                <ToggleSwitch
                                    checked={config.autoAdvanceEnabled}
                                    onChange={value => void persistPatch({ autoAdvanceEnabled: value })}
                                    label={t('tts.autoAdvance.label', '続きを自動再生')}
                                    labelPosition="right"
                                    accent="orange"
                                />
                            </div>
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <label className="text-xs text-fg-muted">
                                        {t('tts.volume.label', '再生音量')}
                                    </label>
                                    <span className="text-xs text-fg-muted">{Math.round(config.volume * 100)}%</span>
                                </div>
                                {/* ドラッグ中はローカル反映のみ、離した時（キー操作後含む）に保存する。 */}
                                <input
                                    type="range"
                                    min={0}
                                    max={1}
                                    step={0.05}
                                    value={config.volume}
                                    onChange={e => setConfig({ ...config, volume: Number(e.target.value) })}
                                    onPointerUp={e => void persistPatch({ volume: Number((e.target as HTMLInputElement).value) })}
                                    onKeyUp={e => void persistPatch({ volume: Number((e.target as HTMLInputElement).value) })}
                                    className="w-full accent-accent"
                                />
                            </div>
                            <div className="space-y-2">
                                <ToggleSwitch
                                    checked={config.narratorEnabled}
                                    onChange={value => void persistPatch({ narratorEnabled: value })}
                                    label={t('tts.narrator.enabled', '地の文ナレーター読み')}
                                    labelPosition="right"
                                    accent="orange"
                                />
                                <div className="flex items-center gap-2 pl-1">
                                    <label className="text-xs text-fg-muted shrink-0">
                                        {t('tts.narrator.voice', 'ナレーター用Voice')}
                                    </label>
                                    <select
                                        value={narratorVoiceId}
                                        onChange={e => void persistPatch(narratorVoicePatch(config, e.target.value))}
                                        className="min-w-0 flex-1 bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1.5 outline-none focus:border-accent"
                                    >
                                        <option value="">{t('tts.charAssign.voiceNone', '（未設定）')}</option>
                                        {narratorVoiceIds.map(id => (
                                            <option key={id} value={id}>
                                                {narratorOptionLabel(id)}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            </div>
                            <ToggleSwitch
                                checked={config.emojiStyleEnabled}
                                onChange={value => void persistPatch({ emojiStyleEnabled: value })}
                                label={t('tts.emojiStyle.enabled', '読み上げ用の文体指示')}
                                labelPosition="right"
                                accent="orange"
                            />
                        </>
                    )}
                </div>
            )}
            <ReadingDictionaryModal
                open={isDictionaryOpen}
                onClose={() => setIsDictionaryOpen(false)}
                backendUrl={backendUrl}
                uiCatalog={uiCatalog}
            />
        </div>
    );
};
