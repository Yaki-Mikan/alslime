/**
 * AppDialogHost.tsx - ブラウザのダイアログ（confirm / alert / prompt）の代わりに出す AlSlime のモーダル
 *
 * showConfirm / showAlert / showPrompt はどこからでも呼べ、押されたボタンの結果を Promise で返す。
 * 表示は画面の一番外側に 1 つだけ置いた AppDialogHost が受け持ち、重なった依頼は 1 件ずつ順に出す。
 * 開いている間は窓の積み上げに加わり、ほかの窓より手前に出る。Esc はキャンセル扱い。
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { resolveMessage, type I18NCatalog } from '../api/i18n';
import { COMMON_I18N_KEYS, COMMON_TEXT_FALLBACK_JA } from '../constants/i18n';
import { useModalLayer } from './ui/useModalLayer';
import { ConfirmDialog } from './ConfirmDialog';
import { MessageDialog } from './MessageDialog';
import { TextInputDialog } from './TextInputDialog';

type DialogRequestInput = { title?: string; message: string } & (
    | { kind: 'confirm'; resolve: (ok: boolean) => void }
    | { kind: 'alert'; resolve: () => void }
    | { kind: 'prompt'; defaultValue: string; resolve: (value: string | null) => void }
);

type DialogRequest = DialogRequestInput & { id: number };

const queue: DialogRequest[] = [];
let nextId = 1;
let notifyHost: (() => void) | null = null;

const enqueue = (request: DialogRequestInput) => {
    queue.push({ ...request, id: nextId++ });
    notifyHost?.();
};

/** 確認。「はい」で true、「いいえ」「キャンセル」で false。title を省くと「確認」 */
export const showConfirm = (message: string, title?: string): Promise<boolean> =>
    new Promise((resolve) => enqueue({ kind: 'confirm', title, message, resolve }));

/** お知らせ。閉じたら解決する。title を省くと「お知らせ」 */
export const showAlert = (message: string, title?: string): Promise<void> =>
    new Promise((resolve) => enqueue({ kind: 'alert', title, message, resolve }));

/** 1 行入力。確定で入力値、キャンセルで null。message は見出しに出す */
export const showPrompt = (message: string, defaultValue = ''): Promise<string | null> =>
    new Promise((resolve) => enqueue({ kind: 'prompt', message, defaultValue, resolve }));

const cancelRequest = (request: DialogRequest) => {
    if (request.kind === 'confirm') request.resolve(false);
    else if (request.kind === 'prompt') request.resolve(null);
    else request.resolve();
};

export const AppDialogHost: React.FC<{ uiCatalog?: I18NCatalog | null }> = ({ uiCatalog = null }) => {
    const [current, setCurrent] = useState<DialogRequest | null>(null);
    const currentRef = useRef<DialogRequest | null>(null);
    const t = (key: string) => resolveMessage(uiCatalog, key, COMMON_TEXT_FALLBACK_JA[key] || key);

    const pull = useCallback(() => {
        if (currentRef.current) return;
        const next = queue.shift() ?? null;
        currentRef.current = next;
        setCurrent(next);
    }, []);

    useEffect(() => {
        notifyHost = pull;
        pull();
        return () => {
            if (notifyHost === pull) notifyHost = null;
        };
    }, [pull]);

    const finish = useCallback((settle: (request: DialogRequest) => void) => {
        const request = currentRef.current;
        if (!request) return;
        currentRef.current = null;
        setCurrent(null);
        settle(request);
        pull();
    }, [pull]);

    const cancel = useCallback(() => finish(cancelRequest), [finish]);
    const level = useModalLayer(current !== null, cancel);

    if (!current) return null;

    let dialog: React.ReactNode;
    if (current.kind === 'confirm') {
        dialog = (
            <ConfirmDialog
                isOpen
                title={current.title ?? t(COMMON_I18N_KEYS.confirmTitle)}
                message={current.message}
                onYes={() => finish((r) => r.kind === 'confirm' && r.resolve(true))}
                onNo={cancel}
                onCancel={cancel}
                uiCatalog={uiCatalog}
            />
        );
    } else if (current.kind === 'alert') {
        dialog = (
            <MessageDialog
                isOpen
                title={current.title ?? t(COMMON_I18N_KEYS.noticeTitle)}
                message={current.message}
                onClose={cancel}
                uiCatalog={uiCatalog}
            />
        );
    } else {
        dialog = (
            <TextInputDialog
                key={current.id}
                isOpen
                title={current.message}
                defaultValue={current.defaultValue}
                onSubmit={(value) => finish((r) => r.kind === 'prompt' && r.resolve(value))}
                onCancel={cancel}
                uiCatalog={uiCatalog}
            />
        );
    }

    return createPortal(
        <div className="fixed inset-0" style={{ zIndex: `calc(var(--z-modal) + ${level})` }}>
            {dialog}
        </div>,
        document.body,
    );
};
