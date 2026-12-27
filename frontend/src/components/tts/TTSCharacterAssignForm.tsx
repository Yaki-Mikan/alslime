/**
 * TTSCharacterAssignForm.tsx - キャラクターとVoiceの紐づけ編集フォーム（共通部品）
 *
 * CharacterVoicePanel（準備・調整欄のキャラ詳細）と VoiceTab（設定ファイルの右の欄）の
 * 双方から使う。保存先は /api/tts/character-config/{name}（dirty管理＋明示保存）。
 * Voice選択は検索付き選択モーダル（GridSelectionModal の流儀。選択中を選択状態で表示）。
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Loader2, Play, Save, Search, Square, X } from 'lucide-react';
import { fetchTTSVoices, getTTSCharacterConfig, previewTTS, saveTTSCharacterConfig } from '../../api/tts';
import type { TTSCharacterConfig, TTSVoice } from '../../api/tts';
import { ToggleSwitch } from '../common/ToggleSwitch';
import { scrollListToSelected } from '../../lib/listScroll';
import { useTTSModelInfo } from './useTTSModelInfo';
import { characterVoiceIdOf, characterVoicePatch, useTTSProvider, voiceLabel } from './ttsProvider';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';

interface Props {
    backendUrl: string;
    // 読み書きに使うキャラクターのディレクトリ名（`_v数字` はサーバー側で除去される）。
    characterDirName: string;
    uiCatalog?: I18NCatalog | null;
    // 世代ごとの欄の出し分けと、声質の説明を使えない理由を親へ知らせる
    // （会話設定側の声の説明の欄が、同じ出し分けに合わせるため）。
    onGenerationState?: (state: TTSGenerationFieldState) => void;
}

// 世代ごとの欄の状態。voiceCaptionBlocked は声質の説明を使えない理由（使えるなら空文字）。
export interface TTSGenerationFieldState {
    showV4: boolean;
    showV5: boolean;
    voiceCaptionBlocked: string;
}

export const TTSCharacterAssignForm: React.FC<Props> = ({ backendUrl, characterDirName, uiCatalog = null, onGenerationState }) => {
    const t = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);
    const providerState = useTTSProvider(backendUrl);
    const provider = providerState?.provider ?? 'irodori';
    // 声の説明と効き具合は Irodori-TTS だけの項目。ほかの種類では欄を出さない（入力済みの値は残す）。
    const isIrodori = provider === 'irodori';
    const { info: modelInfo, showV4: modelShowsV4, showV5: modelShowsV5 } = useTTSModelInfo(backendUrl, 0, providerState !== null && isIrodori);
    const showV4 = isIrodori && modelShowsV4;
    const showV5 = isIrodori && modelShowsV5;

    const [config, setConfig] = useState<TTSCharacterConfig | null>(null);
    const [voices, setVoices] = useState<TTSVoice[]>([]);
    const [isDirty, setIsDirty] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [notice, setNotice] = useState('');
    const [isVoiceModalOpen, setIsVoiceModalOpen] = useState(false);
    const [voiceSearch, setVoiceSearch] = useState('');
    const voiceListRef = useRef<HTMLDivElement>(null);
    // 開いたときは、選択中のVoiceが見える位置まで一覧を送る。
    useEffect(() => {
        if (isVoiceModalOpen) scrollListToSelected(voiceListRef.current);
    }, [isVoiceModalOpen]);
    const [isCfgOpen, setIsCfgOpen] = useState(false);
    const [isPreviewing, setIsPreviewing] = useState(false);
    const [previewAudio, setPreviewAudio] = useState<HTMLAudioElement | null>(null);

    useEffect(() => {
        if (!characterDirName) return;
        let cancelled = false;
        (async () => {
            try {
                const cfg = await getTTSCharacterConfig(backendUrl, characterDirName);
                if (cancelled) return;
                setConfig(cfg);
                setIsDirty(false);
            } catch (error) {
                console.error('[TTSCharacterAssignForm] load failed:', error);
            }
        })();
        return () => { cancelled = true; };
    }, [backendUrl, characterDirName]);

    // 声の一覧は選んでいる種類のものを取る。種類が替わったら空にして取り直し、
    // 前の種類の応答が後から届いても使わない。
    useEffect(() => {
        if (!providerState) return;
        let cancelled = false;
        setVoices([]);
        Promise.resolve()
            .then(() => fetchTTSVoices(backendUrl, providerState.requestProvider))
            .then(list => { if (!cancelled) setVoices(list); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [backendUrl, providerState]);

    const voiceId = config ? characterVoiceIdOf(config, provider) : '';
    const selectedVoice = voices.find(v => v.id === voiceId);

    // v5 のモデルで声質の説明を使えない理由（使えるなら空文字）。
    const selectedVoiceHasReference = Boolean(selectedVoice?.hasReference);
    let voiceCaptionBlocked = '';
    if (showV5 && modelInfo && !modelInfo.voiceCaptionSupported) {
        voiceCaptionBlocked = t('tts.charAssign.voiceCaptionUnsupportedModel', 'このモデルでは声質の説明を使えません');
    } else if (showV5 && selectedVoiceHasReference) {
        voiceCaptionBlocked = t('tts.charAssign.voiceCaptionUnsupportedVoice', '参照音声を持つ声では声質の説明を使えません');
    }
    useEffect(() => {
        onGenerationState?.({ showV4, showV5, voiceCaptionBlocked });
        // 親の関数は描画のたびに作り直されることがあるため、値が変わったときだけ知らせる。
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showV4, showV5, voiceCaptionBlocked]);

    const showNotice = (message: string) => {
        setNotice(message);
        setTimeout(() => setNotice(''), 2500);
    };

    const update = <K extends keyof TTSCharacterConfig>(key: K, value: TTSCharacterConfig[K]) => {
        setConfig(prev => (prev ? { ...prev, [key]: value } : prev));
        setIsDirty(true);
    };

    const selectVoice = (id: string) => {
        setConfig(prev => (prev ? { ...prev, ...characterVoicePatch(provider, id) } : prev));
        setIsDirty(true);
        setIsVoiceModalOpen(false);
    };

    const handleSave = async () => {
        if (!config || isSaving) return;
        setIsSaving(true);
        try {
            await saveTTSCharacterConfig(backendUrl, characterDirName, config);
            setIsDirty(false);
            showNotice(t('tts.charAssign.saved', 'キャラクター設定を保存しました'));
        } catch (error) {
            console.error('[TTSCharacterAssignForm] save failed:', error);
            showNotice(t('tts.charAssign.saveFailed', 'キャラクター設定の保存に失敗しました'));
        } finally {
            setIsSaving(false);
        }
    };

    // キャラの声で試聴（未保存の編集は反映されない。保存済み設定でのサーバー側解決）。
    const handlePreview = async () => {
        if (isPreviewing) {
            previewAudio?.pause();
            setPreviewAudio(null);
            setIsPreviewing(false);
            return;
        }
        setIsPreviewing(true);
        try {
            const blob = await previewTTS(backendUrl, {
                text: t('tts.voicePanel.previewText', 'こんにちは。音声のテストです。'),
                characterName: characterDirName,
                ...(providerState?.requestProvider ? { provider: providerState.requestProvider } : {}),
            });
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audio.onended = () => {
                URL.revokeObjectURL(url);
                setIsPreviewing(false);
            };
            setPreviewAudio(audio);
            await audio.play();
        } catch (error) {
            console.error('[TTSCharacterAssignForm] preview failed:', error);
            setIsPreviewing(false);
            showNotice(t('tts.voices.previewFailed', '試聴に失敗しました'));
        }
    };

    if (!config || !providerState) {
        return (
            <div className="flex items-center gap-2 text-xs text-fg-muted p-2">
                <Loader2 size={14} className="animate-spin" />
                {t('tts.voicePanel.loading', '読込中...')}
            </div>
        );
    }

    const filteredVoices = voiceSearch.trim()
        ? voices.filter(v => voiceLabel(v).toLowerCase().includes(voiceSearch.trim().toLowerCase()))
        : voices;

    return (
        <div className="space-y-3">
            {/* キャラクター単位の読み上げ有効・無効。オフのキャラの発言は読み上げ計画で飛ばされる */}
            <div className="space-y-1">
                <ToggleSwitch
                    checked={config.readEnabled}
                    onChange={value => update('readEnabled', value)}
                    label={t('tts.charAssign.readEnabled', 'このキャラクターを読み上げる')}
                    labelPosition="right"
                    accent="orange"
                />
                <p className="text-xs text-fg-muted">
                    {t('tts.charAssign.readEnabledHint', 'オフにすると、このキャラクターの発言は読み上げずに飛ばします。')}
                </p>
            </div>

            {/* 紐づけ済みVoiceの表示と選択モーダル起動 */}
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-fg-muted">{t('tts.charAssign.voice', 'Voice')}</span>
                <button
                    onClick={() => setIsVoiceModalOpen(true)}
                    className="px-3 py-1.5 text-sm bg-surface border border-line-strong hover:border-accent text-fg rounded transition-colors"
                >
                    {(selectedVoice ? voiceLabel(selectedVoice) : voiceId) || t('tts.charAssign.voiceNone', '（未設定）')}
                </button>
                <button
                    onClick={() => void handlePreview()}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-xs text-accent hover:text-fg bg-accent-soft hover:bg-accent-soft border border-line-strong rounded transition-colors"
                >
                    {isPreviewing ? <Square size={13} /> : <Play size={13} />}
                    <span>{isPreviewing ? t('tts.button.stop', '停止') : t('tts.voices.preview', '試聴')}</span>
                </button>
                {isDirty && <span className="text-xs text-warn">{t('tts.settings.unsaved', '未保存')}</span>}
                {notice && <span className="text-xs text-accent">{notice}</span>}
            </div>

            {/* 世代を確かめられないときは、v4 用と v5 用の両方の欄を出す */}
            {showV4 && showV5 && (
                <p className="text-xs text-fg-muted">
                    {t('tts.charAssign.generationUnknown', '接続先のモデルを確認できないため、v4のモデル用とv5のモデル用の両方の欄を表示しています。')}
                </p>
            )}

            {/* キャラ紐づけ側VoiceDesignキャプション（v4 のモデル用） */}
            {showV4 && (
                <div>
                    <label className="block text-xs text-fg-muted mb-1">
                        {showV5
                            ? t('tts.charAssign.voiceDesignV4', 'VoiceDesignキャプション（v4のモデル用）')
                            : t('tts.charAssign.voiceDesign', 'VoiceDesignキャプション')}
                    </label>
                    <textarea
                        value={config.voiceDesignCaption}
                        onChange={e => update('voiceDesignCaption', e.target.value)}
                        rows={2}
                        placeholder={t('tts.charAssign.voiceDesignPlaceholder', '声質の説明（例: 落ち着いた低めの女性の声）')}
                        className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent resize-y"
                    />
                </div>
            )}

            {/* v5 のモデル用：声質の説明と話し方の説明 */}
            {showV5 && (
                <>
                    <div>
                        <label className="block text-xs text-fg-muted mb-1">
                            {t('tts.charAssign.voiceCaption', '声質の説明（v5のモデル用）')}
                        </label>
                        <textarea
                            value={config.voiceCaption ?? ''}
                            onChange={e => update('voiceCaption', e.target.value)}
                            rows={2}
                            disabled={voiceCaptionBlocked !== ''}
                            placeholder={t('tts.charAssign.voiceCaptionPlaceholder', 'どんな声か（例: 落ち着いた低めの女性の声）')}
                            className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent resize-y disabled:opacity-50 disabled:cursor-not-allowed"
                        />
                        {voiceCaptionBlocked !== '' && (
                            <p className="text-xs text-warn mt-1">{voiceCaptionBlocked}</p>
                        )}
                    </div>
                    <div>
                        <label className="block text-xs text-fg-muted mb-1">
                            {t('tts.charAssign.styleCaption', '話し方の説明（v5のモデル用）')}
                        </label>
                        <textarea
                            value={config.styleCaption ?? ''}
                            onChange={e => update('styleCaption', e.target.value)}
                            rows={2}
                            placeholder={t('tts.charAssign.styleCaptionPlaceholder', 'どう話すか（例: 丁寧で穏やかな話し方）')}
                            className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent resize-y"
                        />
                    </div>
                </>
            )}

            {/* キャラ単位cfg上書き（折りたたみ。Irodori-TTS だけ） */}
            {isIrodori && <div className="border border-line-strong rounded">
                <button
                    onClick={() => setIsCfgOpen(prev => !prev)}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-fg-muted hover:bg-surface transition-colors"
                >
                    {isCfgOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    {t('tts.charAssign.cfgOverride', 'キャラ単位のcfg上書き（空欄で全体既定値）')}
                </button>
                {isCfgOpen && (
                    <div className="flex flex-wrap items-center gap-2 px-3 pb-3 text-xs text-fg-muted">
                        {showV4 && (
                            <>
                                <span>cfg_scale_caption</span>
                                <input
                                    type="number"
                                    step={0.1}
                                    min={0}
                                    value={config.cfgScaleCaption ?? ''}
                                    onChange={e => update('cfgScaleCaption', e.target.value.trim() === '' ? null : Number(e.target.value))}
                                    className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                />
                            </>
                        )}
                        {showV5 && (
                            <>
                                <span>cfg_scale_voice</span>
                                <input
                                    type="number"
                                    step={0.1}
                                    min={0}
                                    value={config.cfgScaleVoice ?? ''}
                                    onChange={e => update('cfgScaleVoice', e.target.value.trim() === '' ? null : Number(e.target.value))}
                                    className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                />
                                <span>cfg_scale_style</span>
                                <input
                                    type="number"
                                    step={0.1}
                                    min={0}
                                    value={config.cfgScaleStyle ?? ''}
                                    onChange={e => update('cfgScaleStyle', e.target.value.trim() === '' ? null : Number(e.target.value))}
                                    className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                                />
                            </>
                        )}
                        <span>cfg_scale_speaker</span>
                        <input
                            type="number"
                            step={0.1}
                            min={0}
                            value={config.cfgScaleSpeaker ?? ''}
                            onChange={e => update('cfgScaleSpeaker', e.target.value.trim() === '' ? null : Number(e.target.value))}
                            className="w-20 bg-surface border border-line-strong text-fg text-sm rounded px-2 py-1.5 outline-none focus:border-accent"
                        />
                    </div>
                )}
            </div>}

            <div className="flex justify-end">
                <button
                    onClick={() => void handleSave()}
                    disabled={!isDirty || isSaving}
                    className="flex items-center gap-1.5 px-4 py-2 text-sm bg-accent hover:brightness-110 text-on-accent rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    {isSaving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                    {t('tts.settings.save', '保存')}
                </button>
            </div>

            {/* Voice選択モーダル（検索付き・選択中を選択状態で表示） */}
            {isVoiceModalOpen && createPortal(
                <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                    <div className="bg-surface-solid rounded-xl shadow-2xl w-full max-w-lg border border-line-strong overflow-hidden flex flex-col max-h-[70vh]">
                        <div className="flex items-center gap-2 px-4 py-3 border-b border-line-strong bg-surface">
                            <span className="text-sm font-medium text-fg">
                                {t('tts.voicePanel.selectVoice', 'Voiceの選択')}
                            </span>
                            <button
                                onClick={() => setIsVoiceModalOpen(false)}
                                className="ml-auto p-1.5 text-fg-muted hover:text-fg hover:bg-surface-2 rounded transition-colors"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <div className="p-3 border-b border-line-strong">
                            <div className="flex items-center gap-2 bg-surface border border-line-strong rounded px-2">
                                <Search size={14} className="text-fg-muted" />
                                <input
                                    type="text"
                                    value={voiceSearch}
                                    onChange={e => setVoiceSearch(e.target.value)}
                                    placeholder={t('tts.voicePanel.searchPlaceholder', 'Voice IDで検索')}
                                    className="flex-1 bg-transparent text-fg text-sm py-2 outline-none"
                                />
                            </div>
                        </div>
                        <div ref={voiceListRef} className="relative flex-1 overflow-y-auto custom-scrollbar p-3 grid grid-cols-2 gap-2">
                            <button
                                onClick={() => selectVoice('')}
                                className={`px-3 py-2 text-sm text-left rounded border transition-colors ${voiceId === ''
                                    ? 'border-accent bg-accent-soft text-fg'
                                    : 'border-line-strong bg-surface text-fg-muted hover:border-line-strong'}`}
                            >
                                {t('tts.charAssign.voiceNone', '（未設定）')}
                            </button>
                            {filteredVoices.map(voice => (
                                <button
                                    key={voice.id}
                                    data-selected={voiceId === voice.id || undefined}
                                    onClick={() => selectVoice(voice.id)}
                                    className={`px-3 py-2 text-sm text-left rounded border transition-colors ${voiceId === voice.id
                                        ? 'border-accent bg-accent-soft text-fg'
                                        : 'border-line-strong bg-surface text-fg-muted hover:border-line-strong'}`}
                                >
                                    {voiceLabel(voice)}
                                </button>
                            ))}
                            {filteredVoices.length === 0 && (
                                <p className="col-span-2 text-xs text-fg-muted p-2">
                                    {t('tts.voicePanel.noVoices', '該当するVoiceがありません')}
                                </p>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};
