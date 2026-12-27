// 接続先の読み上げのモデルの世代（v4 / v5）を取り、世代ごとの欄の出し分けを決める。
//
// v4 のモデルと v5 のモデルでは声の説明の欄が違う（v4 は1つ、v5 は声質と話し方の2つ）。
// 世代を取れないとき（未接続など）は、どちらの欄も編集できるよう両方を出す。
import { useEffect, useState } from 'react';
import { getTTSModelInfo } from '../../api/tts';
import type { TTSModelInfo } from '../../api/tts';

export interface TTSModelInfoState {
    // 接続先から取れた値。取れていないあいだ・取れなかったときは null。
    info: TTSModelInfo | null;
    showV4: boolean;
    showV5: boolean;
}

// reloadKey の値を変えると取り直す（モデルを切り替えたあとなど）。
// enabled が偽のあいだ（Irodori-TTS 以外を選んでいるときなど）は取りに行かない。
export function useTTSModelInfo(backendUrl: string, reloadKey = 0, enabled = true): TTSModelInfoState {
    const [fetched, setInfo] = useState<TTSModelInfo | null>(null);
    const info = enabled ? fetched : null;
    useEffect(() => {
        if (!enabled) return;
        let cancelled = false;
        Promise.resolve()
            .then(() => getTTSModelInfo(backendUrl))
            // checked が偽のときは前に取れたときの控えで、今のモデルとは限らないため使わない。
            .then(value => { if (!cancelled) setInfo(value?.checked ? value : null); })
            .catch(() => { if (!cancelled) setInfo(null); });
        return () => { cancelled = true; };
    }, [backendUrl, reloadKey, enabled]);
    return {
        info,
        showV4: info === null || info.generation !== 'v5',
        showV5: info === null || info.generation === 'v5',
    };
}
