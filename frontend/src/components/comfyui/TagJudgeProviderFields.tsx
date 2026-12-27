/**
 * TagJudgeProviderFields.tsx - タグ判定に使う分析AI・モデルの選択部品
 *
 * 分析AI（並びと表示名は constants/providers.ts の正本）と、
 * その AI ごとのモデル・付随設定（Claude effort・Antigravity thinking・Muse Code の推論の深さ）を選ぶ。
 * モデル一覧は /api/models（サーバ正本）から取得し、どの AI のモデルかはサーバが付けた
 * provider フィールドで判定する（modelProviderOf）。値の保持と保存は親が担う（画像生成設定モーダルは保存ボタン、
 * タグ判定・ワークフロー設定パネルは変更即保存）。
 */

import React, { useEffect, useMemo, useState } from 'react';
import axios from '../../lib/axios';
import { CLAUDE_EFFORT_VALUES, type ClaudeEffort } from '../../constants/claude';
import { museEffortOptions, museEffortsOf, normalizeMuseEffort, type MuseEffort } from '../../constants/muse';
import {
    antigravityThinkingLevelsOf,
    normalizeAntigravityThinking,
    type AntigravityThinking,
} from '../../constants/antigravity';
import type {
    AntigravityTagJudgeModel,
    ClaudeTagJudgeModel,
    GeminiTagJudgeModel,
    MuseTagJudgeModel,
    OpenAICompatTagJudgeModel,
    TagJudgeProvider,
} from '../../api/comfyui';
import { createComfyUIText } from './i18n';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';
import { CHAT_INPUT_I18N_KEYS, CHAT_INPUT_TEXT_FALLBACK_JA, MUSE_EFFORT_I18N_KEY_BY_VALUE } from '../../constants/i18n';
import { MODEL_PROVIDERS, providerLabel, providerRecord } from '../../constants/providers';
import { modelProviderOf, type ModelProvider } from '../../hooks/useChat';

/** 分析AI に関わる設定値の組（ComfyUIConfig の tagJudge* 欄と 1 対 1）。 */
export interface TagJudgeProviderValues {
    provider: TagJudgeProvider;
    geminiModel: GeminiTagJudgeModel;
    claudeModel: ClaudeTagJudgeModel;
    claudeEffort: ClaudeEffort;
    antigravityModel: AntigravityTagJudgeModel;
    antigravityThinking: AntigravityThinking;
    museModel: MuseTagJudgeModel;
    museEffort: MuseEffort;
    openAICompatModel: OpenAICompatTagJudgeModel;
}

interface Props {
    backendUrl: string;
    uiCatalog?: I18NCatalog | null;
    values: TagJudgeProviderValues;
    // 変更差分を返す。自動補正（thinking の丸め・openai_compat の先頭自動選択）でも呼ぶ。
    onChange: (patch: Partial<TagJudgeProviderValues>) => void;
    // false の間はモデル一覧を取りに行かない（モーダルが閉じているとき等）。true になるたび再取得する。
    active?: boolean;
    // 幅の狭い場所向けに effort / thinking を横並びにしない
    stacked?: boolean;
    // 説明文（TAG_JUDGE_DESC）を出すか
    showDescription?: boolean;
}

type ModelOption = { value: string; label: string; thinkingLevels?: string[]; efforts?: string[] };

/** AI ごとに、選んだモデルを持つ欄（ComfyUIConfig の tagJudge*Model と 1 対 1） */
const MODEL_FIELD: Record<TagJudgeProvider, 'geminiModel' | 'claudeModel' | 'antigravityModel' | 'museModel' | 'openAICompatModel'> = {
    antigravity: 'antigravityModel',
    claude: 'claudeModel',
    muse: 'museModel',
    gemini: 'geminiModel',
    openai_compat: 'openAICompatModel',
};

const EMPTY_OPTIONS = (): Record<ModelProvider, ModelOption[]> => providerRecord(MODEL_PROVIDERS, () => [] as ModelOption[]);

const selectClass = 'w-full bg-surface border border-line-strong rounded-lg px-3 py-2 text-sm text-fg outline-none focus:border-accent transition-colors disabled:opacity-50';

