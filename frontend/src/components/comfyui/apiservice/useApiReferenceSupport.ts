/**
 * useApiReferenceNotes - 使用モデルの参照画像の可否を判定し、参照画像の欄に出す注記を返す
 *
 * 判定に使うモデルは、全体の設定で選ばれている使用モデル（生成プリセットには依らない）。
 * refreshKey が変わるたび（使用モデルの切り替え後など）に読み直す。
 * 参照画像の登録・編集はモデルに関係なくできる（送るかどうかは生成時にサーバー側が決める）。
 */

import { useEffect, useState } from 'react';
import { apiServiceModelOf, getApiServiceCatalog, getComfyUIConfig } from '../../../api/comfyui';
import type { ApiServiceId } from '../../../api/comfyui';
import type { I18NCatalog } from '../../../api/i18n';
import { createComfyUIText } from '../i18n';

export interface ApiReferenceSupportOptions {
    /** 変わるたびに読み直す印（選ばれている使用モデルなど） */
    refreshKey?: unknown;
}

export interface ApiReferenceNotes {
    /** 使用モデルが参照画像に対応しないときの注記 */
    unsupported?: string;
    /** 使用モデルが衣装の参照画像を受け付けないときの注記（衣装の参照画像があるときだけ欄に出す） */
    costumeUnsupported?: string;
}

interface ReferenceSupport {
    reference: boolean;
    costume: boolean;
}

export function useApiReferenceNotes(
    backendUrl: string,
    service: ApiServiceId,
    active: boolean,
    uiCatalog: I18NCatalog | null,
    options: ApiReferenceSupportOptions = {},
): ApiReferenceNotes {
    const { REFERENCE_IMAGE } = createComfyUIText(uiCatalog);
    const [support, setSupport] = useState<ReferenceSupport | null>(null);
    const refreshKey = options.refreshKey;

    useEffect(() => {
        if (!active) return;
        let cancelled = false;
        (async () => {
            try {
                const [config, catalog] = await Promise.all([
                    getComfyUIConfig(backendUrl),
                    getApiServiceCatalog(backendUrl, service),
                ]);
                if (cancelled) return;
                const modelId = apiServiceModelOf(config, service);
                const model = catalog.models.find(m => m.id === modelId);
                setSupport(model ? { reference: model.supportsReference, costume: model.supportsReferenceCostume } : null);
            } catch (e) {
                console.error('[useApiReferenceNotes] load failed:', e);
                if (!cancelled) setSupport(null);
            }
        })();
        return () => { cancelled = true; };
    }, [active, backendUrl, service, refreshKey]);

    if (!support) return {};
    if (!support.reference) return { unsupported: REFERENCE_IMAGE.MESSAGES.UNSUPPORTED };
    return support.costume ? {} : { costumeUnsupported: REFERENCE_IMAGE.MESSAGES.COSTUME_V5_ONLY };
}
