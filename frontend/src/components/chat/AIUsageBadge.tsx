/**
 * AIUsageBadge.tsx - 使う AI とモデルの札の横に出す、選んでいる AI の 5 時間制限の残り
 *
 * 取れていないとき、選んでいる AI が Claude・Antigravity でないときは何も出さない。
 * マウスを乗せると回復する日時を出す。
 */

import React from 'react';
import type { AIUsageResult } from '../../api/system';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';
import { AI_USAGE_I18N_KEYS, AI_USAGE_TEXT_FALLBACK_JA } from '../../constants/i18n';
import type { ModelProvider } from '../../hooks/useChat';
import { chatFiveHourWindow, fillSlots, formatResetTime, remainingPercent } from './aiUsageGroups';

interface Props {
    usage: AIUsageResult | null;
    provider: ModelProvider;
    modelId: string;
    uiCatalog: I18NCatalog | null;
}

export const AIUsageBadge: React.FC<Props> = ({ usage, provider, modelId, uiCatalog }) => {
    const limit = chatFiveHourWindow(usage, provider, modelId);
    if (!limit) return null;

    const t = (key: string) => resolveMessage(uiCatalog, key, AI_USAGE_TEXT_FALLBACK_JA[key] || key);
    const remaining = fillSlots(t(AI_USAGE_I18N_KEYS.remaining), { percent: String(remainingPercent(limit)) });
    const resetTime = formatResetTime(limit.resetsAt);
    const title = resetTime ? fillSlots(t(AI_USAGE_I18N_KEYS.resetsAt), { time: resetTime }) : undefined;

    return (
        <span
            title={title}
            className="min-w-0 shrink truncate h-7 leading-7 text-xs text-fg-muted"
        >
            {t(AI_USAGE_I18N_KEYS.fiveHourShort)} {remaining}
        </span>
    );
};
