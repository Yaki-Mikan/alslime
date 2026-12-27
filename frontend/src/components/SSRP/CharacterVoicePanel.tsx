/**
 * CharacterVoicePanel.tsx - キャラクター音声設定パネル
 *
 * 会話設定画面のキャラクター詳細設定内に配置される開閉可能なパネル
 * （CharacterImagePanel と同じ軽量インターフェース・自己完結開閉。要件6.4）。
 * 配置は個別パラメータの直後・CharacterImagePanel の直前。表示条件は親の canUseTTS。
 * 編集の実体は TTSCharacterAssignForm（保存先 /api/tts/character-config/{name}）。
 */
import React, { useState } from 'react';
import { AudioLines, ChevronDown, ChevronRight } from 'lucide-react';
import { TTSCharacterAssignForm } from '../tts/TTSCharacterAssignForm';
import type { TTSGenerationFieldState } from '../tts/TTSCharacterAssignForm';
import type { TTSPresetVoiceDesign, TTSPresetVoiceDesignV5 } from '../../api/tts';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';

interface CharacterVoicePanelProps {
    characterName: string;
    backendUrl: string;
    uiCatalog?: I18NCatalog | null;
    // 会話設定側VoiceDesign（値の正本は会話設定プリセット側の state。要件6.5）。
    // undefined（親が結線しない）場合は欄を表示しない。
    presetVoiceDesign?: { mode: 'append' | 'replace'; text: string };
    onPresetVoiceDesignChange?: (value: { mode: 'append' | 'replace'; text: string }) => void;
    // 会話設定側の声の説明のうち、v5 のモデル用（声質と話し方）。結線の扱いは上と同じ。
    presetVoiceDesignV5?: TTSPresetVoiceDesignV5;
    onPresetVoiceDesignV5Change?: (value: TTSPresetVoiceDesignV5) => void;
}

const EMPTY_PRESET: TTSPresetVoiceDesign = { mode: 'append', text: '' };

// 会話設定側の声の説明1つ分の欄（追記・置換の選択と本文）。
// disabledReason が空でなければ使えない状態にして、その理由を添える。
const PresetDesignField: React.FC<{
    label: string;
    placeholder: string;
    value: TTSPresetVoiceDesign;
    onChange: (value: TTSPresetVoiceDesign) => void;
    appendLabel: string;
    replaceLabel: string;
    disabledReason?: string;
}> = ({ label, placeholder, value, onChange, appendLabel, replaceLabel, disabledReason = '' }) => (
    <div className="border-t border-line-strong pt-3 space-y-2">
        <div className="flex items-center gap-2">
            <label className="text-xs text-fg-muted">{label}</label>
            <select
                value={value.mode}
                disabled={disabledReason !== ''}
                onChange={e => onChange({ ...value, mode: e.target.value as 'append' | 'replace' })}
                className="ml-auto bg-surface border border-line-strong text-fg text-xs rounded px-2 py-1 outline-none focus:border-accent disabled:opacity-50 disabled:cursor-not-allowed"
            >
                <option value="append">{appendLabel}</option>
                <option value="replace">{replaceLabel}</option>
            </select>
        </div>
        <textarea
            value={value.text}
            disabled={disabledReason !== ''}
            onChange={e => onChange({ ...value, text: e.target.value })}
            rows={2}
            placeholder={placeholder}
            className="w-full bg-surface border border-line-strong text-fg text-sm rounded px-3 py-2 outline-none focus:border-accent resize-y disabled:opacity-50 disabled:cursor-not-allowed"
        />
        {disabledReason !== '' && <p className="text-xs text-warn">{disabledReason}</p>}
    </div>
);

export const CharacterVoicePanel: React.FC<CharacterVoicePanelProps> = ({
    characterName,
    backendUrl,
    uiCatalog = null,
    presetVoiceDesign,
    onPresetVoiceDesignChange,
    presetVoiceDesignV5,
    onPresetVoiceDesignV5Change,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    // 世代ごとの欄の出し分け。声の割り当ての欄（TTSCharacterAssignForm）が接続先から
    // 取った結果に合わせる。受け取るまでは両方を出す。
    const [generation, setGeneration] = useState<TTSGenerationFieldState>({ showV4: true, showV5: true, voiceCaptionBlocked: '' });
    const t = (key: string, fallback: string) => resolveMessage(uiCatalog, key, fallback);

    if (!characterName) return null;

    const preset = presetVoiceDesign ?? EMPTY_PRESET;
    const presetV5: TTSPresetVoiceDesignV5 = {
        voice: presetVoiceDesignV5?.voice ?? EMPTY_PRESET,
        style: presetVoiceDesignV5?.style ?? EMPTY_PRESET,
    };
    const appendLabel = t('tts.voicePanel.modeAppend', '追記');
    const replaceLabel = t('tts.voicePanel.modeReplace', '置換');

    return (
        <div className="mt-4 border border-line-strong rounded-lg overflow-hidden">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center justify-between p-3 bg-surface hover:bg-surface transition-colors"
            >
                <div className="flex items-center gap-2 text-fg">
                    <AudioLines size={18} className="text-accent" />
                    <span className="font-medium">{t('tts.voicePanel.title', '音声設定')}</span>
                </div>
                {isOpen ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
            </button>
            {isOpen && (
                <div className="p-4 bg-surface space-y-4">
                    <TTSCharacterAssignForm
                        backendUrl={backendUrl}
                        characterDirName={characterName}
                        uiCatalog={uiCatalog}
                        onGenerationState={setGeneration}
                    />
                    {onPresetVoiceDesignChange && generation.showV4 && (
                        <PresetDesignField
                            label={generation.showV5
                                ? t('tts.voicePanel.presetVoiceDesignV4', '会話設定側VoiceDesign（v4のモデル用。この会話設定でのみ有効）')
                                : t('tts.voicePanel.presetVoiceDesign', '会話設定側VoiceDesign（この会話設定でのみ有効）')}
                            placeholder={t('tts.voicePanel.presetVoiceDesignPlaceholder', 'この会話設定での声の指示（例: 囁くように話す）')}
                            value={preset}
                            onChange={onPresetVoiceDesignChange}
                            appendLabel={appendLabel}
                            replaceLabel={replaceLabel}
                        />
                    )}
                    {onPresetVoiceDesignV5Change && generation.showV5 && (
                        <>
                            <PresetDesignField
                                label={t('tts.voicePanel.presetVoiceCaption', '会話設定側の声質の説明（v5のモデル用。この会話設定でのみ有効）')}
                                placeholder={t('tts.voicePanel.presetVoiceCaptionPlaceholder', 'この会話設定での声質（例: 少し低めの声）')}
                                value={presetV5.voice}
                                onChange={voice => onPresetVoiceDesignV5Change({ ...presetV5, voice })}
                                appendLabel={appendLabel}
                                replaceLabel={replaceLabel}
                                disabledReason={generation.voiceCaptionBlocked}
                            />
                            <PresetDesignField
                                label={t('tts.voicePanel.presetStyleCaption', '会話設定側の話し方の説明（v5のモデル用。この会話設定でのみ有効）')}
                                placeholder={t('tts.voicePanel.presetStyleCaptionPlaceholder', 'この会話設定での話し方（例: 囁くように話す）')}
                                value={presetV5.style}
                                onChange={style => onPresetVoiceDesignV5Change({ ...presetV5, style })}
                                appendLabel={appendLabel}
                                replaceLabel={replaceLabel}
                            />
                        </>
                    )}
                </div>
            )}
        </div>
    );
};
