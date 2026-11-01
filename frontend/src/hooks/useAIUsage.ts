/**
 * useAIUsage.ts - Claude / Antigravity の利用制限の残りを持つ
 *
 * 取りに行くのは、画面を起動したときと、AI の応答が返って画面の表示を更新したとき
 * （送信中から送信中でない状態へ変わったとき）。取得自体に失敗したときは結果を空にし、何も表示しない。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAIUsage, type AIUsageResult } from '../api/system';

export const useAIUsage = (backendUrl: string, isLoading: boolean): AIUsageResult | null => {
    const [usage, setUsage] = useState<AIUsageResult | null>(null);
    // 後から始めた取得の結果だけを使う（応答が続けて返ったとき、古い取得の結果で上書きしない）
    const requestIdRef = useRef(0);
    const wasLoadingRef = useRef(isLoading);

    const load = useCallback(async () => {
        const requestId = ++requestIdRef.current;
        try {
            const result = await fetchAIUsage(backendUrl);
            if (requestId === requestIdRef.current) setUsage(result);
        } catch (e) {
            console.error('[useAIUsage] load failed:', e);
            if (requestId === requestIdRef.current) setUsage(null);
        }
    }, [backendUrl]);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        if (wasLoadingRef.current && !isLoading) void load();
        wasLoadingRef.current = isLoading;
    }, [isLoading, load]);

    return usage;
};