export const TagJudgeProviderFields: React.FC<Props> = ({
    backendUrl,
    uiCatalog = null,
    values,
    onChange,
    active = true,
    stacked = false,
    showDescription = false,
}) => {
    const { COMMON } = createComfyUIText(uiCatalog);
    const claudeEffortLabels: Record<ClaudeEffort, string> = {
        '': COMMON.BUTTONS.CLAUDE_EFFORT_DEFAULT,
        low: COMMON.BUTTONS.CLAUDE_EFFORT_LOW,
        medium: COMMON.BUTTONS.CLAUDE_EFFORT_MEDIUM,
        high: COMMON.BUTTONS.CLAUDE_EFFORT_HIGH,
        xhigh: COMMON.BUTTONS.CLAUDE_EFFORT_XHIGH,
        max: COMMON.BUTTONS.CLAUDE_EFFORT_MAX,
    };
    const antigravityThinkingLabels: Record<AntigravityThinking, string> = {
        low: COMMON.BUTTONS.ANTIGRAVITY_THINKING_LOW,
        medium: COMMON.BUTTONS.ANTIGRAVITY_THINKING_MEDIUM,
        high: COMMON.BUTTONS.ANTIGRAVITY_THINKING_HIGH,
        xhigh: COMMON.BUTTONS.ANTIGRAVITY_THINKING_XHIGH,
    };

    const [optionsByProvider, setOptionsByProvider] = useState<Record<ModelProvider, ModelOption[]>>(EMPTY_OPTIONS);
    const antigravityModelOptions = optionsByProvider.antigravity;
    const openAICompatModelOptions = optionsByProvider.openai_compat;
    // 訳語の無い段階（本体の更新で増えたもの）は値をそのまま出す
    const museEffortLabel = (effort: MuseEffort) => {
        const key = MUSE_EFFORT_I18N_KEY_BY_VALUE[effort];
        return key ? resolveMessage(uiCatalog, key, CHAT_INPUT_TEXT_FALLBACK_JA[key] || effort) : effort;
    };

    // /api/models からモデル一覧を取得（active になるたび再取得）
    useEffect(() => {
        if (!active) return;
        let cancelled = false;
        const fetchModels = async () => {
            try {
                const res = await axios.get(`${backendUrl}/api/models`);
                if (cancelled) return;
                const models: {
                    id: string;
                    name: string;
                    description: string;
                    thinkingLevels?: string[];
                    efforts?: string[];
                    provider?: string;
                    connectionId?: string;
                    connectionLabel?: string;
                    remoteModelId?: string;
                }[] = res.data.models ?? [];
                // どの AI のモデルかは、サーバが付けた provider で振り分ける（ID の頭の文字を画面で見ない）。
                const grouped = EMPTY_OPTIONS();
                for (const m of models) {
                    // ID が空の項目（CLI 既定）は、分析 AI では選んでも保存されないため出さない
                    if (!m.id) continue;
                    const provider = modelProviderOf({ id: m.id, provider: m.provider as ModelProvider | undefined });
                    grouped[provider].push(provider === 'openai_compat'
                        // API（OpenAI互換）は「接続表示名 / リモートモデル ID」で表示する
                        ? { value: m.id, label: `${m.connectionLabel || m.connectionId || ''} / ${m.remoteModelId || m.id}` }
                        : { value: m.id, label: m.description, thinkingLevels: m.thinkingLevels, efforts: m.efforts });
                }
                setOptionsByProvider(grouped);
            } catch (e) {
                if (cancelled) return;
                // モデルリストの正本はサーバの /api/models。取得失敗時はベタ書きフォールバックを
                // 持たず、選択肢を空のままにする。
                console.error('[TagJudgeProviderFields] /api/models fetch failed; model options stay empty:', e);
                setOptionsByProvider(EMPTY_OPTIONS());
            }
        };
        void fetchModels();
        return () => { cancelled = true; };
    }, [backendUrl, active]);

    // Antigravity の Thinking 選択肢は選択中モデルの thinkingLevels（サーバ正本）から出し、
    // 選べないレベルは Low へ落とす。
    const antigravityThinkingLevels = useMemo(
        () => (values.provider === 'antigravity'
            ? antigravityThinkingLevelsOf(antigravityModelOptions.find(o => o.value === values.antigravityModel))
            : []),
        [values.provider, antigravityModelOptions, values.antigravityModel]
    );
    useEffect(() => {
        if (antigravityThinkingLevels.length > 0 && !antigravityThinkingLevels.includes(values.antigravityThinking)) {
            onChange({ antigravityThinking: normalizeAntigravityThinking(values.antigravityThinking, antigravityThinkingLevels) });
        }
    }, [antigravityThinkingLevels, values.antigravityThinking, onChange]);

    // Muse Code の推論の深さの選択肢は選択中モデルの efforts（サーバ正本）から出し、選べない値は空（CLI 既定）へ落とす。
    // 一覧が届く前（段階が分からない間）は触らない（保存値を消さない）。
    const museEfforts = useMemo(
        () => (values.provider === 'muse'
            ? museEffortsOf(optionsByProvider.muse.find(o => o.value === values.museModel))
            : []),
        [values.provider, optionsByProvider.muse, values.museModel]
    );
    useEffect(() => {
        if (museEfforts.length > 0 && values.museEffort !== '' && !museEfforts.includes(values.museEffort)) {
            onChange({ museEffort: normalizeMuseEffort(values.museEffort, museEfforts) });
        }
    }, [museEfforts, values.museEffort, onChange]);

    // openai_compat は既定モデルが無いので、選択肢があるのに未選択（または削除済みモデルを指している）なら先頭を選ぶ。
    // 選択肢が空の間は触らない（保存値を消さない）。
    useEffect(() => {
        if (values.provider !== 'openai_compat' || openAICompatModelOptions.length === 0) return;
        if (!openAICompatModelOptions.some(o => o.value === values.openAICompatModel)) {
            onChange({ openAICompatModel: openAICompatModelOptions[0].value });
        }
    }, [values.provider, openAICompatModelOptions, values.openAICompatModel, onChange]);

    const modelField = MODEL_FIELD[values.provider] ?? MODEL_FIELD.gemini;
    const currentModelValue = values[modelField];
    const currentModelOptions = optionsByProvider[values.provider] ?? optionsByProvider.gemini;
    const handleChangeModel = (value: string) => {
        onChange({ [modelField]: value });
    };
    const openAICompatEmpty = values.provider === 'openai_compat' && openAICompatModelOptions.length === 0;
    const twoColumns = !stacked && (values.provider === 'claude' || values.provider === 'muse' || antigravityThinkingLevels.length > 0);

    return (
        <>
            <label className="space-y-1 block">
                <span className="text-xs text-fg-muted">{COMMON.BUTTONS.ANALYSIS_AI}</span>
                <select
                    value={values.provider}
                    onChange={(e) => onChange({ provider: e.target.value as TagJudgeProvider })}
                    className={selectClass}
                >
                    {MODEL_PROVIDERS.map(p => (
                        <option key={p} value={p}>{providerLabel(p, uiCatalog)}</option>
                    ))}
                </select>
            </label>
            <div className={`grid grid-cols-1 gap-3 ${twoColumns ? 'sm:grid-cols-2' : ''}`}>
                <label className="space-y-1 block">
                    <span className="text-xs text-fg-muted">{COMMON.BUTTONS.ANALYSIS_MODEL}</span>
                    <select
                        value={currentModelValue}
                        onChange={(e) => handleChangeModel(e.target.value)}
                        disabled={openAICompatEmpty}
                        className={selectClass}
                    >
                        {currentModelOptions.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                    </select>
                </label>
                {values.provider === 'claude' && (
                    <label className="space-y-1 block">
                        <span className="text-xs text-fg-muted">{COMMON.BUTTONS.CLAUDE_EFFORT}</span>
                        <select
                            value={values.claudeEffort}
                            onChange={(e) => onChange({ claudeEffort: e.target.value as ClaudeEffort })}
                            className={selectClass}
                        >
                            {CLAUDE_EFFORT_VALUES.map((effort) => (
                                <option key={effort || 'default'} value={effort}>{claudeEffortLabels[effort]}</option>
                            ))}
                        </select>
                    </label>
                )}
                {values.provider === 'muse' && (
                    <label className="space-y-1 block">
                        <span className="text-xs text-fg-muted">{resolveMessage(uiCatalog, CHAT_INPUT_I18N_KEYS.museEffort, CHAT_INPUT_TEXT_FALLBACK_JA[CHAT_INPUT_I18N_KEYS.museEffort])}</span>
                        <select
                            value={values.museEffort}
                            onChange={(e) => onChange({ museEffort: e.target.value as MuseEffort })}
                            className={selectClass}
                        >
                            {museEffortOptions(museEfforts).map((effort) => (
                                <option key={effort || 'default'} value={effort}>{museEffortLabel(effort)}</option>
                            ))}
                        </select>
                    </label>
                )}
                {values.provider === 'antigravity' && antigravityThinkingLevels.length > 0 && (
                    <label className="space-y-1 block">
                        <span className="text-xs text-fg-muted">{COMMON.BUTTONS.ANTIGRAVITY_THINKING}</span>
                        <select
                            value={values.antigravityThinking}
                            onChange={(e) => onChange({ antigravityThinking: e.target.value as AntigravityThinking })}
                            className={selectClass}
                        >
                            {antigravityThinkingLevels.map((level) => (
                                <option key={level} value={level}>{antigravityThinkingLabels[level]}</option>
                            ))}
                        </select>
                    </label>
                )}
            </div>
            {showDescription && (
                <p className="text-xs text-fg-muted">
                    {COMMON.MESSAGES.TAG_JUDGE_DESC}
                </p>
            )}
            {values.provider === 'openai_compat' && (
                <p className={`text-xs ${openAICompatEmpty ? 'text-warn' : 'text-fg-muted'}`}>
                    {openAICompatEmpty
                        ? COMMON.MESSAGES.TAG_JUDGE_OPENAI_COMPAT_EMPTY
                        : COMMON.MESSAGES.TAG_JUDGE_OPENAI_COMPAT_HINT}
                </p>
            )}
        </>
    );
};
