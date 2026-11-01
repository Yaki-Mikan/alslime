/**
 * AIUsagePanel.tsx - クイック設定の AI 利用状況欄
 *
 * Antigravity と Claude の利用制限の残りを、組ごとに 5 時間・1 週間で並べる。
 * 取れなかった CLI の分は出さず、どちらも取れていないときは欄そのものを出さない。
 * 取得は親（チャット画面）が持ち、この欄は受け取った結果を並べるだけ。
 */

import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Gauge } from 'lucide-react';
import type { AIUsageGroup, AIUsageResult, AIUsageWindow } from '../../api/system';
import { resolveMessage, type I18NCatalog } from '../../api/i18n';
import { AI_USAGE_I18N_KEYS, AI_USAGE_TEXT_FALLBACK_JA } from '../../constants/i18n';
import { fillSlots, formatResetTime, remainingPercent } from './aiUsageGroups';
import { cliProviderLabel } from '../../constants/providers';

interface Props {
    usage: AIUsageResult | null;
    uiCatalog: I18NCatalog | null;
}

export const AIUsagePanel: React.FC<Props> = ({ usage, uiCatalog }) => {
    const [isOpen, setIsOpen] = useState(true);
    const providers = (usage?.providers ?? []).filter(p => p.groups.length > 0);
    if (providers.length === 0) return null;

    const t = (key: string) => resolveMessage(uiCatalog, key, AI_USAGE_TEXT_FALLBACK_JA[key] || key);
    const groupLabel = (group: AIUsageGroup) => (group.kind === 'all' ? t(AI_USAGE_I18N_KEYS.allModels) : group.label);
    const windowLabel = (limit: AIUsageWindow) => t(limit.window === '5h' ? AI_USAGE_I18N_KEYS.fiveHour : AI_USAGE_I18N_KEYS.weekly);

    return (
        <div className="border border-line-strong rounded-lg overflow-hidden bg-surface">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-fg hover:bg-surface-2 transition-colors text-left"
            >
                {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                <Gauge size={14} className="text-accent" />
                <span>{t(AI_USAGE_I18N_KEYS.panelTitle)}</span>
            </button>
            {isOpen && (
                <div className="p-3 border-t border-line-strong space-y-4">
                    {providers.map(provider => (
                        <section key={provider.provider} className="space-y-2">
                            <h3 className="text-xs font-semibold text-fg">{cliProviderLabel(provider.provider)}</h3>
                            {provider.groups.map((group, gi) => (
                                <div key={`${group.kind}-${group.label}-${gi}`} className="space-y-1.5">
                                    <p className="text-xs text-fg-muted">{groupLabel(group)}</p>
                                    {group.windows.map(limit => {
                                        const percent = remainingPercent(limit);
                                        const resetTime = formatResetTime(limit.resetsAt);
                                        return (
                                            <div key={limit.window} className="space-y-0.5">
                                                <div className="flex items-center gap-2 text-xs">
                                                    <span className="w-12 shrink-0 text-fg-muted">{windowLabel(limit)}</span>
                                                    <div className="flex-1 h-1.5 rounded-full bg-surface-2 overflow-hidden">
                                                        <div className="h-full bg-accent" style={{ width: `${percent}%` }} />
                                                    </div>
                                                    <span className="shrink-0 text-fg">
                                                        {fillSlots(t(AI_USAGE_I18N_KEYS.remaining), { percent: String(percent) })}
                                                    </span>
                                                </div>
                                                {resetTime && (
                                                    <p className="pl-14 text-[11px] text-fg-muted">
                                                        {fillSlots(t(AI_USAGE_I18N_KEYS.resetsAt), { time: resetTime })}
                                                    </p>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            ))}
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
};
